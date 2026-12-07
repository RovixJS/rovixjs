import {
  safeRedisJsonParse,
  safeRedisJsonStringify,
  validateRedisKeySegment,
  type RedisManager,
} from "../client.js";
import { RedisConfigurationError } from "../errors.js";

import type {
  EnqueueJobInput,
  JobAttemptRecord,
  JobErrorSnapshot,
  JobHealthStatus,
  JobProgress,
  JobRecord,
  JobStatus,
  ListJobsOptions,
  QueueStats,
  QueueStore,
} from "@rovixjs/jobs";

export const REDIS_QUEUE_ENQUEUE_LUA = `
-- ROVIX_QUEUE_ENQUEUE
local seqKey = KEYS[1]
local readyKey = KEYS[2]
local delayedKey = KEYS[3]
local jobKey = KEYS[4]
local idemKey = KEYS[5]

local jobId = ARGV[1]
local jobJson = ARGV[2]
local priority = tonumber(ARGV[3]) or 0
local scheduledForMs = tonumber(ARGV[4])
local nowMs = tonumber(ARGV[5])
local idempotencyKey = ARGV[6]
local idemTtlMs = tonumber(ARGV[7])
local jobPrefix = ARGV[8]

if idempotencyKey ~= "" then
  local existingId = redis.call("GET", idemKey)
  if existingId ~= false then
    local existingRaw = redis.call("GET", jobPrefix .. existingId)
    if existingRaw ~= false then
      local existingRec = cjson.decode(existingRaw)
      if existingRec.status ~= "cancelled" then
        return {"deduplicated", existingRaw}
      end
    end
  end
end

local seq = redis.call("INCR", seqKey)
redis.call("SET", jobKey, jobJson)

if idempotencyKey ~= "" then
  redis.call("SET", idemKey, jobId, "PX", math.max(1000, idemTtlMs))
end

if scheduledForMs > nowMs then
  redis.call("ZADD", delayedKey, scheduledForMs, jobId)
else
  local clamped = math.max(-999, math.min(999, priority))
  local score = (999 - clamped) * 1000000000000 + (seq % 1000000000000)
  redis.call("ZADD", readyKey, score, jobId)
end

return {"enqueued", jobJson}
`.trim();

export const REDIS_QUEUE_RESERVE_LUA = `
-- ROVIX_QUEUE_RESERVE
local delayedKey = KEYS[1]
local readyKey = KEYS[2]
local activeKey = KEYS[3]
local seqKey = KEYS[4]

local workerId = ARGV[1]
local leaseDurationMs = math.max(100, tonumber(ARGV[2]))
local nowMs = tonumber(ARGV[3])
local jobPrefix = ARGV[4]
local promoteBatch = tonumber(ARGV[5]) or 50

local dueIds = redis.call("ZRANGEBYSCORE", delayedKey, "-inf", nowMs, "LIMIT", 0, promoteBatch)
for _, id in ipairs(dueIds) do
  redis.call("ZREM", delayedKey, id)
  local raw = redis.call("GET", jobPrefix .. id)
  if raw ~= false then
    local rec = cjson.decode(raw)
    if rec.status == "delayed" then
      rec.status = "waiting"
      rec.updatedAtMs = nowMs
      redis.call("SET", jobPrefix .. id, cjson.encode(rec))
      local seq = redis.call("INCR", seqKey)
      local clamped = math.max(-999, math.min(999, tonumber(rec.priority) or 0))
      local score = (999 - clamped) * 1000000000000 + (seq % 1000000000000)
      redis.call("ZADD", readyKey, score, id)
    end
  end
end

for _ = 1, 16 do
  local popped = redis.call("ZPOPMIN", readyKey, 1)
  if #popped == 0 then
    return false
  end
  local id = popped[1]
  local raw = redis.call("GET", jobPrefix .. id)
  if raw ~= false then
    local rec = cjson.decode(raw)
    if rec.status == "waiting" then
      rec.status = "active"
      rec.attempts = (tonumber(rec.attempts) or 0) + 1
      rec.startedAtMs = nowMs
      rec.updatedAtMs = nowMs
      rec.leaseOwner = workerId
      rec.leaseExpiresAtMs = nowMs + leaseDurationMs
      local nextJson = cjson.encode(rec)
      redis.call("SET", jobPrefix .. id, nextJson)
      redis.call("ZADD", activeKey, rec.leaseExpiresAtMs, id)
      return nextJson
    end
  end
end

return false
`.trim();

export const REDIS_QUEUE_ACK_LUA = `
-- ROVIX_QUEUE_ACK
local activeKey = KEYS[1]
local completedKey = KEYS[2]
local jobKey = KEYS[3]

local workerId = ARGV[1]
local nowMs = tonumber(ARGV[2])
local resultJson = ARGV[3]
local hasResult = ARGV[4]
local completedTtlMs = tonumber(ARGV[5])
local maxCompleted = tonumber(ARGV[6])
local jobPrefix = ARGV[7]

local raw = redis.call("GET", jobKey)
if raw == false then
  return false
end

local rec = cjson.decode(raw)
if rec.status ~= "active" or rec.leaseOwner ~= workerId then
  return false
end

redis.call("ZREM", activeKey, rec.id)
rec.status = "completed"
rec.completedAtMs = nowMs
rec.updatedAtMs = nowMs
rec.leaseOwner = nil
rec.leaseExpiresAtMs = nil
if hasResult == "1" then
  rec.result = cjson.decode(resultJson)
end

local nextJson = cjson.encode(rec)
if completedTtlMs > 0 then
  redis.call("SET", jobKey, nextJson, "PX", completedTtlMs)
else
  redis.call("SET", jobKey, nextJson)
end

redis.call("ZADD", completedKey, nowMs, rec.id)
if maxCompleted > 0 then
  local count = redis.call("ZCARD", completedKey)
  if count > maxCompleted then
    local excess = redis.call("ZPOPMIN", completedKey, count - maxCompleted)
    for i = 1, #excess, 2 do
      redis.call("DEL", jobPrefix .. excess[i])
    end
  end
end

return nextJson
`.trim();

export const REDIS_QUEUE_RETRY_LUA = `
-- ROVIX_QUEUE_RETRY
local activeKey = KEYS[1]
local delayedKey = KEYS[2]
local readyKey = KEYS[3]
local seqKey = KEYS[4]
local jobKey = KEYS[5]

local workerId = ARGV[1]
local nowMs = tonumber(ARGV[2])
local nextRunAtMs = tonumber(ARGV[3])
local errorJson = ARGV[4]
local attemptJson = ARGV[5]

local raw = redis.call("GET", jobKey)
if raw == false then
  return false
end

local rec = cjson.decode(raw)
if rec.status ~= "active" or rec.leaseOwner ~= workerId then
  return false
end

redis.call("ZREM", activeKey, rec.id)

local history = rec.attemptHistory
if type(history) ~= "table" then
  history = {}
end
local trimmed = {}
local startIdx = math.max(1, #history - 18)
for i = startIdx, #history do
  table.insert(trimmed, history[i])
end
table.insert(trimmed, cjson.decode(attemptJson))

rec.attemptHistory = trimmed
rec.error = cjson.decode(errorJson)
rec.failedAtMs = nowMs
rec.leaseOwner = nil
rec.leaseExpiresAtMs = nil
rec.scheduledForMs = nextRunAtMs
rec.updatedAtMs = nowMs

if nextRunAtMs > nowMs then
  rec.status = "delayed"
  local nextJson = cjson.encode(rec)
  redis.call("SET", jobKey, nextJson)
  redis.call("ZADD", delayedKey, nextRunAtMs, rec.id)
  return nextJson
else
  rec.status = "waiting"
  local nextJson = cjson.encode(rec)
  redis.call("SET", jobKey, nextJson)
  local seq = redis.call("INCR", seqKey)
  local clamped = math.max(-999, math.min(999, tonumber(rec.priority) or 0))
  local score = (999 - clamped) * 1000000000000 + (seq % 1000000000000)
  redis.call("ZADD", readyKey, score, rec.id)
  return nextJson
end
`.trim();

export const REDIS_QUEUE_DEAD_LETTER_LUA = `
-- ROVIX_QUEUE_DEAD_LETTER
local activeKey = KEYS[1]
local dlqKey = KEYS[2]
local jobKey = KEYS[3]

local workerId = ARGV[1]
local nowMs = tonumber(ARGV[2])
local errorJson = ARGV[3]
local attemptJson = ARGV[4]
local dlqTtlMs = tonumber(ARGV[5])
local maxDlq = tonumber(ARGV[6])
local jobPrefix = ARGV[7]

local raw = redis.call("GET", jobKey)
if raw == false then
  return false
end

local rec = cjson.decode(raw)
if rec.status ~= "active" or rec.leaseOwner ~= workerId then
  return false
end

redis.call("ZREM", activeKey, rec.id)

local history = rec.attemptHistory
if type(history) ~= "table" then
  history = {}
end
local trimmed = {}
local startIdx = math.max(1, #history - 18)
for i = startIdx, #history do
  table.insert(trimmed, history[i])
end
table.insert(trimmed, cjson.decode(attemptJson))

rec.attemptHistory = trimmed
rec.error = cjson.decode(errorJson)
rec.failedAtMs = nowMs
rec.leaseOwner = nil
rec.leaseExpiresAtMs = nil
rec.status = "dead_letter"
rec.updatedAtMs = nowMs

local nextJson = cjson.encode(rec)
if dlqTtlMs > 0 then
  redis.call("SET", jobKey, nextJson, "PX", dlqTtlMs)
else
  redis.call("SET", jobKey, nextJson)
end

redis.call("ZADD", dlqKey, nowMs, rec.id)
if maxDlq > 0 then
  local count = redis.call("ZCARD", dlqKey)
  if count > maxDlq then
    local excess = redis.call("ZPOPMIN", dlqKey, count - maxDlq)
    for i = 1, #excess, 2 do
      redis.call("DEL", jobPrefix .. excess[i])
    end
  end
end

return nextJson
`.trim();

export const REDIS_QUEUE_RELEASE_LUA = `
-- ROVIX_QUEUE_RELEASE
local activeKey = KEYS[1]
local delayedKey = KEYS[2]
local readyKey = KEYS[3]
local seqKey = KEYS[4]
local jobKey = KEYS[5]

local workerId = ARGV[1]
local nowMs = tonumber(ARGV[2])
local nextRunAtMs = tonumber(ARGV[3])

local raw = redis.call("GET", jobKey)
if raw == false then
  return false
end

local rec = cjson.decode(raw)
if rec.status ~= "active" or rec.leaseOwner ~= workerId then
  return false
end

redis.call("ZREM", activeKey, rec.id)
rec.attempts = math.max(0, (tonumber(rec.attempts) or 1) - 1)
rec.leaseOwner = nil
rec.leaseExpiresAtMs = nil
rec.scheduledForMs = nextRunAtMs
rec.updatedAtMs = nowMs

if nextRunAtMs > nowMs then
  rec.status = "delayed"
  local nextJson = cjson.encode(rec)
  redis.call("SET", jobKey, nextJson)
  redis.call("ZADD", delayedKey, nextRunAtMs, rec.id)
  return nextJson
else
  rec.status = "waiting"
  local nextJson = cjson.encode(rec)
  redis.call("SET", jobKey, nextJson)
  local seq = redis.call("INCR", seqKey)
  local clamped = math.max(-999, math.min(999, tonumber(rec.priority) or 0))
  local score = (999 - clamped) * 1000000000000 + (seq % 1000000000000)
  redis.call("ZADD", readyKey, score, rec.id)
  return nextJson
end
`.trim();

export const REDIS_QUEUE_RENEW_LEASE_LUA = `
-- ROVIX_QUEUE_RENEW_LEASE
local activeKey = KEYS[1]
local jobKey = KEYS[2]

local workerId = ARGV[1]
local nowMs = tonumber(ARGV[2])
local leaseDurationMs = math.max(100, tonumber(ARGV[3]))

local raw = redis.call("GET", jobKey)
if raw == false then
  return 0
end

local rec = cjson.decode(raw)
if rec.status ~= "active" or rec.leaseOwner ~= workerId or rec.cancellationRequested == true then
  return 0
end

rec.leaseExpiresAtMs = nowMs + leaseDurationMs
rec.updatedAtMs = nowMs
redis.call("SET", jobKey, cjson.encode(rec))
redis.call("ZADD", activeKey, rec.leaseExpiresAtMs, rec.id)
return 1
`.trim();

export const REDIS_QUEUE_RECOVER_ABANDONED_LUA = `
-- ROVIX_QUEUE_RECOVER_ABANDONED
local activeKey = KEYS[1]
local readyKey = KEYS[2]
local dlqKey = KEYS[3]
local seqKey = KEYS[4]

local nowMs = tonumber(ARGV[1])
local limit = tonumber(ARGV[2]) or 100
local jobPrefix = ARGV[3]
local dlqTtlMs = tonumber(ARGV[4])

local expiredIds = redis.call("ZRANGEBYSCORE", activeKey, "-inf", nowMs, "LIMIT", 0, limit)
local recovered = {}

for _, id in ipairs(expiredIds) do
  redis.call("ZREM", activeKey, id)
  local raw = redis.call("GET", jobPrefix .. id)
  if raw ~= false then
    local rec = cjson.decode(raw)
    if rec.status == "active" then
      rec.leaseOwner = nil
      rec.leaseExpiresAtMs = nil
      rec.updatedAtMs = nowMs
      if (tonumber(rec.attempts) or 0) < (tonumber(rec.maxAttempts) or 1) then
        rec.status = "waiting"
        rec.scheduledForMs = nowMs
        local nextJson = cjson.encode(rec)
        redis.call("SET", jobPrefix .. id, nextJson)
        local seq = redis.call("INCR", seqKey)
        local clamped = math.max(-999, math.min(999, tonumber(rec.priority) or 0))
        local score = (999 - clamped) * 1000000000000 + (seq % 1000000000000)
        redis.call("ZADD", readyKey, score, id)
        table.insert(recovered, nextJson)
      else
        rec.status = "dead_letter"
        rec.failedAtMs = nowMs
        rec.error = {
          code = "ROVIX_JOB_LEASE_EXPIRED",
          message = "Worker lease expired after maximum attempts.",
          name = "JobLeaseExpiredError",
          occurredAtMs = nowMs,
          retryable = false
        }
        local nextJson = cjson.encode(rec)
        if dlqTtlMs > 0 then
          redis.call("SET", jobPrefix .. id, nextJson, "PX", dlqTtlMs)
        else
          redis.call("SET", jobPrefix .. id, nextJson)
        end
        redis.call("ZADD", dlqKey, nowMs, id)
        table.insert(recovered, nextJson)
      end
    end
  end
end

return recovered
`.trim();

export const REDIS_QUEUE_CANCEL_LUA = `
-- ROVIX_QUEUE_CANCEL
local readyKey = KEYS[1]
local delayedKey = KEYS[2]
local cancelledKey = KEYS[3]
local jobKey = KEYS[4]

local nowMs = tonumber(ARGV[1])
local reason = ARGV[2]
local cancelledTtlMs = tonumber(ARGV[3])

local raw = redis.call("GET", jobKey)
if raw == false then
  return false
end

local rec = cjson.decode(raw)
if rec.status == "completed" or rec.status == "dead_letter" or rec.status == "cancelled" then
  return raw
end

if type(rec.metadata) ~= "table" then
  rec.metadata = {}
end
if reason ~= "" then
  rec.metadata.cancellationReason = reason
end
rec.cancellationRequested = true
rec.updatedAtMs = nowMs

if rec.status == "active" then
  local nextJson = cjson.encode(rec)
  redis.call("SET", jobKey, nextJson)
  return nextJson
end

redis.call("ZREM", readyKey, rec.id)
redis.call("ZREM", delayedKey, rec.id)
rec.status = "cancelled"
rec.cancelledAtMs = nowMs
local nextJson = cjson.encode(rec)
if cancelledTtlMs > 0 then
  redis.call("SET", jobKey, nextJson, "PX", cancelledTtlMs)
else
  redis.call("SET", jobKey, nextJson)
end
redis.call("ZADD", cancelledKey, nowMs, rec.id)
return nextJson
`.trim();

export const REDIS_QUEUE_UPDATE_PROGRESS_LUA = `
-- ROVIX_QUEUE_UPDATE_PROGRESS
local jobKey = KEYS[1]
local workerId = ARGV[1]
local progressJson = ARGV[2]
local updatedAtMs = tonumber(ARGV[3])

local raw = redis.call("GET", jobKey)
if raw == false then
  return 0
end

local rec = cjson.decode(raw)
if rec.status ~= "active" or rec.leaseOwner ~= workerId then
  return 0
end

rec.progress = cjson.decode(progressJson)
rec.updatedAtMs = updatedAtMs
redis.call("SET", jobKey, cjson.encode(rec))
return 1
`.trim();

export const REDIS_QUEUE_RETRY_DLQ_LUA = `
-- ROVIX_QUEUE_RETRY_DLQ
local dlqKey = KEYS[1]
local readyKey = KEYS[2]
local seqKey = KEYS[3]
local jobKey = KEYS[4]

local nowMs = tonumber(ARGV[1])

local raw = redis.call("GET", jobKey)
if raw == false then
  return false
end

local rec = cjson.decode(raw)
if rec.status ~= "dead_letter" then
  return false
end

redis.call("ZREM", dlqKey, rec.id)
rec.status = "waiting"
rec.attempts = 0
rec.error = nil
rec.failedAtMs = nil
rec.leaseOwner = nil
rec.leaseExpiresAtMs = nil
rec.scheduledForMs = nowMs
rec.updatedAtMs = nowMs

local nextJson = cjson.encode(rec)
redis.call("SET", jobKey, nextJson)
local seq = redis.call("INCR", seqKey)
local clamped = math.max(-999, math.min(999, tonumber(rec.priority) or 0))
local score = (999 - clamped) * 1000000000000 + (seq % 1000000000000)
redis.call("ZADD", readyKey, score, rec.id)
return nextJson
`.trim();

export const REDIS_QUEUE_STATS_LUA = `
-- ROVIX_QUEUE_STATS
local readyKey = KEYS[1]
local delayedKey = KEYS[2]
local activeKey = KEYS[3]
local completedKey = KEYS[4]
local dlqKey = KEYS[5]
local cancelledKey = KEYS[6]

local nowMs = tonumber(ARGV[1])
local dueDelayed = redis.call("ZCOUNT", delayedKey, "-inf", nowMs)
local waiting = redis.call("ZCARD", readyKey) + dueDelayed
local totalDelayed = redis.call("ZCARD", delayedKey)
local delayed = math.max(0, totalDelayed - dueDelayed)
local active = redis.call("ZCARD", activeKey)
local completed = redis.call("ZCARD", completedKey)
local dlq = redis.call("ZCARD", dlqKey)
local cancelled = redis.call("ZCARD", cancelledKey)

return {waiting, delayed, active, completed, dlq, cancelled}
`.trim();

export const REDIS_QUEUE_LIST_LUA = `
-- ROVIX_QUEUE_LIST
local jobPrefix = ARGV[1]
local offset = math.max(0, tonumber(ARGV[2]) or 0)
local limit = math.max(1, tonumber(ARGV[3]) or 100)

local collected = {}
for i = 1, #KEYS do
  local ids = redis.call("ZRANGE", KEYS[i], 0, -1)
  for _, id in ipairs(ids) do
    local raw = redis.call("GET", jobPrefix .. id)
    if raw ~= false then
      table.insert(collected, raw)
    end
  end
end

local sliced = {}
local startIdx = offset + 1
local endIdx = math.min(#collected, offset + limit)
for i = startIdx, endIdx do
  table.insert(sliced, collected[i])
end
return sliced
`.trim();

export const REDIS_QUEUE_PURGE_DLQ_LUA = `
-- ROVIX_QUEUE_PURGE_DLQ
local dlqKey = KEYS[1]
local jobPrefix = ARGV[1]
local targetJobId = ARGV[2]

if targetJobId ~= "" then
  local removed = redis.call("ZREM", dlqKey, targetJobId)
  if removed > 0 then
    redis.call("DEL", jobPrefix .. targetJobId)
  end
  return removed
end

local ids = redis.call("ZRANGE", dlqKey, 0, -1)
for _, id in ipairs(ids) do
  redis.call("DEL", jobPrefix .. id)
end
redis.call("DEL", dlqKey)
return #ids
`.trim();

export interface RedisQueueStoreOptions {
  readonly clock?: (() => number) | undefined;
  readonly completedTtlMs?: number | undefined;
  readonly deadLetterTtlMs?: number | undefined;
  readonly idempotencyTtlMs?: number | undefined;
  readonly keyPrefix?: string | undefined;
  readonly manager: RedisManager;
  readonly maxCompletedHistory?: number | undefined;
  readonly maxDeadLetterHistory?: number | undefined;
  readonly name?: string | undefined;
}

function normalizeJobRecord<TPayload = unknown, TResult = unknown>(
  raw: Record<string, unknown>,
): JobRecord<TPayload, TResult> {
  const history = Array.isArray(raw["attemptHistory"]) ? raw["attemptHistory"] : [];
  const metadata =
    raw["metadata"] !== null &&
    typeof raw["metadata"] === "object" &&
    !Array.isArray(raw["metadata"])
      ? (raw["metadata"] as Record<string, unknown>)
      : {};
  return Object.freeze({
    ...(raw as unknown as JobRecord<TPayload, TResult>),
    attemptHistory: Object.freeze(history as JobAttemptRecord[]),
    metadata: Object.freeze(metadata),
  });
}

/**
 * Redis-backed distributed {@link QueueStore} using atomic Lua scripts for reservation,
 * lease management, retries, dead-letter routing, cancellation, and abandoned recovery.
 *
 * Delivery semantics: **at-least-once**. If a worker crashes or exceeds `leaseDurationMs`,
 * abandoned recovery returns the job to `waiting` for re-execution. Handlers must be idempotent.
 */
export class RedisQueueStore implements QueueStore {
  readonly isDistributed = true;
  readonly name: string;

  readonly #clock: () => number;
  readonly #completedTtlMs: number;
  readonly #deadLetterTtlMs: number;
  readonly #idempotencyTtlMs: number;
  readonly #manager: RedisManager;
  readonly #maxCompletedHistory: number;
  readonly #maxDeadLetterHistory: number;
  readonly #prefix: string;

  constructor(options: RedisQueueStoreOptions) {
    this.#manager = options.manager;
    this.name = options.name ?? `redis-queue:${options.manager.name}`;
    this.#prefix = options.keyPrefix ?? "jobs:";
    this.#clock = options.clock ?? Date.now;
    this.#completedTtlMs = options.completedTtlMs ?? 3_600_000;
    this.#deadLetterTtlMs = options.deadLetterTtlMs ?? 7 * 24 * 3_600_000;
    this.#idempotencyTtlMs = options.idempotencyTtlMs ?? 86_400_000;
    this.#maxCompletedHistory = options.maxCompletedHistory ?? 2_000;
    this.#maxDeadLetterHistory = options.maxDeadLetterHistory ?? 2_000;
  }

  #base(queue: string): string {
    const safeQueue = validateRedisKeySegment("queue", queue);
    return this.#manager.prefixKey(`${this.#prefix}${safeQueue}`);
  }

  #keys(queue: string) {
    const b = this.#base(queue);
    return {
      activeKey: `${b}:active`,
      cancelledKey: `${b}:cancelled`,
      completedKey: `${b}:completed`,
      delayedKey: `${b}:delayed`,
      dlqKey: `${b}:dlq`,
      idemPrefix: `${b}:idem:`,
      jobPrefix: `${b}:job:`,
      readyKey: `${b}:ready`,
      seqKey: `${b}:seq`,
    };
  }

  async enqueue<TPayload = unknown>(
    input: EnqueueJobInput<TPayload>,
  ): Promise<JobRecord<TPayload>> {
    const safeId = validateRedisKeySegment("jobId", input.id);
    const k = this.#keys(input.queue);
    const idemKey =
      input.idempotencyKey !== undefined
        ? `${k.idemPrefix}${validateRedisKeySegment("idempotencyKey", input.idempotencyKey)}`
        : `${k.idemPrefix}__none__`;

    const initialStatus: JobStatus =
      input.scheduledForMs > input.createdAtMs ? "delayed" : "waiting";
    const record: JobRecord<TPayload> = Object.freeze({
      attemptHistory: Object.freeze([]),
      attempts: 0,
      ...(input.correlationId !== undefined ? { correlationId: input.correlationId } : {}),
      createdAtMs: input.createdAtMs,
      id: safeId,
      ...(input.idempotencyKey !== undefined ? { idempotencyKey: input.idempotencyKey } : {}),
      maxAttempts: input.maxAttempts,
      metadata: input.metadata,
      name: input.name,
      ...(input.ownerId !== undefined ? { ownerId: input.ownerId } : {}),
      payload: input.payload,
      priority: input.priority,
      queue: input.queue,
      ...(input.retry !== undefined ? { retry: input.retry } : {}),
      scheduledForMs: input.scheduledForMs,
      status: initialStatus,
      ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}),
      ...(input.traceparent !== undefined ? { traceparent: input.traceparent } : {}),
      updatedAtMs: input.createdAtMs,
    });

    const jobJson = safeRedisJsonStringify(record);
    const res = (await this.#manager.exec("queue.enqueue", (client) =>
      client.eval(
        REDIS_QUEUE_ENQUEUE_LUA,
        5,
        k.seqKey,
        k.readyKey,
        k.delayedKey,
        `${k.jobPrefix}${safeId}`,
        idemKey,
        safeId,
        jobJson,
        input.priority,
        input.scheduledForMs,
        input.createdAtMs,
        input.idempotencyKey ?? "",
        this.#idempotencyTtlMs,
        k.jobPrefix,
      ),
    )) as [string, string];

    const parsed = safeRedisJsonParse(res[1]) as Record<string, unknown>;
    return normalizeJobRecord<TPayload>(parsed);
  }

  async reserve(
    queue: string,
    workerId: string,
    leaseDurationMs: number,
    nowMs: number = this.#clock(),
  ): Promise<JobRecord | undefined> {
    const k = this.#keys(queue);
    const raw = (await this.#manager.exec("queue.reserve", (client) =>
      client.eval(
        REDIS_QUEUE_RESERVE_LUA,
        4,
        k.delayedKey,
        k.readyKey,
        k.activeKey,
        k.seqKey,
        workerId,
        leaseDurationMs,
        nowMs,
        k.jobPrefix,
        50,
      ),
    )) as string | false | null;

    if (!raw) {
      return undefined;
    }
    return normalizeJobRecord(safeRedisJsonParse(raw) as Record<string, unknown>);
  }

  async acknowledge(
    queue: string,
    jobId: string,
    workerId: string,
    result?: unknown,
    nowMs: number = this.#clock(),
  ): Promise<JobRecord | undefined> {
    const k = this.#keys(queue);
    const safeId = validateRedisKeySegment("jobId", jobId);
    const hasResult = result !== undefined ? "1" : "0";
    const resultJson = result !== undefined ? safeRedisJsonStringify(result) : "";

    const raw = (await this.#manager.exec("queue.ack", (client) =>
      client.eval(
        REDIS_QUEUE_ACK_LUA,
        3,
        k.activeKey,
        k.completedKey,
        `${k.jobPrefix}${safeId}`,
        workerId,
        nowMs,
        resultJson,
        hasResult,
        this.#completedTtlMs,
        this.#maxCompletedHistory,
        k.jobPrefix,
      ),
    )) as string | false | null;

    if (!raw) {
      return undefined;
    }
    return normalizeJobRecord(safeRedisJsonParse(raw) as Record<string, unknown>);
  }

  async scheduleRetry(
    queue: string,
    jobId: string,
    workerId: string,
    nextRunAtMs: number,
    error: JobErrorSnapshot,
    attemptRecord: JobAttemptRecord,
    nowMs: number = this.#clock(),
  ): Promise<JobRecord | undefined> {
    const k = this.#keys(queue);
    const safeId = validateRedisKeySegment("jobId", jobId);
    const raw = (await this.#manager.exec("queue.retry", (client) =>
      client.eval(
        REDIS_QUEUE_RETRY_LUA,
        5,
        k.activeKey,
        k.delayedKey,
        k.readyKey,
        k.seqKey,
        `${k.jobPrefix}${safeId}`,
        workerId,
        nowMs,
        nextRunAtMs,
        safeRedisJsonStringify(error),
        safeRedisJsonStringify(attemptRecord),
      ),
    )) as string | false | null;

    if (!raw) {
      return undefined;
    }
    return normalizeJobRecord(safeRedisJsonParse(raw) as Record<string, unknown>);
  }

  async release(
    queue: string,
    jobId: string,
    workerId: string,
    delayMs = 0,
    nowMs: number = this.#clock(),
  ): Promise<JobRecord | undefined> {
    const k = this.#keys(queue);
    const safeId = validateRedisKeySegment("jobId", jobId);
    const nextRunAtMs = nowMs + Math.max(0, delayMs);

    const raw = (await this.#manager.exec("queue.release", (client) =>
      client.eval(
        REDIS_QUEUE_RELEASE_LUA,
        5,
        k.activeKey,
        k.delayedKey,
        k.readyKey,
        k.seqKey,
        `${k.jobPrefix}${safeId}`,
        workerId,
        nowMs,
        nextRunAtMs,
      ),
    )) as string | false | null;

    if (!raw) {
      return undefined;
    }
    return normalizeJobRecord(safeRedisJsonParse(raw) as Record<string, unknown>);
  }

  async moveToDeadLetter(
    queue: string,
    jobId: string,
    workerId: string,
    error: JobErrorSnapshot,
    attemptRecord: JobAttemptRecord,
    nowMs: number = this.#clock(),
  ): Promise<JobRecord | undefined> {
    const k = this.#keys(queue);
    const safeId = validateRedisKeySegment("jobId", jobId);

    const raw = (await this.#manager.exec("queue.dlq", (client) =>
      client.eval(
        REDIS_QUEUE_DEAD_LETTER_LUA,
        3,
        k.activeKey,
        k.dlqKey,
        `${k.jobPrefix}${safeId}`,
        workerId,
        nowMs,
        safeRedisJsonStringify(error),
        safeRedisJsonStringify(attemptRecord),
        this.#deadLetterTtlMs,
        this.#maxDeadLetterHistory,
        k.jobPrefix,
      ),
    )) as string | false | null;

    if (!raw) {
      return undefined;
    }
    return normalizeJobRecord(safeRedisJsonParse(raw) as Record<string, unknown>);
  }

  async cancel(
    queue: string,
    jobId: string,
    reason?: string,
    nowMs: number = this.#clock(),
  ): Promise<JobRecord | undefined> {
    const k = this.#keys(queue);
    const safeId = validateRedisKeySegment("jobId", jobId);
    const raw = (await this.#manager.exec("queue.cancel", (client) =>
      client.eval(
        REDIS_QUEUE_CANCEL_LUA,
        4,
        k.readyKey,
        k.delayedKey,
        k.cancelledKey,
        `${k.jobPrefix}${safeId}`,
        nowMs,
        reason ?? "",
        this.#completedTtlMs,
      ),
    )) as string | false | null;

    if (!raw) {
      return undefined;
    }
    return normalizeJobRecord(safeRedisJsonParse(raw) as Record<string, unknown>);
  }

  async updateProgress(
    queue: string,
    jobId: string,
    workerId: string,
    progress: JobProgress,
  ): Promise<boolean> {
    const k = this.#keys(queue);
    const safeId = validateRedisKeySegment("jobId", jobId);
    const res = await this.#manager.exec("queue.progress", (client) =>
      client.eval(
        REDIS_QUEUE_UPDATE_PROGRESS_LUA,
        1,
        `${k.jobPrefix}${safeId}`,
        workerId,
        safeRedisJsonStringify(progress),
        progress.updatedAtMs,
      ),
    );
    return Number(res) === 1;
  }

  async renewLease(
    queue: string,
    jobId: string,
    workerId: string,
    leaseDurationMs: number,
    nowMs: number = this.#clock(),
  ): Promise<boolean> {
    const k = this.#keys(queue);
    const safeId = validateRedisKeySegment("jobId", jobId);
    const res = await this.#manager.exec("queue.renew", (client) =>
      client.eval(
        REDIS_QUEUE_RENEW_LEASE_LUA,
        2,
        k.activeKey,
        `${k.jobPrefix}${safeId}`,
        workerId,
        nowMs,
        leaseDurationMs,
      ),
    );
    return Number(res) === 1;
  }

  async recoverAbandonedJobs(
    queue: string,
    nowMs: number = this.#clock(),
    limit = 100,
  ): Promise<readonly JobRecord[]> {
    const k = this.#keys(queue);
    const rawList = (await this.#manager.exec("queue.recover", (client) =>
      client.eval(
        REDIS_QUEUE_RECOVER_ABANDONED_LUA,
        4,
        k.activeKey,
        k.readyKey,
        k.dlqKey,
        k.seqKey,
        nowMs,
        limit,
        k.jobPrefix,
        this.#deadLetterTtlMs,
      ),
    )) as string[];

    if (!Array.isArray(rawList)) {
      return Object.freeze([]);
    }
    return Object.freeze(
      rawList.map((raw) => normalizeJobRecord(safeRedisJsonParse(raw) as Record<string, unknown>)),
    );
  }

  async getJob<TPayload = unknown, TResult = unknown>(
    queue: string,
    jobId: string,
  ): Promise<JobRecord<TPayload, TResult> | undefined> {
    const k = this.#keys(queue);
    const safeId = validateRedisKeySegment("jobId", jobId);
    const raw = await this.#manager.exec("queue.get", (client) =>
      client.get(`${k.jobPrefix}${safeId}`),
    );
    if (raw === null) {
      return undefined;
    }
    return normalizeJobRecord<TPayload, TResult>(
      safeRedisJsonParse(raw) as Record<string, unknown>,
    );
  }

  async listJobs(options: ListJobsOptions = {}): Promise<readonly JobRecord[]> {
    if (options.queue === undefined) {
      throw new RedisConfigurationError(
        "ROVIX_REDIS_QUEUE_REQUIRED",
        "RedisQueueStore.listJobs requires an explicit `queue` option.",
      );
    }
    const k = this.#keys(options.queue);
    const statuses =
      options.status === undefined
        ? (["waiting", "delayed", "active", "completed", "dead_letter", "cancelled"] as const)
        : Array.isArray(options.status)
          ? options.status
          : [options.status];

    const keysToRead: string[] = [];
    const seenKeys = new Set<string>();
    for (const s of statuses) {
      const target =
        s === "waiting"
          ? k.readyKey
          : s === "delayed"
            ? k.delayedKey
            : s === "active"
              ? k.activeKey
              : s === "completed"
                ? k.completedKey
                : s === "dead_letter"
                  ? k.dlqKey
                  : s === "cancelled"
                    ? k.cancelledKey
                    : undefined;
      if (target !== undefined && !seenKeys.has(target)) {
        seenKeys.add(target);
        keysToRead.push(target);
      }
    }

    if (keysToRead.length === 0) {
      return Object.freeze([]);
    }

    const offset = Math.max(0, options.offset ?? 0);
    const limit = Math.max(1, options.limit ?? 100);
    const rawList = (await this.#manager.exec("queue.list", (client) =>
      client.eval(
        REDIS_QUEUE_LIST_LUA,
        keysToRead.length,
        ...keysToRead,
        k.jobPrefix,
        offset,
        limit,
      ),
    )) as string[];

    if (!Array.isArray(rawList)) {
      return Object.freeze([]);
    }
    return Object.freeze(
      rawList.map((raw) => normalizeJobRecord(safeRedisJsonParse(raw) as Record<string, unknown>)),
    );
  }

  async getStats(queue: string, nowMs: number = this.#clock()): Promise<QueueStats> {
    const k = this.#keys(queue);
    const counts = (await this.#manager.exec("queue.stats", (client) =>
      client.eval(
        REDIS_QUEUE_STATS_LUA,
        6,
        k.readyKey,
        k.delayedKey,
        k.activeKey,
        k.completedKey,
        k.dlqKey,
        k.cancelledKey,
        nowMs,
      ),
    )) as (number | string)[];

    const waiting = Number(counts[0] ?? 0);
    const delayed = Number(counts[1] ?? 0);
    const active = Number(counts[2] ?? 0);
    const completed = Number(counts[3] ?? 0);
    const deadLetter = Number(counts[4] ?? 0);
    const cancelled = Number(counts[5] ?? 0);

    return Object.freeze({
      active,
      cancelled,
      completed,
      deadLetter,
      delayed,
      failed: deadLetter,
      queue,
      total: waiting + delayed + active + completed + deadLetter + cancelled,
      waiting,
    });
  }

  async listDeadLetter(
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

  async retryDeadLetter(
    queue: string,
    jobId: string,
    nowMs: number = this.#clock(),
  ): Promise<JobRecord | undefined> {
    const k = this.#keys(queue);
    const safeId = validateRedisKeySegment("jobId", jobId);
    const raw = (await this.#manager.exec("queue.retry_dlq", (client) =>
      client.eval(
        REDIS_QUEUE_RETRY_DLQ_LUA,
        4,
        k.dlqKey,
        k.readyKey,
        k.seqKey,
        `${k.jobPrefix}${safeId}`,
        nowMs,
      ),
    )) as string | false | null;

    if (!raw) {
      return undefined;
    }
    return normalizeJobRecord(safeRedisJsonParse(raw) as Record<string, unknown>);
  }

  async purgeDeadLetter(queue: string, jobId?: string): Promise<number> {
    const k = this.#keys(queue);
    const safeId = jobId !== undefined ? validateRedisKeySegment("jobId", jobId) : "";
    const removed = await this.#manager.exec("queue.purge_dlq", (client) =>
      client.eval(REDIS_QUEUE_PURGE_DLQ_LUA, 1, k.dlqKey, k.jobPrefix, safeId),
    );
    return Number(removed ?? 0);
  }

  async ping(signal?: AbortSignal): Promise<JobHealthStatus> {
    const health = await this.#manager.ping(signal);
    return Object.freeze({
      ...health,
      name: this.name,
    });
  }
}
