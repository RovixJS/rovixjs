import type { ClassConstructor, CoreLogger, ProviderToken } from "@rovixjs/core";

export type JobStatus =
  "waiting" | "delayed" | "active" | "completed" | "failed" | "cancelled" | "dead_letter";

export type JobBackoffStrategy = "fixed" | "exponential" | "linear";

export type JobJitterStrategy = boolean | "none" | "full" | "equal";

export interface RetryPolicyInput {
  readonly attempts?: number | undefined;
  readonly backoff?: JobBackoffStrategy | undefined;
  readonly factor?: number | undefined;
  readonly initialDelay?: number | undefined;
  readonly initialDelayMs?: number | undefined;
  readonly isRetryable?: ((error: unknown) => boolean) | undefined;
  readonly jitter?: JobJitterStrategy | undefined;
  readonly maxDelay?: number | undefined;
  readonly maxDelayMs?: number | undefined;
}

export interface ResolvedRetryPolicy {
  readonly attempts: number;
  readonly backoff: JobBackoffStrategy;
  readonly factor: number;
  readonly initialDelayMs: number;
  readonly isRetryable?: ((error: unknown) => boolean) | undefined;
  readonly jitter: "none" | "full" | "equal";
  readonly maxDelayMs: number;
}

export interface JobProgress {
  readonly current?: number | undefined;
  readonly message?: string | undefined;
  readonly metadata?: Readonly<Record<string, unknown>> | undefined;
  readonly percentage?: number | undefined;
  readonly stage?: string | undefined;
  readonly total?: number | undefined;
  readonly updatedAtMs: number;
}

export type JobProgressInput =
  | number
  | {
      readonly current?: number | undefined;
      readonly message?: string | undefined;
      readonly metadata?: Readonly<Record<string, unknown>> | undefined;
      readonly percentage?: number | undefined;
      readonly stage?: string | undefined;
      readonly total?: number | undefined;
    };

export interface JobAttemptRecord {
  readonly attempt: number;
  readonly durationMs: number;
  readonly endedAtMs: number;
  readonly errorCode?: string | undefined;
  readonly errorMessage: string;
  readonly retryable: boolean;
  readonly startedAtMs: number;
}

export interface JobErrorSnapshot {
  readonly code?: string | undefined;
  readonly message: string;
  readonly name: string;
  readonly occurredAtMs: number;
  readonly retryable: boolean;
  readonly stack?: string | undefined;
}

export type JobMetadata = Readonly<Record<string, unknown>>;

export interface JobRecord<TPayload = unknown, TResult = unknown> {
  readonly attemptHistory: readonly JobAttemptRecord[];
  readonly attempts: number;
  readonly cancellationRequested?: boolean | undefined;
  readonly cancelledAtMs?: number | undefined;
  readonly completedAtMs?: number | undefined;
  readonly correlationId?: string | undefined;
  readonly createdAtMs: number;
  readonly error?: JobErrorSnapshot | undefined;
  readonly failedAtMs?: number | undefined;
  readonly id: string;
  readonly idempotencyKey?: string | undefined;
  readonly leaseExpiresAtMs?: number | undefined;
  readonly leaseOwner?: string | undefined;
  readonly maxAttempts: number;
  readonly metadata: JobMetadata;
  readonly name: string;
  readonly ownerId?: string | undefined;
  readonly payload: TPayload;
  readonly priority: number;
  readonly progress?: JobProgress | undefined;
  readonly queue: string;
  readonly result?: TResult | undefined;
  readonly retry?: Omit<ResolvedRetryPolicy, "isRetryable"> | undefined;
  readonly scheduledForMs: number;
  readonly startedAtMs?: number | undefined;
  readonly status: JobStatus;
  readonly timeoutMs?: number | undefined;
  readonly traceparent?: string | undefined;
  readonly updatedAtMs: number;
}

export interface JobExecutionContext<TPayload = unknown> {
  readonly attempt: number;
  readonly correlationId?: string | undefined;
  readonly jobId: string;
  readonly jobName: string;
  readonly logger?: CoreLogger | undefined;
  readonly maxAttempts: number;
  readonly metadata: JobMetadata;
  readonly ownerId?: string | undefined;
  readonly payload: TPayload;
  readonly progress?: JobProgress | undefined;
  readonly queueName: string;
  readonly signal: AbortSignal;
  readonly traceparent?: string | undefined;

  isCancelled(): boolean;
  log(
    level: "debug" | "info" | "warn" | "error",
    message: string,
    meta?: Record<string, unknown>,
  ): void;
  updateProgress(progress: JobProgressInput): Promise<void>;
}

export interface StandardSchemaV1<TInput = unknown, TOutput = TInput> {
  readonly "~standard": {
    readonly validate: (
      value: unknown,
    ) =>
      | Promise<
          { readonly value: TOutput } | { readonly issues: readonly { readonly message: string }[] }
        >
      | { readonly value: TOutput }
      | { readonly issues: readonly { readonly message: string }[] };
    readonly vendor: string;
    readonly version: 1;
  };
}

export type JobPayloadValidator<TPayload = unknown> =
  StandardSchemaV1<unknown, TPayload> | ((input: unknown) => Promise<TPayload> | TPayload);

export interface JobDefinitionOptions<TPayload = unknown> {
  readonly name: string;
  readonly priority?: number | undefined;
  readonly progressThrottleMs?: number | undefined;
  readonly queue?: string | undefined;
  readonly redactFields?: readonly string[] | undefined;
  readonly retry?: RetryPolicyInput | undefined;
  readonly schema?: JobPayloadValidator<TPayload> | undefined;
  readonly tags?: readonly string[] | undefined;
  readonly timeoutMs?: number | undefined;
  readonly validate?: JobPayloadValidator<TPayload> | undefined;
}

export interface JobDefinition<
  TPayload = unknown,
  TResult = unknown,
> extends JobDefinitionOptions<TPayload> {
  readonly handler: (
    payload: TPayload,
    context: JobExecutionContext<TPayload>,
  ) => Promise<TResult> | TResult;
}

export interface JobHandlerInstance<TPayload = unknown, TResult = unknown> {
  handle(payload: TPayload, context: JobExecutionContext<TPayload>): Promise<TResult> | TResult;
}

export interface JobHandlerClass<TPayload = unknown, TResult = unknown> extends ClassConstructor<
  JobHandlerInstance<TPayload, TResult>
> {
  readonly inject?: readonly ProviderToken[] | undefined;
  readonly jobName?: string | undefined;
  readonly options?: Omit<JobDefinitionOptions<TPayload>, "name"> | undefined;
}

export interface JobProcessor<TPayload = unknown, TResult = unknown> {
  readonly definition: JobDefinitionOptions<TPayload>;
  execute(payload: TPayload, context: JobExecutionContext<TPayload>): Promise<TResult>;
}

export interface EnqueueOptions {
  readonly correlationId?: string | undefined;
  readonly delayMs?: number | undefined;
  readonly idempotencyKey?: string | undefined;
  readonly jobId?: string | undefined;
  readonly maxAttempts?: number | undefined;
  readonly metadata?: Record<string, unknown> | undefined;
  readonly ownerId?: string | undefined;
  readonly priority?: number | undefined;
  readonly queue?: string | undefined;
  readonly retry?: RetryPolicyInput | undefined;
  readonly runAt?: Date | number | undefined;
  readonly timeoutMs?: number | undefined;
  readonly traceparent?: string | undefined;
}

export interface EnqueueJobInput<TPayload = unknown> {
  readonly correlationId?: string | undefined;
  readonly createdAtMs: number;
  readonly id: string;
  readonly idempotencyKey?: string | undefined;
  readonly maxAttempts: number;
  readonly metadata: JobMetadata;
  readonly name: string;
  readonly ownerId?: string | undefined;
  readonly payload: TPayload;
  readonly priority: number;
  readonly queue: string;
  readonly retry?: Omit<ResolvedRetryPolicy, "isRetryable"> | undefined;
  readonly scheduledForMs: number;
  readonly timeoutMs?: number | undefined;
  readonly traceparent?: string | undefined;
}

export interface QueueStats {
  readonly active: number;
  readonly cancelled: number;
  readonly completed: number;
  readonly deadLetter: number;
  readonly delayed: number;
  readonly failed: number;
  readonly queue: string;
  readonly total: number;
  readonly waiting: number;
}

export interface ListJobsOptions {
  readonly limit?: number | undefined;
  readonly offset?: number | undefined;
  readonly queue?: string | undefined;
  readonly status?: JobStatus | readonly JobStatus[] | undefined;
}

export interface JobHealthStatus {
  readonly details?: Readonly<Record<string, unknown>> | undefined;
  readonly error?: string | undefined;
  readonly latencyMs: number;
  readonly message?: string | undefined;
  readonly name: string;
  readonly status: "healthy" | "degraded" | "unavailable" | "unhealthy";
  readonly timestamp: number;
}

export interface QueueStore {
  readonly isDistributed: boolean;
  readonly name: string;

  acknowledge(
    queue: string,
    jobId: string,
    workerId: string,
    result?: unknown,
    nowMs?: number,
  ): Promise<JobRecord | undefined>;
  cancel(
    queue: string,
    jobId: string,
    reason?: string,
    nowMs?: number,
  ): Promise<JobRecord | undefined>;
  cleanupExpired?(queue: string, nowMs?: number): Promise<number>;
  dispose?(): Promise<void>;
  enqueue<TPayload = unknown>(input: EnqueueJobInput<TPayload>): Promise<JobRecord<TPayload>>;
  getJob<TPayload = unknown, TResult = unknown>(
    queue: string,
    jobId: string,
  ): Promise<JobRecord<TPayload, TResult> | undefined>;
  getStats(queue: string, nowMs?: number): Promise<QueueStats>;
  listDeadLetter(
    queue: string,
    options?: { readonly limit?: number; readonly offset?: number },
  ): Promise<readonly JobRecord[]>;
  listJobs(options?: ListJobsOptions): Promise<readonly JobRecord[]>;
  moveToDeadLetter(
    queue: string,
    jobId: string,
    workerId: string,
    error: JobErrorSnapshot,
    attemptRecord: JobAttemptRecord,
    nowMs?: number,
  ): Promise<JobRecord | undefined>;
  ping(signal?: AbortSignal): Promise<JobHealthStatus>;
  purgeDeadLetter(queue: string, jobId?: string): Promise<number>;
  recoverAbandonedJobs(
    queue: string,
    nowMs?: number,
    limit?: number,
  ): Promise<readonly JobRecord[]>;
  release(
    queue: string,
    jobId: string,
    workerId: string,
    delayMs?: number,
    nowMs?: number,
  ): Promise<JobRecord | undefined>;
  renewLease(
    queue: string,
    jobId: string,
    workerId: string,
    leaseDurationMs: number,
    nowMs?: number,
  ): Promise<boolean>;
  reserve(
    queue: string,
    workerId: string,
    leaseDurationMs: number,
    nowMs?: number,
  ): Promise<JobRecord | undefined>;
  retryDeadLetter(queue: string, jobId: string, nowMs?: number): Promise<JobRecord | undefined>;
  scheduleRetry(
    queue: string,
    jobId: string,
    workerId: string,
    nextRunAtMs: number,
    error: JobErrorSnapshot,
    attemptRecord: JobAttemptRecord,
    nowMs?: number,
  ): Promise<JobRecord | undefined>;
  updateProgress(
    queue: string,
    jobId: string,
    workerId: string,
    progress: JobProgress,
  ): Promise<boolean>;
}

export type JobStore = QueueStore;

export type MissedExecutionPolicy = "skip" | "run-once" | "catch-up";
export type OverlapPolicy = "skip" | "allow";

export interface ScheduleDefinition {
  readonly cron?: string | undefined;
  readonly delayMs?: number | undefined;
  readonly enabled?: boolean | undefined;
  readonly intervalMs?: number | undefined;
  readonly job: string;
  readonly maxCatchUpRuns?: number | undefined;
  readonly metadata?: Record<string, unknown> | undefined;
  readonly missedPolicy?: MissedExecutionPolicy | undefined;
  readonly name: string;
  readonly overlapPolicy?: OverlapPolicy | undefined;
  readonly payload?: unknown;
  readonly priority?: number | undefined;
  readonly queue?: string | undefined;
  readonly runAt?: Date | number | undefined;
  readonly timezone?: string | undefined;
}

export interface StoredSchedule extends ScheduleDefinition {
  readonly createdAtMs: number;
  readonly lastRunAtMs?: number | undefined;
  readonly lastRunSlot?: string | undefined;
  readonly nextRunAtMs?: number | undefined;
  readonly updatedAtMs: number;
}

export interface JobSchedulerStore {
  readonly isDistributed: boolean;
  readonly name: string;

  dispose?(): Promise<void>;
  getSchedule(name: string): Promise<StoredSchedule | undefined>;
  listSchedules(): Promise<readonly StoredSchedule[]>;
  ping(signal?: AbortSignal): Promise<JobHealthStatus>;
  recordExecution(
    name: string,
    runSlot: string,
    executedAtMs: number,
    nextRunAtMs?: number,
  ): Promise<void>;
  registerSchedule(schedule: StoredSchedule): Promise<StoredSchedule>;
  removeSchedule(name: string): Promise<boolean>;
  tryAcquireRunSlot(
    scheduleName: string,
    slotKey: string,
    schedulerId: string,
    ttlMs: number,
  ): Promise<boolean>;
}

export type JobEventType =
  | "job.enqueued"
  | "job.started"
  | "job.progress"
  | "job.completed"
  | "job.retrying"
  | "job.failed"
  | "job.dead_letter"
  | "job.cancelled";

export interface JobEvent {
  readonly attempt: number;
  readonly correlationId?: string | undefined;
  readonly error?: JobErrorSnapshot | undefined;
  readonly jobId: string;
  readonly jobName: string;
  readonly maxAttempts: number;
  readonly ownerId?: string | undefined;
  readonly progress?: JobProgress | undefined;
  readonly queue: string;
  readonly result?: unknown;
  readonly status: JobStatus;
  readonly timestampMs: number;
  readonly traceparent?: string | undefined;
  readonly type: JobEventType;
}

export interface JobEventPublisher {
  publish(event: JobEvent): Promise<void> | void;
}

export interface JobTelemetryHooks {
  onCancelled?(queue: string, jobName: string): void;
  onCompleted?(queue: string, jobName: string, durationMs: number): void;
  onDeadLetter?(queue: string, jobName: string): void;
  onEnqueued?(queue: string, jobName: string): void;
  onFailed?(queue: string, jobName: string, durationMs: number): void;
  onQueueDepth?(queue: string, depth: number): void;
  onRetried?(queue: string, jobName: string): void;
  onSchedulerExecution?(scheduleName: string, outcome: "enqueued" | "skipped" | "error"): void;
  onWorkerActiveChange?(queue: string, workerId: string, delta: number): void;
  withJobSpan?<T>(
    operation: "enqueue" | "process" | "schedule",
    attributes: {
      readonly jobId?: string | undefined;
      readonly jobName: string;
      readonly queue: string;
      readonly traceparent?: string | undefined;
    },
    fn: () => Promise<T>,
  ): Promise<T>;
}

export type WorkerStatusState = "idle" | "running" | "stopping" | "stopped" | "failed";

export interface WorkerHealthStatus {
  readonly activeJobs: number;
  readonly concurrency: number;
  readonly lastError?: string | undefined;
  readonly processedCount: number;
  readonly failedCount: number;
  readonly queue: string;
  readonly state: WorkerStatusState;
  readonly workerId: string;
}

export type SchedulerStatusState = "idle" | "running" | "stopping" | "stopped" | "failed";

export interface SchedulerHealthStatus {
  readonly lastError?: string | undefined;
  readonly scheduleCount: number;
  readonly schedulerId: string;
  readonly state: SchedulerStatusState;
  readonly totalExecuted: number;
  readonly totalSkipped: number;
}
