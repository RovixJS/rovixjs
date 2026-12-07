import { ForbiddenError, NotFoundError, type HttpRequest, type HttpResponse } from "@rovixjs/http";

import { formatSseFrame, type EventStream } from "./event-stream.js";
import { sanitizeStreamField } from "./redact.js";
import { sse } from "./sse.js";

import type { StreamEvent } from "./contracts.js";
import type { JobEvent, JobEventPublisher, JobRecord } from "@rovixjs/jobs";

export interface JobEventBridgeOptions {
  readonly channelPrefix?: string | undefined;
  readonly includeResult?: boolean | undefined;
  readonly redactFields?: readonly string[] | undefined;
}

/**
 * Bridges `@rovixjs/jobs` lifecycle and progress events onto an {@link EventStream}
 * scoped by job channel (`job:{jobId}`) and optional owner channel.
 */
export class JobEventStreamBridge implements JobEventPublisher {
  readonly #channelPrefix: string;
  readonly #includeResult: boolean;
  readonly #stream: EventStream;

  constructor(stream: EventStream, options: JobEventBridgeOptions = {}) {
    this.#stream = stream;
    this.#channelPrefix = options.channelPrefix ?? "job:";
    this.#includeResult = options.includeResult ?? true;
  }

  publish(event: JobEvent): void {
    if (this.#stream.closed) {
      return;
    }

    const payload: Record<string, unknown> = {
      attempt: event.attempt,
      ...(event.correlationId !== undefined ? { correlationId: event.correlationId } : {}),
      ...(event.error !== undefined
        ? {
            error: {
              code: event.error.code,
              message: event.error.message,
              name: event.error.name,
              retryable: event.error.retryable,
            },
          }
        : {}),
      jobId: event.jobId,
      jobName: event.jobName,
      maxAttempts: event.maxAttempts,
      ...(event.progress !== undefined ? { progress: event.progress } : {}),
      queue: event.queue,
      ...(this.#includeResult && event.result !== undefined ? { result: event.result } : {}),
      status: event.status,
      timestampMs: event.timestampMs,
    };

    const channel = `${this.#channelPrefix}${event.jobId}`;
    this.#stream.publish(event.type, payload, {
      channel,
    });
  }
}

export function createJobEventBridge(
  stream: EventStream,
  options?: JobEventBridgeOptions,
): JobEventStreamBridge {
  return new JobEventStreamBridge(stream, options);
}

const TERMINAL_JOB_STATUSES = new Set(["completed", "dead_letter", "cancelled"]);
const TERMINAL_EVENT_TYPES = new Set(["job.completed", "job.dead_letter", "job.cancelled"]);

export interface CreateJobStreamHandlerOptions<
  TContext extends {
    readonly params?: Readonly<Record<string, string | undefined>> | undefined;
    readonly request: HttpRequest;
    readonly signal: AbortSignal;
  },
> {
  readonly authorize?:
    ((context: TContext, job: JobRecord) => Promise<boolean> | boolean) | undefined;
  readonly channelPrefix?: string | undefined;
  readonly closeOnTerminal?: boolean | undefined;
  readonly getJob: (jobId: string, context: TContext) => Promise<JobRecord | undefined>;
  readonly heartbeatIntervalMs?: number | undefined;
  readonly jobIdParam?: string | undefined;
  readonly pollIntervalMs?: number | undefined;
  readonly sendInitialState?: boolean | undefined;
  readonly stream: EventStream;
}

/**
 * Route handler that authorizes access to a job, optionally emits its current snapshot,
 * streams live progress/completion events via SSE, and closes cleanly on terminal status
 * or client disconnect.
 */
export function createJobStreamHandler<
  TContext extends {
    readonly params?: Readonly<Record<string, string | undefined>> | undefined;
    readonly request: HttpRequest;
    readonly signal: AbortSignal;
  },
>(options: CreateJobStreamHandlerOptions<TContext>): (context: TContext) => Promise<HttpResponse> {
  const paramName = options.jobIdParam ?? "id";
  const channelPrefix = options.channelPrefix ?? "job:";
  const closeOnTerminal = options.closeOnTerminal ?? true;
  const sendInitialState = options.sendInitialState ?? true;

  return async (context: TContext): Promise<HttpResponse> => {
    const jobId = context.params?.[paramName];
    if (typeof jobId !== "string" || jobId.length === 0) {
      throw new NotFoundError("Job identifier is required.");
    }

    const job = await options.getJob(jobId, context);
    if (job === undefined) {
      throw new NotFoundError(`Job "${jobId}" was not found.`);
    }

    if (options.authorize !== undefined) {
      const allowed = await options.authorize(context, job);
      if (!allowed) {
        throw new ForbiddenError("Not authorized to stream events for this job.");
      }
    }

    const rawLastEventId = context.request.headers["last-event-id"];
    const lastEventId =
      typeof rawLastEventId === "string"
        ? sanitizeStreamField(rawLastEventId.trim(), 256)
        : undefined;

    const channel = `${channelPrefix}${job.id}`;
    const isTerminalNow = TERMINAL_JOB_STATUSES.has(job.status);

    // If job is already in terminal state and no replay requested or replay finished, emit snapshot and close
    if (isTerminalNow && closeOnTerminal) {
      const snapshotFrame = formatSseFrame({
        channel,
        data: {
          attempt: job.attempts,
          ...(job.error !== undefined ? { error: job.error } : {}),
          jobId: job.id,
          jobName: job.name,
          maxAttempts: job.maxAttempts,
          ...(job.progress !== undefined ? { progress: job.progress } : {}),
          queue: job.queue,
          ...(job.result !== undefined ? { result: job.result } : {}),
          status: job.status,
          timestampMs: job.updatedAtMs,
        },
        event:
          job.status === "completed"
            ? "job.completed"
            : job.status === "cancelled"
              ? "job.cancelled"
              : "job.dead_letter",
        id: `snap_${job.id}_${String(job.updatedAtMs)}`,
        timestampMs: job.updatedAtMs,
      });

      const oneShot: AsyncIterable<string> = {
        [Symbol.asyncIterator](): AsyncIterator<string> {
          let sent = false;
          return {
            next(): Promise<IteratorResult<string>> {
              if (sent) {
                return Promise.resolve({ done: true, value: undefined });
              }
              sent = true;
              return Promise.resolve({ done: false, value: snapshotFrame });
            },
          };
        },
      };
      return sse(oneShot, { signal: context.signal });
    }

    const subscription = options.stream.subscribe({
      channel,
      closeWhen: closeOnTerminal
        ? (evt: StreamEvent) => TERMINAL_EVENT_TYPES.has(evt.event)
        : undefined,
      heartbeatIntervalMs: options.heartbeatIntervalMs,
      lastEventId,
      signal: context.signal,
    });

    const initialFrame = formatSseFrame({
      channel,
      data: {
        attempt: job.attempts,
        jobId: job.id,
        jobName: job.name,
        maxAttempts: job.maxAttempts,
        ...(job.progress !== undefined ? { progress: job.progress } : {}),
        queue: job.queue,
        status: job.status,
        timestampMs: job.updatedAtMs,
      },
      event: "job.snapshot",
      id: `snap_${job.id}_${String(job.updatedAtMs)}`,
      timestampMs: job.updatedAtMs,
    });

    const combined: AsyncIterable<string> = {
      [Symbol.asyncIterator](): AsyncIterator<string> {
        let sentInitial = !sendInitialState;
        let finished = false;
        let lastObservedUpdatedAt = job.updatedAtMs;
        let lastObservedStatus = job.status;
        let lastObservedAttempts = job.attempts;
        let lastObservedProgressAt = job.progress?.updatedAtMs;
        let pollTimer: NodeJS.Timeout | undefined;
        let wakePoll: (() => void) | undefined;
        const inner = subscription[Symbol.asyncIterator]();

        if (options.pollIntervalMs !== undefined && options.pollIntervalMs > 0) {
          const pollMs = Math.max(20, options.pollIntervalMs);
          pollTimer = setInterval(() => {
            if (finished || context.signal.aborted) {
              return;
            }
            wakePoll?.();
          }, pollMs);
          pollTimer.unref();
        }

        const cleanupTimers = (): void => {
          finished = true;
          if (pollTimer !== undefined) {
            clearInterval(pollTimer);
            pollTimer = undefined;
          }
          wakePoll = undefined;
        };

        return {
          async next(): Promise<IteratorResult<string>> {
            if (!sentInitial) {
              sentInitial = true;
              return { done: false, value: initialFrame };
            }
            if (finished) {
              return { done: true, value: undefined };
            }

            for (;;) {
              if (context.signal.aborted) {
                cleanupTimers();
                await inner.return?.();
                return { done: true, value: undefined };
              }

              if (pollTimer === undefined) {
                const res = await inner.next();
                if (res.done === true) {
                  cleanupTimers();
                }
                return res;
              }

              const POLL_TICK = Symbol("poll-tick");
              const pollPromise = new Promise<typeof POLL_TICK>((resolve) => {
                wakePoll = () => {
                  wakePoll = undefined;
                  resolve(POLL_TICK);
                };
              });

              const raced = await Promise.race([inner.next(), pollPromise]);
              if (raced !== POLL_TICK) {
                if (raced.done === true) {
                  cleanupTimers();
                }
                return raced;
              }

              const latest = await options.getJob(jobId, context);
              const changed =
                latest !== undefined &&
                (latest.updatedAtMs > lastObservedUpdatedAt ||
                  latest.status !== lastObservedStatus ||
                  latest.attempts !== lastObservedAttempts ||
                  latest.progress?.updatedAtMs !== lastObservedProgressAt);
              if (changed) {
                lastObservedUpdatedAt = Math.max(lastObservedUpdatedAt, latest.updatedAtMs);
                lastObservedStatus = latest.status;
                lastObservedAttempts = latest.attempts;
                lastObservedProgressAt = latest.progress?.updatedAtMs;
                const isTerminal = TERMINAL_JOB_STATUSES.has(latest.status);
                const eventType =
                  latest.status === "completed"
                    ? "job.completed"
                    : latest.status === "cancelled"
                      ? "job.cancelled"
                      : latest.status === "dead_letter"
                        ? "job.dead_letter"
                        : "job.progress";
                const frame = formatSseFrame({
                  channel,
                  data: {
                    attempt: latest.attempts,
                    ...(latest.error !== undefined ? { error: latest.error } : {}),
                    jobId: latest.id,
                    jobName: latest.name,
                    maxAttempts: latest.maxAttempts,
                    ...(latest.progress !== undefined ? { progress: latest.progress } : {}),
                    queue: latest.queue,
                    ...(latest.result !== undefined ? { result: latest.result } : {}),
                    status: latest.status,
                    timestampMs: latest.updatedAtMs,
                  },
                  event: eventType,
                  id: `poll_${latest.id}_${String(latest.updatedAtMs)}`,
                  timestampMs: latest.updatedAtMs,
                });
                if (isTerminal && closeOnTerminal) {
                  cleanupTimers();
                  await inner.return?.();
                }
                return { done: false, value: frame };
              }
            }
          },
          async return(): Promise<IteratorResult<string>> {
            cleanupTimers();
            await inner.return?.();
            return { done: true, value: undefined };
          },
        };
      },
    };

    return sse(combined, { signal: context.signal });
  };
}
