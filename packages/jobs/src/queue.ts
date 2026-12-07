import { randomUUID } from "node:crypto";

import {
  defineJobClass,
  isJobClass,
  validateJobPayload,
  type ClassJobRegistration,
} from "./definition.js";
import { JobConfigurationError, JobNotFoundError } from "./errors.js";
import { MemoryQueueStore } from "./memory-store.js";
import { redactJobData, sanitizeJobValue, validateIdentifier } from "./redact.js";
import { resolveRetryPolicy } from "./retry.js";

import type {
  EnqueueOptions,
  JobDefinition,
  JobEvent,
  JobEventPublisher,
  JobExecutionContext,
  JobHandlerClass,
  JobHandlerInstance,
  JobHealthStatus,
  JobProcessor,
  JobRecord,
  JobTelemetryHooks,
  ListJobsOptions,
  QueueStats,
  QueueStore,
  ResolvedRetryPolicy,
  RetryPolicyInput,
} from "./contracts.js";
import type { Container } from "@rovixjs/core";

export interface RegisteredJobEntry<TPayload = unknown, TResult = unknown> {
  readonly definition: JobDefinition<TPayload, TResult>["name"];
  readonly options:
    JobDefinition<TPayload, TResult> | ClassJobRegistration<TPayload, TResult>["options"];
  readonly processor: JobProcessor<TPayload, TResult>;
  readonly retryPolicy: ResolvedRetryPolicy;
}

export interface CreateQueueOptions {
  readonly clock?: (() => number) | undefined;
  readonly defaultPriority?: number | undefined;
  readonly defaultTimeoutMs?: number | undefined;
  readonly eventPublisher?: JobEventPublisher | undefined;
  readonly name: string;
  readonly retry?: RetryPolicyInput | undefined;
  readonly store?: QueueStore | undefined;
  readonly telemetry?: JobTelemetryHooks | undefined;
}

/**
 * High-level queue facade bound to a {@link QueueStore}, default retry policy,
 * event publication, and telemetry hooks.
 */
export class QueueManager {
  readonly name: string;
  readonly store: QueueStore;
  readonly defaultPriority: number;
  readonly defaultRetry: ResolvedRetryPolicy;
  readonly defaultTimeoutMs: number | undefined;

  readonly #clock: () => number;
  readonly #eventPublisher: JobEventPublisher | undefined;
  readonly #notifyListeners = new Set<() => void>();
  readonly #telemetry: JobTelemetryHooks | undefined;

  constructor(options: CreateQueueOptions) {
    this.name = validateIdentifier("Queue name", options.name);
    this.store = options.store ?? new MemoryQueueStore();
    this.defaultPriority = options.defaultPriority ?? 0;
    this.defaultRetry = resolveRetryPolicy(options.retry);
    this.defaultTimeoutMs = options.defaultTimeoutMs;
    this.#clock = options.clock ?? Date.now;
    this.#eventPublisher = options.eventPublisher;
    this.#telemetry = options.telemetry;
  }

  onJobEnqueued(listener: () => void): () => void {
    this.#notifyListeners.add(listener);
    return () => {
      this.#notifyListeners.delete(listener);
    };
  }

  #notifyEnqueued(): void {
    for (const listener of this.#notifyListeners) {
      try {
        listener();
      } catch {
        // Local wake-up notification errors must never fail enqueue.
      }
    }
  }

  async publishEvent(event: JobEvent): Promise<void> {
    if (this.#eventPublisher === undefined) {
      return;
    }
    try {
      await this.#eventPublisher.publish(event);
    } catch {
      // Streaming/event publication must remain an optional non-fatal layer.
    }
  }

  async enqueue<TPayload = unknown>(
    jobName: string,
    payload: TPayload,
    options: EnqueueOptions = {},
  ): Promise<JobRecord<TPayload>> {
    const safeName = validateIdentifier("Job name", jobName);
    const targetQueue =
      options.queue !== undefined ? validateIdentifier("Queue name", options.queue) : this.name;
    const nowMs = this.#clock();

    let scheduledForMs = nowMs;
    if (options.runAt !== undefined) {
      scheduledForMs =
        options.runAt instanceof Date ? options.runAt.getTime() : Math.trunc(options.runAt);
    } else if (options.delayMs !== undefined && Number.isFinite(options.delayMs)) {
      scheduledForMs = nowMs + Math.max(0, Math.trunc(options.delayMs));
    }

    const mergedRetry =
      options.retry !== undefined
        ? resolveRetryPolicy(options.retry, options.maxAttempts)
        : options.maxAttempts !== undefined
          ? resolveRetryPolicy(this.defaultRetry, options.maxAttempts)
          : this.defaultRetry;

    const serializableRetry = {
      attempts: mergedRetry.attempts,
      backoff: mergedRetry.backoff,
      factor: mergedRetry.factor,
      initialDelayMs: mergedRetry.initialDelayMs,
      jitter: mergedRetry.jitter,
      maxDelayMs: mergedRetry.maxDelayMs,
    };
    const jobId = options.jobId ?? `job_${randomUUID()}`;
    const timeoutMs = options.timeoutMs ?? this.defaultTimeoutMs;

    const runEnqueue = async (): Promise<JobRecord<TPayload>> => {
      const record = await this.store.enqueue<TPayload>({
        ...(options.correlationId !== undefined ? { correlationId: options.correlationId } : {}),
        createdAtMs: nowMs,
        id: jobId,
        ...(options.idempotencyKey !== undefined ? { idempotencyKey: options.idempotencyKey } : {}),
        maxAttempts: mergedRetry.attempts,
        metadata: Object.freeze(sanitizeJobValue(options.metadata ?? {})),
        name: safeName,
        ...(options.ownerId !== undefined ? { ownerId: options.ownerId } : {}),
        payload: sanitizeJobValue(payload),
        priority: options.priority ?? this.defaultPriority,
        queue: targetQueue,
        retry: serializableRetry,
        scheduledForMs,
        ...(timeoutMs !== undefined ? { timeoutMs } : {}),
        ...(options.traceparent !== undefined ? { traceparent: options.traceparent } : {}),
      });

      this.#telemetry?.onEnqueued?.(targetQueue, safeName);
      this.#notifyEnqueued();

      await this.publishEvent(
        Object.freeze({
          attempt: record.attempts,
          ...(record.correlationId !== undefined ? { correlationId: record.correlationId } : {}),
          jobId: record.id,
          jobName: record.name,
          maxAttempts: record.maxAttempts,
          ...(record.ownerId !== undefined ? { ownerId: record.ownerId } : {}),
          queue: record.queue,
          status: record.status,
          timestampMs: nowMs,
          ...(record.traceparent !== undefined ? { traceparent: record.traceparent } : {}),
          type: "job.enqueued",
        }),
      );

      return record;
    };

    if (this.#telemetry?.withJobSpan !== undefined) {
      return this.#telemetry.withJobSpan(
        "enqueue",
        {
          jobId,
          jobName: safeName,
          queue: targetQueue,
          traceparent: options.traceparent,
        },
        runEnqueue,
      );
    }

    return runEnqueue();
  }

  getJob<TPayload = unknown, TResult = unknown>(
    jobId: string,
  ): Promise<JobRecord<TPayload, TResult> | undefined> {
    return this.store.getJob<TPayload, TResult>(this.name, jobId);
  }

  listJobs(options: Omit<ListJobsOptions, "queue"> = {}): Promise<readonly JobRecord[]> {
    return this.store.listJobs({ ...options, queue: this.name });
  }

  getStats(): Promise<QueueStats> {
    return this.store.getStats(this.name, this.#clock());
  }

  async cancel(jobId: string, reason?: string): Promise<JobRecord | undefined> {
    const nowMs = this.#clock();
    const record = await this.store.cancel(this.name, jobId, reason, nowMs);
    if (record !== undefined && record.status === "cancelled") {
      this.#telemetry?.onCancelled?.(this.name, record.name);
      await this.publishEvent(
        Object.freeze({
          attempt: record.attempts,
          ...(record.correlationId !== undefined ? { correlationId: record.correlationId } : {}),
          jobId: record.id,
          jobName: record.name,
          maxAttempts: record.maxAttempts,
          ...(record.ownerId !== undefined ? { ownerId: record.ownerId } : {}),
          queue: record.queue,
          status: record.status,
          timestampMs: nowMs,
          ...(record.traceparent !== undefined ? { traceparent: record.traceparent } : {}),
          type: "job.cancelled",
        }),
      );
    }
    return record;
  }

  listDeadLetter(options?: {
    readonly limit?: number;
    readonly offset?: number;
  }): Promise<readonly JobRecord[]> {
    return this.store.listDeadLetter(this.name, options);
  }

  async retryDeadLetter(jobId: string): Promise<JobRecord | undefined> {
    const retried = await this.store.retryDeadLetter(this.name, jobId, this.#clock());
    if (retried !== undefined) {
      this.#notifyEnqueued();
    }
    return retried;
  }

  purgeDeadLetter(jobId?: string): Promise<number> {
    return this.store.purgeDeadLetter(this.name, jobId);
  }

  ping(signal?: AbortSignal): Promise<JobHealthStatus> {
    return this.store.ping(signal);
  }
}

export function createQueue(options: CreateQueueOptions): QueueManager {
  return new QueueManager(options);
}

export interface CreateJobManagerOptions {
  readonly clock?: (() => number) | undefined;
  readonly container?: Container | (() => Container | undefined) | undefined;
  readonly defaultQueue?: string | undefined;
  readonly eventPublisher?: JobEventPublisher | undefined;
  readonly queue?: QueueManager | undefined;
  readonly retry?: RetryPolicyInput | undefined;
  readonly store?: QueueStore | undefined;
  readonly telemetry?: JobTelemetryHooks | undefined;
}

/**
 * Coordinates job definition registration (functional and class-based DI),
 * payload validation, and queue operations.
 */
export class JobManager {
  readonly queue: QueueManager;

  readonly #containerProvider: (() => Container | undefined) | undefined;
  readonly #registry = new Map<string, RegisteredJobEntry>();

  constructor(options: CreateJobManagerOptions = {}) {
    const rawContainer = options.container;
    this.#containerProvider =
      typeof rawContainer === "function"
        ? rawContainer
        : rawContainer !== undefined
          ? () => rawContainer
          : undefined;
    this.queue =
      options.queue ??
      createQueue({
        clock: options.clock,
        eventPublisher: options.eventPublisher,
        name: options.defaultQueue ?? "default",
        retry: options.retry,
        store: options.store,
        telemetry: options.telemetry,
      });
  }

  register<TPayload = unknown, TResult = unknown>(
    job:
      | JobDefinition<TPayload, TResult>
      | JobHandlerClass<TPayload, TResult>
      | ClassJobRegistration<TPayload, TResult>,
  ): this {
    if (isJobClass(job)) {
      return this.registerClass(job);
    }

    if ("handlerClass" in job) {
      return this.registerClass(job.handlerClass, {
        ...job.options,
        name: job.options.name,
      });
    }

    const name = validateIdentifier("Job name", job.name);
    if (this.#registry.has(name)) {
      throw new JobConfigurationError(`Job "${name}" is already registered.`);
    }

    const validator = job.schema ?? job.validate;
    const retryPolicy = resolveRetryPolicy(job.retry ?? this.queue.defaultRetry);

    const processor: JobProcessor<TPayload, TResult> = {
      definition: job,
      async execute(
        rawPayload: TPayload,
        context: JobExecutionContext<TPayload>,
      ): Promise<TResult> {
        const validated = await validateJobPayload(name, rawPayload, validator);
        return job.handler(validated, context);
      },
    };

    this.#registry.set(name, {
      definition: name,
      options: job,
      processor,
      retryPolicy,
    });

    return this;
  }

  registerClass<TPayload = unknown, TResult = unknown>(
    handlerClass: JobHandlerClass<TPayload, TResult>,
    options?: Omit<JobDefinition<TPayload, TResult>, "handler" | "name"> & {
      readonly name?: string | undefined;
    },
  ): this {
    const registration = defineJobClass(handlerClass, {
      ...options,
      name: options?.name ?? handlerClass.jobName ?? handlerClass.name,
    });

    const name = registration.options.name;
    if (this.#registry.has(name)) {
      throw new JobConfigurationError(`Job "${name}" is already registered.`);
    }

    const validator = registration.options.schema ?? registration.options.validate;
    const retryPolicy = resolveRetryPolicy(registration.options.retry ?? this.queue.defaultRetry);
    const getContainer = this.#containerProvider;

    const resolveInstance = (): JobHandlerInstance<TPayload, TResult> => {
      const container = getContainer?.();
      if (container !== undefined) {
        try {
          if (container.has(handlerClass)) {
            return container.get(handlerClass);
          }
        } catch {
          // Fallback to manual inject resolution below if not explicitly registered in container.
        }
        const injectTokens = handlerClass.inject;
        if (injectTokens !== undefined && injectTokens.length > 0) {
          const deps = injectTokens.map((token) => container.get(token));
          return new (
            handlerClass as new (...args: unknown[]) => JobHandlerInstance<TPayload, TResult>
          )(...deps);
        }
      }

      if (handlerClass.inject !== undefined && handlerClass.inject.length > 0) {
        throw new JobConfigurationError(
          `Class job "${name}" declares static readonly inject dependencies, but no Container was provided or token is missing.`,
        );
      }

      return new handlerClass();
    };

    const processor: JobProcessor<TPayload, TResult> = {
      definition: registration.options,
      async execute(
        rawPayload: TPayload,
        context: JobExecutionContext<TPayload>,
      ): Promise<TResult> {
        const validated = await validateJobPayload(name, rawPayload, validator);
        const instance = resolveInstance();
        return instance.handle(validated, context);
      },
    };

    this.#registry.set(name, {
      definition: name,
      options: registration.options,
      processor,
      retryPolicy,
    });

    return this;
  }

  getRegistration(name: string): RegisteredJobEntry | undefined {
    return this.#registry.get(name);
  }

  has(name: string): boolean {
    return this.#registry.has(name);
  }

  listRegisteredJobs(): readonly string[] {
    return Object.freeze(Array.from(this.#registry.keys()));
  }

  async enqueue<TPayload = unknown>(
    jobName: string,
    payload: TPayload,
    options: EnqueueOptions = {},
  ): Promise<JobRecord<TPayload>> {
    const entry = this.#registry.get(jobName);
    if (entry !== undefined) {
      const validator = entry.options.schema ?? entry.options.validate;
      const validated = await validateJobPayload(jobName, payload, validator);
      const mergedOptions: EnqueueOptions = {
        ...options,
        priority: options.priority ?? entry.options.priority,
        queue: options.queue ?? entry.options.queue,
        retry: options.retry ?? entry.options.retry,
        timeoutMs: options.timeoutMs ?? entry.options.timeoutMs,
      };
      return this.queue.enqueue<TPayload>(jobName, validated as TPayload, mergedOptions);
    }

    // Allow enqueueing by name for remote-worker producer topologies where handler lives in another process.
    return this.queue.enqueue<TPayload>(jobName, payload, options);
  }

  async executeRegisteredJob(record: JobRecord, context: JobExecutionContext): Promise<unknown> {
    const entry = this.#registry.get(record.name);
    if (entry === undefined) {
      throw new JobNotFoundError(record.name);
    }
    return entry.processor.execute(record.payload, context);
  }

  redactPayload(jobName: string, payload: unknown): unknown {
    const entry = this.#registry.get(jobName);
    return redactJobData(payload, entry?.options.redactFields);
  }

  getJob<TPayload = unknown, TResult = unknown>(
    jobId: string,
  ): Promise<JobRecord<TPayload, TResult> | undefined> {
    return this.queue.getJob<TPayload, TResult>(jobId);
  }

  listJobs(options?: Omit<ListJobsOptions, "queue">): Promise<readonly JobRecord[]> {
    return this.queue.listJobs(options);
  }

  cancel(jobId: string, reason?: string): Promise<JobRecord | undefined> {
    return this.queue.cancel(jobId, reason);
  }

  getStats(): Promise<QueueStats> {
    return this.queue.getStats();
  }

  listDeadLetter(options?: {
    readonly limit?: number;
    readonly offset?: number;
  }): Promise<readonly JobRecord[]> {
    return this.queue.listDeadLetter(options);
  }

  retryDeadLetter(jobId: string): Promise<JobRecord | undefined> {
    return this.queue.retryDeadLetter(jobId);
  }

  purgeDeadLetter(jobId?: string): Promise<number> {
    return this.queue.purgeDeadLetter(jobId);
  }

  ping(signal?: AbortSignal): Promise<JobHealthStatus> {
    return this.queue.ping(signal);
  }
}

export function createJobManager(options: CreateJobManagerOptions = {}): JobManager {
  return new JobManager(options);
}
