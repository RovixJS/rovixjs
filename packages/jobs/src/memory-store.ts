import { performance } from "node:perf_hooks";

import { sanitizeJobValue, validateIdentifier } from "./redact.js";

import type {
  EnqueueJobInput,
  JobAttemptRecord,
  JobErrorSnapshot,
  JobHealthStatus,
  JobProgress,
  JobRecord,
  JobSchedulerStore,
  JobStatus,
  ListJobsOptions,
  QueueStats,
  QueueStore,
  StoredSchedule,
} from "./contracts.js";

export interface MemoryQueueStoreOptions {
  readonly clock?: (() => number) | undefined;
  readonly completedTtlMs?: number | undefined;
  readonly deadLetterTtlMs?: number | undefined;
  readonly maxCompletedHistory?: number | undefined;
  readonly maxDeadLetterHistory?: number | undefined;
  readonly maxQueueSize?: number | undefined;
  readonly name?: string | undefined;
}

interface InternalMemoryJob {
  record: JobRecord;
  seq: number;
}

interface QueueBucket {
  readonly jobs: Map<string, InternalMemoryJob>;
  readonly idempotencyIndex: Map<string, string>;
  readonly order: string[];
  seqCounter: number;
}

/**
 * Non-durable in-memory {@link QueueStore} intended strictly for development,
 * unit tests, and local integration tests.
 *
 * WARNING: State exists solely in process memory and is lost on process restart.
 * Never use as a durable queue in production deployments.
 */
export class MemoryQueueStore implements QueueStore {
  readonly isDistributed = false;
  readonly name: string;

  readonly #buckets = new Map<string, QueueBucket>();
  readonly #clock: () => number;
  readonly #completedTtlMs: number;
  readonly #deadLetterTtlMs: number;
  readonly #maxCompletedHistory: number;
  readonly #maxDeadLetterHistory: number;
  readonly #maxQueueSize: number;

  constructor(options: MemoryQueueStoreOptions = {}) {
    this.name = options.name ?? "memory-queue";
    this.#clock = options.clock ?? Date.now;
    this.#completedTtlMs = options.completedTtlMs ?? 3_600_000;
    this.#deadLetterTtlMs = options.deadLetterTtlMs ?? 7 * 24 * 3_600_000;
    this.#maxCompletedHistory = options.maxCompletedHistory ?? 1_000;
    this.#maxDeadLetterHistory = options.maxDeadLetterHistory ?? 1_000;
    this.#maxQueueSize = options.maxQueueSize ?? 50_000;
  }

  #getBucket(queue: string): QueueBucket {
    const safeQueue = validateIdentifier("Queue name", queue);
    let bucket = this.#buckets.get(safeQueue);
    if (bucket === undefined) {
      bucket = {
        idempotencyIndex: new Map<string, string>(),
        jobs: new Map<string, InternalMemoryJob>(),
        order: [],
        seqCounter: 0,
      };
      this.#buckets.set(safeQueue, bucket);
    }
    return bucket;
  }

  #promoteDueDelayed(bucket: QueueBucket, nowMs: number): void {
    for (const entry of bucket.jobs.values()) {
      if (entry.record.status === "delayed" && entry.record.scheduledForMs <= nowMs) {
        entry.record = Object.freeze({
          ...entry.record,
          status: "waiting",
          updatedAtMs: nowMs,
        });
      }
    }
  }

  #pruneBoundedHistory(bucket: QueueBucket, nowMs: number): void {
    const completedIds: { id: string; time: number }[] = [];
    const deadIds: { id: string; time: number }[] = [];

    for (const [id, entry] of bucket.jobs.entries()) {
      const rec = entry.record;
      if (rec.status === "completed" || rec.status === "cancelled" || rec.status === "failed") {
        const finishedAt =
          rec.completedAtMs ?? rec.cancelledAtMs ?? rec.failedAtMs ?? rec.updatedAtMs;
        if (this.#completedTtlMs > 0 && nowMs - finishedAt >= this.#completedTtlMs) {
          this.#deleteJobEntry(bucket, id, rec);
        } else {
          completedIds.push({ id, time: finishedAt });
        }
      } else if (rec.status === "dead_letter") {
        const failedAt = rec.failedAtMs ?? rec.updatedAtMs;
        if (this.#deadLetterTtlMs > 0 && nowMs - failedAt >= this.#deadLetterTtlMs) {
          this.#deleteJobEntry(bucket, id, rec);
        } else {
          deadIds.push({ id, time: failedAt });
        }
      }
    }

    if (completedIds.length > this.#maxCompletedHistory) {
      completedIds.sort((a, b) => a.time - b.time);
      const excess = completedIds.length - this.#maxCompletedHistory;
      for (let i = 0; i < excess; i += 1) {
        const target = completedIds[i];
        if (target !== undefined) {
          const entry = bucket.jobs.get(target.id);
          if (entry !== undefined) {
            this.#deleteJobEntry(bucket, target.id, entry.record);
          }
        }
      }
    }

    if (deadIds.length > this.#maxDeadLetterHistory) {
      deadIds.sort((a, b) => a.time - b.time);
      const excess = deadIds.length - this.#maxDeadLetterHistory;
      for (let i = 0; i < excess; i += 1) {
        const target = deadIds[i];
        if (target !== undefined) {
          const entry = bucket.jobs.get(target.id);
          if (entry !== undefined) {
            this.#deleteJobEntry(bucket, target.id, entry.record);
          }
        }
      }
    }
  }

  #deleteJobEntry(bucket: QueueBucket, id: string, rec: JobRecord): void {
    bucket.jobs.delete(id);
    if (
      rec.idempotencyKey !== undefined &&
      bucket.idempotencyIndex.get(rec.idempotencyKey) === id
    ) {
      bucket.idempotencyIndex.delete(rec.idempotencyKey);
    }
  }

  enqueue<TPayload = unknown>(input: EnqueueJobInput<TPayload>): Promise<JobRecord<TPayload>> {
    const bucket = this.#getBucket(input.queue);
    const nowMs = input.createdAtMs;

    this.#pruneBoundedHistory(bucket, nowMs);

    if (input.idempotencyKey !== undefined) {
      const existingId = bucket.idempotencyIndex.get(input.idempotencyKey);
      if (existingId !== undefined) {
        const existing = bucket.jobs.get(existingId);
        if (existing !== undefined && existing.record.status !== "cancelled") {
          return Promise.resolve(existing.record as JobRecord<TPayload>);
        }
      }
    }

    if (bucket.jobs.size >= this.#maxQueueSize) {
      return Promise.reject(
        new Error(
          `MemoryQueueStore "${input.queue}" reached maxQueueSize (${String(this.#maxQueueSize)}).`,
        ),
      );
    }

    const status: JobStatus = input.scheduledForMs > nowMs ? "delayed" : "waiting";
    const record: JobRecord<TPayload> = Object.freeze({
      attemptHistory: Object.freeze([]),
      attempts: 0,
      ...(input.correlationId !== undefined ? { correlationId: input.correlationId } : {}),
      createdAtMs: nowMs,
      id: input.id,
      ...(input.idempotencyKey !== undefined ? { idempotencyKey: input.idempotencyKey } : {}),
      maxAttempts: input.maxAttempts,
      metadata: Object.freeze(sanitizeJobValue({ ...input.metadata })),
      name: input.name,
      ...(input.ownerId !== undefined ? { ownerId: input.ownerId } : {}),
      payload: sanitizeJobValue(input.payload),
      priority: input.priority,
      queue: input.queue,
      ...(input.retry !== undefined ? { retry: input.retry } : {}),
      scheduledForMs: input.scheduledForMs,
      status,
      ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}),
      ...(input.traceparent !== undefined ? { traceparent: input.traceparent } : {}),
      updatedAtMs: nowMs,
    });

    bucket.seqCounter += 1;
    bucket.jobs.set(input.id, { record, seq: bucket.seqCounter });
    bucket.order.push(input.id);

    if (input.idempotencyKey !== undefined) {
      bucket.idempotencyIndex.set(input.idempotencyKey, input.id);
    }

    return Promise.resolve(record);
  }

  reserve(
    queue: string,
    workerId: string,
    leaseDurationMs: number,
    nowMs: number = this.#clock(),
  ): Promise<JobRecord | undefined> {
    const bucket = this.#getBucket(queue);
    this.#promoteDueDelayed(bucket, nowMs);

    let best: InternalMemoryJob | undefined;
    for (const entry of bucket.jobs.values()) {
      if (entry.record.status !== "waiting") {
        continue;
      }
      if (best === undefined) {
        best = entry;
        continue;
      }
      if (entry.record.priority > best.record.priority) {
        best = entry;
      } else if (entry.record.priority === best.record.priority) {
        if (entry.record.scheduledForMs < best.record.scheduledForMs) {
          best = entry;
        } else if (
          entry.record.scheduledForMs === best.record.scheduledForMs &&
          entry.seq < best.seq
        ) {
          best = entry;
        }
      }
    }

    if (best === undefined) {
      return Promise.resolve(undefined);
    }

    const updated: JobRecord = Object.freeze({
      ...best.record,
      attempts: best.record.attempts + 1,
      leaseExpiresAtMs: nowMs + Math.max(100, leaseDurationMs),
      leaseOwner: workerId,
      startedAtMs: nowMs,
      status: "active",
      updatedAtMs: nowMs,
    });
    best.record = updated;
    return Promise.resolve(updated);
  }

  acknowledge(
    queue: string,
    jobId: string,
    workerId: string,
    result?: unknown,
    nowMs: number = this.#clock(),
  ): Promise<JobRecord | undefined> {
    const bucket = this.#getBucket(queue);
    const entry = bucket.jobs.get(jobId);
    if (entry === undefined) {
      return Promise.resolve(undefined);
    }
    if (entry.record.status !== "active" || entry.record.leaseOwner !== workerId) {
      return Promise.resolve(undefined);
    }

    const updated: JobRecord = Object.freeze({
      ...entry.record,
      completedAtMs: nowMs,
      leaseExpiresAtMs: undefined,
      leaseOwner: undefined,
      ...(result !== undefined ? { result: sanitizeJobValue(result) } : {}),
      status: "completed",
      updatedAtMs: nowMs,
    });
    entry.record = updated;
    this.#pruneBoundedHistory(bucket, nowMs);
    return Promise.resolve(updated);
  }

  scheduleRetry(
    queue: string,
    jobId: string,
    workerId: string,
    nextRunAtMs: number,
    error: JobErrorSnapshot,
    attemptRecord: JobAttemptRecord,
    nowMs: number = this.#clock(),
  ): Promise<JobRecord | undefined> {
    const bucket = this.#getBucket(queue);
    const entry = bucket.jobs.get(jobId);
    if (entry === undefined) {
      return Promise.resolve(undefined);
    }
    if (entry.record.status !== "active" || entry.record.leaseOwner !== workerId) {
      return Promise.resolve(undefined);
    }

    const status: JobStatus = nextRunAtMs > nowMs ? "delayed" : "waiting";
    bucket.seqCounter += 1;
    entry.seq = bucket.seqCounter;

    const history = [...entry.record.attemptHistory.slice(-19), attemptRecord];
    const updated: JobRecord = Object.freeze({
      ...entry.record,
      attemptHistory: Object.freeze(history),
      error,
      failedAtMs: nowMs,
      leaseExpiresAtMs: undefined,
      leaseOwner: undefined,
      scheduledForMs: nextRunAtMs,
      status,
      updatedAtMs: nowMs,
    });
    entry.record = updated;
    return Promise.resolve(updated);
  }

  release(
    queue: string,
    jobId: string,
    workerId: string,
    delayMs = 0,
    nowMs: number = this.#clock(),
  ): Promise<JobRecord | undefined> {
    const bucket = this.#getBucket(queue);
    const entry = bucket.jobs.get(jobId);
    if (entry === undefined) {
      return Promise.resolve(undefined);
    }
    if (entry.record.status !== "active" || entry.record.leaseOwner !== workerId) {
      return Promise.resolve(undefined);
    }

    const nextRunAtMs = nowMs + Math.max(0, delayMs);
    const status: JobStatus = nextRunAtMs > nowMs ? "delayed" : "waiting";
    bucket.seqCounter += 1;
    entry.seq = bucket.seqCounter;

    const updated: JobRecord = Object.freeze({
      ...entry.record,
      attempts: Math.max(0, entry.record.attempts - 1),
      leaseExpiresAtMs: undefined,
      leaseOwner: undefined,
      scheduledForMs: nextRunAtMs,
      status,
      updatedAtMs: nowMs,
    });
    entry.record = updated;
    return Promise.resolve(updated);
  }

  moveToDeadLetter(
    queue: string,
    jobId: string,
    workerId: string,
    error: JobErrorSnapshot,
    attemptRecord: JobAttemptRecord,
    nowMs: number = this.#clock(),
  ): Promise<JobRecord | undefined> {
    const bucket = this.#getBucket(queue);
    const entry = bucket.jobs.get(jobId);
    if (entry === undefined) {
      return Promise.resolve(undefined);
    }
    if (entry.record.status !== "active" || entry.record.leaseOwner !== workerId) {
      return Promise.resolve(undefined);
    }

    const history = [...entry.record.attemptHistory.slice(-19), attemptRecord];
    const updated: JobRecord = Object.freeze({
      ...entry.record,
      attemptHistory: Object.freeze(history),
      error,
      failedAtMs: nowMs,
      leaseExpiresAtMs: undefined,
      leaseOwner: undefined,
      status: "dead_letter",
      updatedAtMs: nowMs,
    });
    entry.record = updated;
    this.#pruneBoundedHistory(bucket, nowMs);
    return Promise.resolve(updated);
  }

  cancel(
    queue: string,
    jobId: string,
    reason?: string,
    nowMs: number = this.#clock(),
  ): Promise<JobRecord | undefined> {
    const bucket = this.#getBucket(queue);
    const entry = bucket.jobs.get(jobId);
    if (entry === undefined) {
      return Promise.resolve(undefined);
    }
    const rec = entry.record;
    if (rec.status === "completed" || rec.status === "dead_letter" || rec.status === "cancelled") {
      return Promise.resolve(rec);
    }
    if (rec.status === "active") {
      const updated: JobRecord = Object.freeze({
        ...rec,
        cancellationRequested: true,
        ...(reason !== undefined
          ? {
              metadata: Object.freeze({
                ...rec.metadata,
                cancellationReason: reason,
              }),
            }
          : {}),
        updatedAtMs: nowMs,
      });
      entry.record = updated;
      return Promise.resolve(updated);
    }

    const updated: JobRecord = Object.freeze({
      ...rec,
      cancellationRequested: true,
      cancelledAtMs: nowMs,
      ...(reason !== undefined
        ? {
            metadata: Object.freeze({
              ...rec.metadata,
              cancellationReason: reason,
            }),
          }
        : {}),
      status: "cancelled",
      updatedAtMs: nowMs,
    });
    entry.record = updated;
    return Promise.resolve(updated);
  }

  updateProgress(
    queue: string,
    jobId: string,
    workerId: string,
    progress: JobProgress,
  ): Promise<boolean> {
    const bucket = this.#getBucket(queue);
    const entry = bucket.jobs.get(jobId);
    if (entry === undefined) {
      return Promise.resolve(false);
    }
    if (entry.record.status !== "active" || entry.record.leaseOwner !== workerId) {
      return Promise.resolve(false);
    }
    entry.record = Object.freeze({
      ...entry.record,
      progress,
      updatedAtMs: progress.updatedAtMs,
    });
    return Promise.resolve(true);
  }

  renewLease(
    queue: string,
    jobId: string,
    workerId: string,
    leaseDurationMs: number,
    nowMs: number = this.#clock(),
  ): Promise<boolean> {
    const bucket = this.#getBucket(queue);
    const entry = bucket.jobs.get(jobId);
    if (entry === undefined) {
      return Promise.resolve(false);
    }
    if (entry.record.status !== "active" || entry.record.leaseOwner !== workerId) {
      return Promise.resolve(false);
    }
    if (entry.record.cancellationRequested === true) {
      return Promise.resolve(false);
    }
    entry.record = Object.freeze({
      ...entry.record,
      leaseExpiresAtMs: nowMs + Math.max(100, leaseDurationMs),
      updatedAtMs: nowMs,
    });
    return Promise.resolve(true);
  }

  recoverAbandonedJobs(
    queue: string,
    nowMs: number = this.#clock(),
    limit = 100,
  ): Promise<readonly JobRecord[]> {
    const bucket = this.#getBucket(queue);
    const recovered: JobRecord[] = [];

    for (const entry of bucket.jobs.values()) {
      if (recovered.length >= limit) {
        break;
      }
      const rec = entry.record;
      if (
        rec.status === "active" &&
        rec.leaseExpiresAtMs !== undefined &&
        nowMs >= rec.leaseExpiresAtMs
      ) {
        if (rec.attempts < rec.maxAttempts) {
          bucket.seqCounter += 1;
          entry.seq = bucket.seqCounter;
          const updated: JobRecord = Object.freeze({
            ...rec,
            leaseExpiresAtMs: undefined,
            leaseOwner: undefined,
            scheduledForMs: nowMs,
            status: "waiting",
            updatedAtMs: nowMs,
          });
          entry.record = updated;
          recovered.push(updated);
        } else {
          const errSnapshot: JobErrorSnapshot = Object.freeze({
            code: "ROVIX_JOB_LEASE_EXPIRED",
            message: "Worker lease expired after maximum attempts.",
            name: "JobLeaseExpiredError",
            occurredAtMs: nowMs,
            retryable: false,
          });
          const updated: JobRecord = Object.freeze({
            ...rec,
            error: errSnapshot,
            failedAtMs: nowMs,
            leaseExpiresAtMs: undefined,
            leaseOwner: undefined,
            status: "dead_letter",
            updatedAtMs: nowMs,
          });
          entry.record = updated;
          recovered.push(updated);
        }
      }
    }

    return Promise.resolve(Object.freeze(recovered));
  }

  getJob<TPayload = unknown, TResult = unknown>(
    queue: string,
    jobId: string,
  ): Promise<JobRecord<TPayload, TResult> | undefined> {
    const bucket = this.#getBucket(queue);
    return Promise.resolve(
      bucket.jobs.get(jobId)?.record as JobRecord<TPayload, TResult> | undefined,
    );
  }

  listJobs(options: ListJobsOptions = {}): Promise<readonly JobRecord[]> {
    const queues =
      options.queue !== undefined
        ? [this.#getBucket(options.queue)]
        : Array.from(this.#buckets.values());
    const statusFilter =
      options.status === undefined
        ? undefined
        : Array.isArray(options.status)
          ? new Set(options.status)
          : new Set([options.status]);

    const items: JobRecord[] = [];
    for (const bucket of queues) {
      for (const entry of bucket.jobs.values()) {
        if (statusFilter === undefined || statusFilter.has(entry.record.status)) {
          items.push(entry.record);
        }
      }
    }

    items.sort((a, b) => b.createdAtMs - a.createdAtMs);
    const offset = Math.max(0, options.offset ?? 0);
    const limit = Math.max(1, options.limit ?? 100);
    return Promise.resolve(Object.freeze(items.slice(offset, offset + limit)));
  }

  getStats(queue: string, nowMs: number = this.#clock()): Promise<QueueStats> {
    const bucket = this.#getBucket(queue);
    this.#promoteDueDelayed(bucket, nowMs);

    let waiting = 0;
    let delayed = 0;
    let active = 0;
    let completed = 0;
    let failed = 0;
    let cancelled = 0;
    let deadLetter = 0;

    for (const entry of bucket.jobs.values()) {
      switch (entry.record.status) {
        case "waiting":
          waiting += 1;
          break;
        case "delayed":
          delayed += 1;
          break;
        case "active":
          active += 1;
          break;
        case "completed":
          completed += 1;
          break;
        case "failed":
          failed += 1;
          break;
        case "cancelled":
          cancelled += 1;
          break;
        case "dead_letter":
          deadLetter += 1;
          break;
      }
    }

    return Promise.resolve(
      Object.freeze({
        active,
        cancelled,
        completed,
        deadLetter,
        delayed,
        failed,
        queue,
        total: bucket.jobs.size,
        waiting,
      }),
    );
  }

  listDeadLetter(
    queue: string,
    options: { readonly limit?: number; readonly offset?: number } = {},
  ): Promise<readonly JobRecord[]> {
    return this.listJobs({
      limit: options.limit,
      offset: options.offset,
      queue,
      status: "dead_letter",
    });
  }

  retryDeadLetter(
    queue: string,
    jobId: string,
    nowMs: number = this.#clock(),
  ): Promise<JobRecord | undefined> {
    const bucket = this.#getBucket(queue);
    const entry = bucket.jobs.get(jobId);
    if (entry === undefined || entry.record.status !== "dead_letter") {
      return Promise.resolve(undefined);
    }

    bucket.seqCounter += 1;
    entry.seq = bucket.seqCounter;

    const updated: JobRecord = Object.freeze({
      ...entry.record,
      attempts: 0,
      error: undefined,
      failedAtMs: undefined,
      leaseExpiresAtMs: undefined,
      leaseOwner: undefined,
      scheduledForMs: nowMs,
      status: "waiting",
      updatedAtMs: nowMs,
    });
    entry.record = updated;
    return Promise.resolve(updated);
  }

  purgeDeadLetter(queue: string, jobId?: string): Promise<number> {
    const bucket = this.#getBucket(queue);
    if (jobId !== undefined) {
      const entry = bucket.jobs.get(jobId);
      if (entry !== undefined && entry.record.status === "dead_letter") {
        this.#deleteJobEntry(bucket, jobId, entry.record);
        return Promise.resolve(1);
      }
      return Promise.resolve(0);
    }

    let removed = 0;
    for (const [id, entry] of [...bucket.jobs.entries()]) {
      if (entry.record.status === "dead_letter") {
        this.#deleteJobEntry(bucket, id, entry.record);
        removed += 1;
      }
    }
    return Promise.resolve(removed);
  }

  cleanupExpired(queue: string, nowMs: number = this.#clock()): Promise<number> {
    const bucket = this.#getBucket(queue);
    const before = bucket.jobs.size;
    this.#pruneBoundedHistory(bucket, nowMs);
    return Promise.resolve(Math.max(0, before - bucket.jobs.size));
  }

  ping(): Promise<JobHealthStatus> {
    const start = performance.now();
    return Promise.resolve(
      Object.freeze({
        details: Object.freeze({
          distributed: false,
          queues: this.#buckets.size,
        }),
        latencyMs: Math.round((performance.now() - start) * 100) / 100,
        message: "In-memory queue store is ready (non-durable).",
        name: this.name,
        status: "healthy",
        timestamp: this.#clock(),
      }),
    );
  }

  dispose(): Promise<void> {
    this.#buckets.clear();
    return Promise.resolve();
  }
}

export interface MemorySchedulerStoreOptions {
  readonly clock?: (() => number) | undefined;
  readonly name?: string | undefined;
}

interface SlotLockEntry {
  readonly expiresAtMs: number;
  readonly owner: string;
}

/**
 * Non-durable in-memory {@link JobSchedulerStore} for tests and single-instance development.
 */
export class MemorySchedulerStore implements JobSchedulerStore {
  readonly isDistributed = false;
  readonly name: string;

  readonly #clock: () => number;
  readonly #schedules = new Map<string, StoredSchedule>();
  readonly #slotLocks = new Map<string, SlotLockEntry>();

  constructor(options: MemorySchedulerStoreOptions = {}) {
    this.name = options.name ?? "memory-scheduler";
    this.#clock = options.clock ?? Date.now;
  }

  registerSchedule(schedule: StoredSchedule): Promise<StoredSchedule> {
    const frozen = Object.freeze({ ...schedule });
    this.#schedules.set(schedule.name, frozen);
    return Promise.resolve(frozen);
  }

  removeSchedule(name: string): Promise<boolean> {
    return Promise.resolve(this.#schedules.delete(name));
  }

  getSchedule(name: string): Promise<StoredSchedule | undefined> {
    return Promise.resolve(this.#schedules.get(name));
  }

  listSchedules(): Promise<readonly StoredSchedule[]> {
    return Promise.resolve(Object.freeze(Array.from(this.#schedules.values())));
  }

  tryAcquireRunSlot(
    scheduleName: string,
    slotKey: string,
    schedulerId: string,
    ttlMs: number,
  ): Promise<boolean> {
    const now = this.#clock();
    const compositeKey = `${scheduleName}:${slotKey}`;
    const existing = this.#slotLocks.get(compositeKey);
    if (existing !== undefined && now < existing.expiresAtMs) {
      return Promise.resolve(false);
    }

    // Prune expired slot entries opportunistically
    if (this.#slotLocks.size > 2_000) {
      for (const [key, entry] of this.#slotLocks.entries()) {
        if (now >= entry.expiresAtMs) {
          this.#slotLocks.delete(key);
        }
      }
    }

    this.#slotLocks.set(compositeKey, {
      expiresAtMs: now + Math.max(100, ttlMs),
      owner: schedulerId,
    });
    return Promise.resolve(true);
  }

  recordExecution(
    name: string,
    runSlot: string,
    executedAtMs: number,
    nextRunAtMs?: number,
  ): Promise<void> {
    const existing = this.#schedules.get(name);
    if (existing === undefined) {
      return Promise.resolve();
    }
    this.#schedules.set(
      name,
      Object.freeze({
        ...existing,
        lastRunAtMs: executedAtMs,
        lastRunSlot: runSlot,
        ...(nextRunAtMs !== undefined ? { nextRunAtMs } : {}),
        updatedAtMs: executedAtMs,
      }),
    );
    return Promise.resolve();
  }

  ping(): Promise<JobHealthStatus> {
    return Promise.resolve(
      Object.freeze({
        details: Object.freeze({
          distributed: false,
          schedules: this.#schedules.size,
        }),
        latencyMs: 0,
        message: "In-memory scheduler store is ready (non-durable).",
        name: this.name,
        status: "healthy",
        timestamp: this.#clock(),
      }),
    );
  }

  dispose(): Promise<void> {
    this.#schedules.clear();
    this.#slotLocks.clear();
    return Promise.resolve();
  }
}
