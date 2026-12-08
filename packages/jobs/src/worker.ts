import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";

import { JobCancelledError, JobConfigurationError, JobTimeoutError } from "./errors.js";
import { redactJobData, redactJobError, sanitizeJobValue, validateIdentifier } from "./redact.js";
import { computeRetryDelayMs, isErrorRetryable, resolveRetryPolicy } from "./retry.js";

import type {
  JobAttemptRecord,
  JobExecutionContext,
  JobHealthStatus,
  JobProgress,
  JobProgressInput,
  JobRecord,
  JobTelemetryHooks,
  WorkerHealthStatus,
  WorkerStatusState,
} from "./contracts.js";
import type { JobManager, QueueManager } from "./queue.js";
import type { CoreLogger } from "@rovixjs/core";

export interface CreateWorkerOptions {
  readonly clock?: (() => number) | undefined;
  readonly concurrency?: number | undefined;
  readonly heartbeatIntervalMs?: number | undefined;
  readonly jobManager: JobManager;
  readonly leaseDurationMs?: number | undefined;
  readonly logger?: CoreLogger | undefined;
  readonly maxPollIntervalMs?: number | undefined;
  readonly minPollIntervalMs?: number | undefined;
  readonly pollIntervalMs?: number | undefined;
  readonly progressThrottleMs?: number | undefined;
  readonly queue?: QueueManager | undefined;
  readonly recoveryIntervalMs?: number | undefined;
  readonly shutdownTimeoutMs?: number | undefined;
  readonly telemetry?: JobTelemetryHooks | undefined;
  readonly workerId?: string | undefined;
}

function normalizeProgressInput(
  input: JobProgressInput,
  nowMs: number,
  redactKeys?: readonly string[],
): JobProgress {
  if (typeof input === "number") {
    const pct = Math.min(100, Math.max(0, Math.round(input)));
    return Object.freeze({
      percentage: pct,
      updatedAtMs: nowMs,
    });
  }

  let percentage = input.percentage;
  if (
    percentage === undefined &&
    input.current !== undefined &&
    input.total !== undefined &&
    input.total > 0
  ) {
    percentage = Math.min(100, Math.max(0, Math.round((input.current / input.total) * 100)));
  } else if (percentage !== undefined) {
    percentage = Math.min(100, Math.max(0, Math.round(percentage)));
  }

  return Object.freeze({
    ...(input.current !== undefined ? { current: input.current } : {}),
    ...(input.message !== undefined ? { message: input.message } : {}),
    ...(input.metadata !== undefined
      ? {
          metadata: Object.freeze(redactJobData(sanitizeJobValue(input.metadata), redactKeys)),
        }
      : {}),
    ...(percentage !== undefined ? { percentage } : {}),
    ...(input.stage !== undefined ? { stage: input.stage } : {}),
    ...(input.total !== undefined ? { total: input.total } : {}),
    updatedAtMs: nowMs,
  });
}

/**
 * Bounded-concurrency worker runtime with lease heartbeats, abandoned job recovery,
 * per-job error isolation, timeout enforcement, throttled progress updates, and graceful shutdown.
 */
export class Worker {
  readonly concurrency: number;
  readonly leaseDurationMs: number;
  readonly queue: QueueManager;
  readonly workerId: string;

  readonly #activeTasks = new Map<
    string,
    { controller: AbortController; promise: Promise<void> }
  >();
  readonly #clock: () => number;
  readonly #heartbeatIntervalMs: number;
  readonly #jobManager: JobManager;
  readonly #logger: CoreLogger | undefined;
  readonly #maxPollIntervalMs: number;
  readonly #minPollIntervalMs: number;
  readonly #progressThrottleMs: number;
  readonly #recoveryIntervalMs: number;
  readonly #shutdownTimeoutMs: number;
  readonly #telemetry: JobTelemetryHooks | undefined;

  #currentPollMs: number;
  #failedCount = 0;
  #heartbeatTimer: NodeJS.Timeout | undefined;
  #isPolling = false;
  #lastError: string | undefined;
  #pollTimer: NodeJS.Timeout | undefined;
  #processedCount = 0;
  #recoveryTimer: NodeJS.Timeout | undefined;
  #state: WorkerStatusState = "idle";
  #stopPromise: Promise<void> | undefined;
  #unsubscribeEnqueue: (() => void) | undefined;

  constructor(options: CreateWorkerOptions) {
    const concurrency = options.concurrency ?? 5;
    if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 1000) {
      throw new JobConfigurationError(
        `Worker concurrency must be an integer between 1 and 1000 (received ${String(concurrency)}).`,
      );
    }

    this.#jobManager = options.jobManager;
    this.queue = options.queue ?? options.jobManager.queue;
    this.concurrency = concurrency;
    this.workerId =
      options.workerId !== undefined
        ? validateIdentifier("Worker ID", options.workerId)
        : `worker_${randomUUID().slice(0, 8)}`;
    this.leaseDurationMs = Math.max(500, options.leaseDurationMs ?? 30_000);
    this.#heartbeatIntervalMs = Math.max(
      100,
      options.heartbeatIntervalMs ?? Math.floor(this.leaseDurationMs / 3),
    );
    this.#recoveryIntervalMs = Math.max(
      200,
      options.recoveryIntervalMs ?? Math.floor(this.leaseDurationMs / 2),
    );
    this.#minPollIntervalMs = Math.max(
      5,
      options.minPollIntervalMs ?? options.pollIntervalMs ?? 25,
    );
    this.#maxPollIntervalMs = Math.max(
      this.#minPollIntervalMs,
      options.maxPollIntervalMs ??
        (options.pollIntervalMs !== undefined ? options.pollIntervalMs * 4 : 500),
    );
    this.#currentPollMs = this.#minPollIntervalMs;
    this.#progressThrottleMs = Math.max(0, options.progressThrottleMs ?? 100);
    this.#shutdownTimeoutMs = Math.max(100, options.shutdownTimeoutMs ?? 10_000);
    this.#clock = options.clock ?? Date.now;
    this.#logger = options.logger;
    this.#telemetry = options.telemetry;
  }

  get state(): WorkerStatusState {
    return this.#state;
  }

  get activeCount(): number {
    return this.#activeTasks.size;
  }

  start(): void {
    if (this.#state === "running") {
      return;
    }
    if (this.#state === "stopping") {
      throw new JobConfigurationError("Cannot start worker while it is stopping.");
    }

    this.#state = "running";
    this.#stopPromise = undefined;
    this.#currentPollMs = this.#minPollIntervalMs;

    this.#unsubscribeEnqueue = this.queue.onJobEnqueued(() => {
      if (this.#state === "running") {
        this.#currentPollMs = this.#minPollIntervalMs;
        this.#schedulePoll(0);
      }
    });

    this.#heartbeatTimer = setInterval(() => {
      void this.#renewActiveLeases();
    }, this.#heartbeatIntervalMs);
    this.#heartbeatTimer.unref();

    this.#recoveryTimer = setInterval(() => {
      void this.#recoverAbandoned();
    }, this.#recoveryIntervalMs);
    this.#recoveryTimer.unref();

    this.#schedulePoll(0);
  }

  async stop(signal?: AbortSignal): Promise<void> {
    if (this.#stopPromise !== undefined) {
      return this.#stopPromise;
    }
    if (this.#state === "idle" || this.#state === "stopped") {
      this.#state = "stopped";
      return;
    }

    this.#state = "stopping";
    this.#clearTimers();

    this.#stopPromise = this.#runStop(signal);
    return this.#stopPromise;
  }

  async close(signal?: AbortSignal): Promise<void> {
    return this.stop(signal);
  }

  async #runStop(signal?: AbortSignal): Promise<void> {
    if (this.#activeTasks.size > 0) {
      const activePromises = Array.from(this.#activeTasks.values()).map((entry) => entry.promise);
      const drainAll = Promise.allSettled(activePromises);

      let timeoutId: NodeJS.Timeout | undefined;
      let onAbort: (() => void) | undefined;

      const waitLimit = new Promise<"timeout">((resolve) => {
        if (signal?.aborted === true) {
          resolve("timeout");
          return;
        }
        onAbort = () => {
          resolve("timeout");
        };
        signal?.addEventListener("abort", onAbort, { once: true });
        timeoutId = setTimeout(() => {
          resolve("timeout");
        }, this.#shutdownTimeoutMs);
        timeoutId.unref();
      });

      const outcome = await Promise.race([drainAll.then(() => "drained" as const), waitLimit]);

      if (timeoutId !== undefined) {
        clearTimeout(timeoutId);
      }
      if (onAbort !== undefined) {
        signal?.removeEventListener("abort", onAbort);
      }

      if (outcome === "timeout" && this.#activeTasks.size > 0) {
        // Abort remaining active jobs so cooperative handlers clean up and release leases
        for (const [jobId, entry] of this.#activeTasks.entries()) {
          entry.controller.abort(new JobCancelledError(jobId, "Worker shutdown timeout elapsed."));
        }
        await Promise.race([
          Promise.allSettled(Array.from(this.#activeTasks.values()).map((e) => e.promise)),
          new Promise<void>((resolve) => {
            const grace = setTimeout(resolve, 150);
            grace.unref();
          }),
        ]);
      }
    }

    this.#state = "stopped";
  }

  #clearTimers(): void {
    if (this.#pollTimer !== undefined) {
      clearTimeout(this.#pollTimer);
      this.#pollTimer = undefined;
    }
    if (this.#heartbeatTimer !== undefined) {
      clearInterval(this.#heartbeatTimer);
      this.#heartbeatTimer = undefined;
    }
    if (this.#recoveryTimer !== undefined) {
      clearInterval(this.#recoveryTimer);
      this.#recoveryTimer = undefined;
    }
    this.#unsubscribeEnqueue?.();
    this.#unsubscribeEnqueue = undefined;
  }

  #schedulePoll(delayMs: number): void {
    if (this.#state !== "running") {
      return;
    }
    if (this.#pollTimer !== undefined) {
      clearTimeout(this.#pollTimer);
      this.#pollTimer = undefined;
    }
    this.#pollTimer = setTimeout(() => {
      this.#pollTimer = undefined;
      void this.#pollOnce();
    }, delayMs);
    this.#pollTimer.unref();
  }

  async #pollOnce(): Promise<void> {
    if (this.#state !== "running" || this.#isPolling) {
      return;
    }
    this.#isPolling = true;
    let reservedAny = false;

    try {
      while (
        (this.#state as WorkerStatusState) === "running" &&
        this.#activeTasks.size < this.concurrency
      ) {
        const record = await this.queue.store.reserve(
          this.queue.name,
          this.workerId,
          this.leaseDurationMs,
          this.#clock(),
        );
        if (record === undefined) {
          break;
        }
        reservedAny = true;
        void this.#dispatchJob(record);
      }
    } catch (cause) {
      this.#lastError = cause instanceof Error ? cause.message : "Worker poll failed";
      this.#logger?.error?.({
        event: "jobs.worker.poll_error",
        state: this.#lastError,
      });
    } finally {
      this.#isPolling = false;
      if ((this.#state as WorkerStatusState) === "running") {
        if (reservedAny) {
          this.#currentPollMs = this.#minPollIntervalMs;
          if (this.#activeTasks.size < this.concurrency) {
            this.#schedulePoll(0);
          }
        } else {
          this.#currentPollMs = Math.min(
            this.#maxPollIntervalMs,
            Math.round(this.#currentPollMs * 1.5),
          );
          this.#schedulePoll(this.#currentPollMs);
        }
      }
    }
  }

  async #renewActiveLeases(): Promise<void> {
    if (this.#state !== "running" || this.#activeTasks.size === 0) {
      return;
    }

    for (const [jobId, entry] of this.#activeTasks.entries()) {
      try {
        const renewed = await this.queue.store.renewLease(
          this.queue.name,
          jobId,
          this.workerId,
          this.leaseDurationMs,
          this.#clock(),
        );
        if (!renewed) {
          const latest = await this.queue.store.getJob(this.queue.name, jobId);
          if (latest?.cancellationRequested === true || latest?.status === "cancelled") {
            entry.controller.abort(new JobCancelledError(jobId, "Job cancellation requested."));
          }
        }
      } catch {
        // Lease renewal failure will naturally cause lease expiry if store stays unreachable.
      }
    }
  }

  async #recoverAbandoned(): Promise<void> {
    if (this.#state !== "running") {
      return;
    }
    try {
      const recovered = await this.queue.store.recoverAbandonedJobs(
        this.queue.name,
        this.#clock(),
        50,
      );
      if (recovered.length > 0) {
        this.#currentPollMs = this.#minPollIntervalMs;
        this.#schedulePoll(0);
      }
    } catch {
      // Transient recovery failure retried on next interval.
    }
  }

  /**
   * Process up to `concurrency` available jobs immediately (deterministic helper for tests and batch ticks).
   */
  async processAvailable(): Promise<number> {
    const dispatched: Promise<void>[] = [];
    while (this.#activeTasks.size < this.concurrency) {
      const record = await this.queue.store.reserve(
        this.queue.name,
        this.workerId,
        this.leaseDurationMs,
        this.#clock(),
      );
      if (record === undefined) {
        break;
      }
      dispatched.push(this.#dispatchJob(record));
    }
    await Promise.allSettled(dispatched);
    return dispatched.length;
  }

  #dispatchJob(record: JobRecord): Promise<void> {
    const controller = new AbortController();
    const taskPromise = this.#executeJob(record, controller)
      .catch(() => {
        // Error isolation: #executeJob already handles and logs all failures.
      })
      .finally(() => {
        this.#activeTasks.delete(record.id);
        this.#telemetry?.onWorkerActiveChange?.(this.queue.name, this.workerId, -1);
        if (this.#state === "running" && this.#activeTasks.size < this.concurrency) {
          this.#schedulePoll(0);
        }
      });

    this.#activeTasks.set(record.id, { controller, promise: taskPromise });
    this.#telemetry?.onWorkerActiveChange?.(this.queue.name, this.workerId, 1);
    return taskPromise;
  }

  async #executeJob(record: JobRecord, controller: AbortController): Promise<void> {
    const startedAtMs = this.#clock();
    const startPerf = performance.now();
    const entry = this.#jobManager.getRegistration(record.name);
    const redactFields = entry?.options.redactFields;
    const throttleMs = entry?.options.progressThrottleMs ?? this.#progressThrottleMs;

    let latestProgress: JobProgress | undefined = record.progress;
    let lastProgressWriteMs = 0;
    let pendingProgress: JobProgress | undefined;
    let flushTimer: NodeJS.Timeout | undefined;

    const flushProgress = async (progress: JobProgress): Promise<void> => {
      lastProgressWriteMs = this.#clock();
      pendingProgress = undefined;
      try {
        await this.queue.store.updateProgress(this.queue.name, record.id, this.workerId, progress);
        await this.queue.publishEvent(
          Object.freeze({
            attempt: record.attempts,
            ...(record.correlationId !== undefined ? { correlationId: record.correlationId } : {}),
            jobId: record.id,
            jobName: record.name,
            maxAttempts: record.maxAttempts,
            ...(record.ownerId !== undefined ? { ownerId: record.ownerId } : {}),
            progress,
            queue: record.queue,
            status: "active",
            timestampMs: progress.updatedAtMs,
            ...(record.traceparent !== undefined ? { traceparent: record.traceparent } : {}),
            type: "job.progress",
          }),
        );
      } catch {
        // Progress updates are best-effort and must not fail the job.
      }
    };

    const context: JobExecutionContext = Object.freeze({
      attempt: record.attempts,
      ...(record.correlationId !== undefined ? { correlationId: record.correlationId } : {}),
      isCancelled: () => controller.signal.aborted,
      jobId: record.id,
      jobName: record.name,
      log: (level, message, meta) => {
        const safeMeta = meta !== undefined ? redactJobData(meta, redactFields) : undefined;
        const payload = {
          event: `jobs.handler.${level}`,
          state: safeMeta !== undefined ? JSON.stringify(safeMeta) : message,
        };
        if (level === "error") {
          this.#logger?.error?.(payload);
        } else if (level === "warn") {
          this.#logger?.warn?.(payload);
        } else if (level === "debug") {
          this.#logger?.debug?.(payload);
        } else {
          this.#logger?.info?.(payload);
        }
      },
      logger: this.#logger,
      maxAttempts: record.maxAttempts,
      metadata: record.metadata,
      ...(record.ownerId !== undefined ? { ownerId: record.ownerId } : {}),
      payload: record.payload,
      get progress(): JobProgress | undefined {
        return latestProgress;
      },
      queueName: record.queue,
      signal: controller.signal,
      ...(record.traceparent !== undefined ? { traceparent: record.traceparent } : {}),
      updateProgress: async (input: JobProgressInput): Promise<void> => {
        const now = this.#clock();
        const normalized = normalizeProgressInput(input, now, redactFields);
        latestProgress = normalized;

        const isTerminalProgress =
          normalized.percentage === 100 ||
          (normalized.total !== undefined &&
            normalized.current !== undefined &&
            normalized.current >= normalized.total);

        if (throttleMs <= 0 || isTerminalProgress || now - lastProgressWriteMs >= throttleMs) {
          if (flushTimer !== undefined) {
            clearTimeout(flushTimer);
            flushTimer = undefined;
          }
          await flushProgress(normalized);
        } else {
          pendingProgress = normalized;
          if (flushTimer === undefined) {
            const waitMs = Math.max(1, throttleMs - (now - lastProgressWriteMs));
            flushTimer = setTimeout(() => {
              flushTimer = undefined;
              if (pendingProgress !== undefined && !controller.signal.aborted) {
                void flushProgress(pendingProgress);
              }
            }, waitMs);
            flushTimer.unref();
          }
        }
      },
    });

    await this.queue.publishEvent(
      Object.freeze({
        attempt: record.attempts,
        ...(record.correlationId !== undefined ? { correlationId: record.correlationId } : {}),
        jobId: record.id,
        jobName: record.name,
        maxAttempts: record.maxAttempts,
        ...(record.ownerId !== undefined ? { ownerId: record.ownerId } : {}),
        queue: record.queue,
        status: "active",
        timestampMs: startedAtMs,
        ...(record.traceparent !== undefined ? { traceparent: record.traceparent } : {}),
        type: "job.started",
      }),
    );

    let timeoutHandle: NodeJS.Timeout | undefined;
    const timeoutMs = record.timeoutMs;

    const runHandler = (): Promise<unknown> => {
      const execute = (): Promise<unknown> =>
        this.#jobManager.executeRegisteredJob(record, context);
      if (this.#telemetry?.withJobSpan !== undefined) {
        return this.#telemetry.withJobSpan(
          "process",
          {
            jobId: record.id,
            jobName: record.name,
            queue: record.queue,
            traceparent: record.traceparent,
          },
          execute,
        );
      }
      return execute();
    };

    try {
      const executionPromise = runHandler();
      let result: unknown;

      if (timeoutMs !== undefined && Number.isFinite(timeoutMs) && timeoutMs > 0) {
        result = await Promise.race([
          executionPromise,
          new Promise<never>((_resolve, reject) => {
            timeoutHandle = setTimeout(() => {
              const timeoutError = new JobTimeoutError(record.id, timeoutMs);
              controller.abort(timeoutError);
              reject(timeoutError);
            }, timeoutMs);
            timeoutHandle.unref();
          }),
        ]);
      } else {
        result = await executionPromise;
      }

      if (flushTimer !== undefined) {
        clearTimeout(flushTimer);
        flushTimer = undefined;
      }

      if (
        this.#state === "stopping" &&
        controller.signal.aborted &&
        controller.signal.reason instanceof JobCancelledError
      ) {
        try {
          await this.queue.store.release(
            this.queue.name,
            record.id,
            this.workerId,
            0,
            this.#clock(),
          );
        } catch {
          // Best-effort lease release when store is unavailable during shutdown
        }
        return;
      }

      if (pendingProgress !== undefined) {
        await flushProgress(pendingProgress);
      }

      const completedAtMs = this.#clock();
      const durationMs = Math.max(0, Math.round((performance.now() - startPerf) * 100) / 100);
      const acked = await this.queue.store.acknowledge(
        this.queue.name,
        record.id,
        this.workerId,
        result,
        completedAtMs,
      );

      if (acked !== undefined) {
        this.#processedCount += 1;
        this.#telemetry?.onCompleted?.(this.queue.name, record.name, durationMs);
        await this.queue.publishEvent(
          Object.freeze({
            attempt: acked.attempts,
            ...(acked.correlationId !== undefined ? { correlationId: acked.correlationId } : {}),
            jobId: acked.id,
            jobName: acked.name,
            maxAttempts: acked.maxAttempts,
            ...(acked.ownerId !== undefined ? { ownerId: acked.ownerId } : {}),
            ...(acked.progress !== undefined ? { progress: acked.progress } : {}),
            queue: acked.queue,
            ...(acked.result !== undefined
              ? { result: redactJobData(acked.result, redactFields) }
              : {}),
            status: acked.status,
            timestampMs: completedAtMs,
            ...(acked.traceparent !== undefined ? { traceparent: acked.traceparent } : {}),
            type: "job.completed",
          }),
        );
      }
    } catch (cause) {
      if (flushTimer !== undefined) {
        clearTimeout(flushTimer);
        flushTimer = undefined;
      }

      const endedAtMs = this.#clock();
      const durationMs = Math.max(0, Math.round((performance.now() - startPerf) * 100) / 100);

      // If worker is shutting down and aborted the job, release back to queue instead of burning attempt
      if (this.#state === "stopping" && cause instanceof JobCancelledError) {
        try {
          await this.queue.store.release(this.queue.name, record.id, this.workerId, 0, endedAtMs);
        } catch {
          // Best-effort lease release when store is unavailable during shutdown
        }
        return;
      }

      const latest = await this.queue.store.getJob(this.queue.name, record.id);
      if (latest?.cancellationRequested === true) {
        await this.queue.store.cancel(
          this.queue.name,
          record.id,
          "Cancelled during execution",
          endedAtMs,
        );
        this.#telemetry?.onCancelled?.(this.queue.name, record.name);
        await this.queue.publishEvent(
          Object.freeze({
            attempt: record.attempts,
            ...(record.correlationId !== undefined ? { correlationId: record.correlationId } : {}),
            jobId: record.id,
            jobName: record.name,
            maxAttempts: record.maxAttempts,
            ...(record.ownerId !== undefined ? { ownerId: record.ownerId } : {}),
            queue: record.queue,
            status: "cancelled",
            timestampMs: endedAtMs,
            ...(record.traceparent !== undefined ? { traceparent: record.traceparent } : {}),
            type: "job.cancelled",
          }),
        );
        return;
      }

      const effectivePolicy =
        entry?.retryPolicy ?? resolveRetryPolicy(record.retry, record.maxAttempts);
      const retryable = isErrorRetryable(cause, effectivePolicy);
      const errorSnapshot = redactJobError(cause, {
        nowMs: endedAtMs,
        retryable,
      });

      const attemptRecord: JobAttemptRecord = Object.freeze({
        attempt: record.attempts,
        durationMs,
        endedAtMs,
        ...(errorSnapshot.code !== undefined ? { errorCode: errorSnapshot.code } : {}),
        errorMessage: errorSnapshot.message,
        retryable,
        startedAtMs,
      });

      this.#failedCount += 1;
      this.#lastError = errorSnapshot.message;
      this.#telemetry?.onFailed?.(this.queue.name, record.name, durationMs);

      if (retryable && record.attempts < record.maxAttempts) {
        const delayMs = computeRetryDelayMs(effectivePolicy, record.attempts);
        const nextRunAtMs = endedAtMs + delayMs;
        const retried = await this.queue.store.scheduleRetry(
          this.queue.name,
          record.id,
          this.workerId,
          nextRunAtMs,
          errorSnapshot,
          attemptRecord,
          endedAtMs,
        );
        if (retried !== undefined) {
          this.#telemetry?.onRetried?.(this.queue.name, record.name);
          await this.queue.publishEvent(
            Object.freeze({
              attempt: retried.attempts,
              ...(retried.correlationId !== undefined
                ? { correlationId: retried.correlationId }
                : {}),
              error: errorSnapshot,
              jobId: retried.id,
              jobName: retried.name,
              maxAttempts: retried.maxAttempts,
              ...(retried.ownerId !== undefined ? { ownerId: retried.ownerId } : {}),
              queue: retried.queue,
              status: retried.status,
              timestampMs: endedAtMs,
              ...(retried.traceparent !== undefined ? { traceparent: retried.traceparent } : {}),
              type: "job.retrying",
            }),
          );
        }
      } else {
        const dead = await this.queue.store.moveToDeadLetter(
          this.queue.name,
          record.id,
          this.workerId,
          errorSnapshot,
          attemptRecord,
          endedAtMs,
        );
        if (dead !== undefined) {
          this.#telemetry?.onDeadLetter?.(this.queue.name, record.name);
          await this.queue.publishEvent(
            Object.freeze({
              attempt: dead.attempts,
              ...(dead.correlationId !== undefined ? { correlationId: dead.correlationId } : {}),
              error: errorSnapshot,
              jobId: dead.id,
              jobName: dead.name,
              maxAttempts: dead.maxAttempts,
              ...(dead.ownerId !== undefined ? { ownerId: dead.ownerId } : {}),
              queue: dead.queue,
              status: "dead_letter",
              timestampMs: endedAtMs,
              ...(dead.traceparent !== undefined ? { traceparent: dead.traceparent } : {}),
              type: "job.dead_letter",
            }),
          );
        }
      }
    } finally {
      if (timeoutHandle !== undefined) {
        clearTimeout(timeoutHandle);
      }
    }
  }

  getStatus(): WorkerHealthStatus {
    return Object.freeze({
      activeJobs: this.#activeTasks.size,
      concurrency: this.concurrency,
      failedCount: this.#failedCount,
      ...(this.#lastError !== undefined ? { lastError: this.#lastError } : {}),
      processedCount: this.#processedCount,
      queue: this.queue.name,
      state: this.#state,
      workerId: this.workerId,
    });
  }

  asHealthCheck(): {
    readonly name: string;
    check: (signal?: AbortSignal) => Promise<JobHealthStatus>;
  } {
    return {
      name: `worker:${this.queue.name}:${this.workerId}`,
      check: async (signal?: AbortSignal): Promise<JobHealthStatus> => {
        const storeHealth = await this.queue.ping(signal);
        const status =
          this.#state === "failed"
            ? "unhealthy"
            : this.#state === "running" && storeHealth.status === "healthy"
              ? "healthy"
              : storeHealth.status === "unavailable"
                ? "unavailable"
                : "degraded";
        return Object.freeze({
          details: Object.freeze({
            activeJobs: this.#activeTasks.size,
            concurrency: this.concurrency,
            failedCount: this.#failedCount,
            processedCount: this.#processedCount,
            queue: this.queue.name,
            workerState: this.#state,
          }),
          ...(storeHealth.error !== undefined ? { error: storeHealth.error } : {}),
          latencyMs: storeHealth.latencyMs,
          message: `Worker ${this.workerId} is ${this.#state}.`,
          name: `worker:${this.queue.name}:${this.workerId}`,
          status,
          timestamp: this.#clock(),
        });
      },
    };
  }
}

export function createWorker(options: CreateWorkerOptions): Worker {
  return new Worker(options);
}
