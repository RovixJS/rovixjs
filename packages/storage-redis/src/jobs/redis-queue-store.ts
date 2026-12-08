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
local payloadKey = KEYS[6]

local jobId = ARGV[1]
local jobJson = ARGV[2]
local priority = tonumber(ARGV[3]) or 0
local scheduledForMs = tonumber(ARGV[4])
local nowMs = tonumber(ARGV[5])
local idempotencyKey = ARGV[6]
local idemTtlMs = tonumber(ARGV[7])
local jobPrefix = ARGV[8]
local payloadJson = ARGV[9]
local payloadPrefix = ARGV[10]
local resultPrefix = ARGV[11]

if idempotencyKey ~= "" then
  local existingId = redis.call("GET", idemKey)
  if existingId ~= false then
    local existingRaw = redis.call("GET", jobPrefix .. existingId)
    if existingRaw ~= false then
      local existingRec = cjson.decode(existingRaw)
      if existingRec.status ~= "cancelled" then
        local existingPayload = redis.call("GET", payloadPrefix .. existingId)
        local existingResult = redis.call("GET", resultPrefix .. existingId)
        return {"deduplicated", existingRaw, existingPayload, existingResult}
      end
    end
  end
end

local seq = redis.call("INCR", seqKey)
redis.call("SET", jobKey, jobJson)
redis.call("SET", payloadKey, payloadJson)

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

return {"enqueued", jobJson, payloadJson, false}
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
local payloadPrefix = ARGV[6]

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
      local payloadRaw = redis.call("GET", payloadPrefix .. id)
      return {nextJson, payloadRaw}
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
local payloadKey = KEYS[4]
local resultKey = KEYS[5]

local workerId = ARGV[1]
local nowMs = tonumber(ARGV[2])
local resultJson = ARGV[3]
local hasResult = ARGV[4]
local completedTtlMs = tonumber(ARGV[5])
local maxCompleted = tonumber(ARGV[6])
local jobPrefix = ARGV[7]
local payloadPrefix = ARGV[8]
local resultPrefix = ARGV[9]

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

local nextJson = cjson.encode(rec)
if completedTtlMs > 0 then
  redis.call("SET", jobKey, nextJson, "PX", completedTtlMs)
  redis.call("PEXPIRE", payloadKey, completedTtlMs)
  if hasResult == "1" then
    redis.call("SET", resultKey, resultJson, "PX", completedTtlMs)
  else
    redis.call("DEL", resultKey)
  end
else
  redis.call("SET", jobKey, nextJson)
  if hasResult == "1" then
    redis.call("SET", resultKey, resultJson)
  else
    redis.call("DEL", resultKey)
  end
end

redis.call("ZADD", completedKey, nowMs, rec.id)
if maxCompleted > 0 then
  local count = redis.call("ZCARD", completedKey)
  if count > maxCompleted then
    local excess = redis.call("ZPOPMIN", completedKey, count - maxCompleted)
    for i = 1, #excess, 2 do
      local oldId = excess[i]
      redis.call("DEL", jobPrefix .. oldId, payloadPrefix .. oldId, resultPrefix .. oldId)
    end
  end
end

local payloadRaw = redis.call("GET", payloadKey)
local storedResult = false
if hasResult == "1" then
  storedResult = resultJson
end
return {nextJson, payloadRaw, storedResult}
`.trim();

export const REDIS_QUEUE_RETRY_LUA = `
-- ROVIX_QUEUE_RETRY
local activeKey = KEYS[1]
local delayedKey = KEYS[2]
local readyKey = KEYS[3]
local seqKey = KEYS[4]
local jobKey = KEYS[5]
local payloadKey = KEYS[6]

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

local payloadRaw = redis.call("GET", payloadKey)
if nextRunAtMs > nowMs then
  rec.status = "delayed"
  local nextJson = cjson.encode(rec)
  redis.call("SET", jobKey, nextJson)
  redis.call("ZADD", delayedKey, nextRunAtMs, rec.id)
  return {nextJson, payloadRaw}
else
  rec.status = "waiting"
  local nextJson = cjson.encode(rec)
  redis.call("SET", jobKey, nextJson)
  local seq = redis.call("INCR", seqKey)
  local clamped = math.max(-999, math.min(999, tonumber(rec.priority) or 0))
  local score = (999 - clamped) * 1000000000000 + (seq % 1000000000000)
  redis.call("ZADD", readyKey, score, rec.id)
  return {nextJson, payloadRaw}
end
`.trim();

export const REDIS_QUEUE_DEAD_LETTER_LUA = `
-- ROVIX_QUEUE_DEAD_LETTER
local activeKey = KEYS[1]
local dlqKey = KEYS[2]
local jobKey = KEYS[3]
local payloadKey = KEYS[4]

local workerId = ARGV[1]
local nowMs = tonumber(ARGV[2])
local errorJson = ARGV[3]
local attemptJson = ARGV[4]
local dlqTtlMs = tonumber(ARGV[5])
local maxDlq = tonumber(ARGV[6])
local jobPrefix = ARGV[7]
local payloadPrefix = ARGV[8]
local resultPrefix = ARGV[9]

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
  redis.call("PEXPIRE", payloadKey, dlqTtlMs)
else
  redis.call("SET", jobKey, nextJson)
end

redis.call("ZADD", dlqKey, nowMs, rec.id)
if maxDlq > 0 then
  local count = redis.call("ZCARD", dlqKey)
  if count > maxDlq then
    local excess = redis.call("ZPOPMIN", dlqKey, count - maxDlq)
    for i = 1, #excess, 2 do
      local oldId = excess[i]
      redis.call("DEL", jobPrefix .. oldId, payloadPrefix .. oldId, resultPrefix .. oldId)
    end
  end
end

local payloadRaw = redis.call("GET", payloadKey)
return {nextJson, payloadRaw}
`.trim();

export const REDIS_QUEUE_RELEASE_LUA = `
-- ROVIX_QUEUE_RELEASE
local activeKey = KEYS[1]
local delayedKey = KEYS[2]
local readyKey = KEYS[3]
local seqKey = KEYS[4]
local jobKey = KEYS[5]
local payloadKey = KEYS[6]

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

local payloadRaw = redis.call("GET", payloadKey)
if nextRunAtMs > nowMs then
  rec.status = "delayed"
  local nextJson = cjson.encode(rec)
  redis.call("SET", jobKey, nextJson)
  redis.call("ZADD", delayedKey, nextRunAtMs, rec.id)
  return {nextJson, payloadRaw}
else
  rec.status = "waiting"
  local nextJson = cjson.encode(rec)
  redis.call("SET", jobKey, nextJson)
  local seq = redis.call("INCR", seqKey)
  local clamped = math.max(-999, math.min(999, tonumber(rec.priority) or 0))
  local score = (999 - clamped) * 1000000000000 + (seq % 1000000000000)
  redis.call("ZADD", readyKey, score, rec.id)
  return {nextJson, payloadRaw}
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
local maxDlq = tonumber(ARGV[5]) or 0
local payloadPrefix = ARGV[6]
local resultPrefix = ARGV[7]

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
      local payloadRaw = redis.call("GET", payloadPrefix .. id)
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
        table.insert(recovered, payloadRaw)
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
          redis.call("PEXPIRE", payloadPrefix .. id, dlqTtlMs)
        else
          redis.call("SET", jobPrefix .. id, nextJson)
        end
        redis.call("ZADD", dlqKey, nowMs, id)
        table.insert(recovered, nextJson)
        table.insert(recovered, payloadRaw)
      end
    end
  end
end

if maxDlq > 0 then
  local count = redis.call("ZCARD", dlqKey)
  if count > maxDlq then
    local excess = redis.call("ZPOPMIN", dlqKey, count - maxDlq)
    for i = 1, #excess, 2 do
      local oldId = excess[i]
      redis.call("DEL", jobPrefix .. oldId, payloadPrefix .. oldId, resultPrefix .. oldId)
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
local payloadKey = KEYS[5]
local resultKey = KEYS[6]

local nowMs = tonumber(ARGV[1])
local reason = ARGV[2]
local cancelledTtlMs = tonumber(ARGV[3])

local raw = redis.call("GET", jobKey)
if raw == false then
  return false
end

local payloadRaw = redis.call("GET", payloadKey)
local resultRaw = redis.call("GET", resultKey)

local rec = cjson.decode(raw)
if rec.status == "completed" or rec.status == "dead_letter" or rec.status == "cancelled" then
  return {raw, payloadRaw, resultRaw}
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
  return {nextJson, payloadRaw, resultRaw}
end

redis.call("ZREM", readyKey, rec.id)
redis.call("ZREM", delayedKey, rec.id)
rec.status = "cancelled"
rec.cancelledAtMs = nowMs
local nextJson = cjson.encode(rec)
if cancelledTtlMs > 0 then
  redis.call("SET", jobKey, nextJson, "PX", cancelledTtlMs)
  redis.call("PEXPIRE", payloadKey, cancelledTtlMs)
else
  redis.call("SET", jobKey, nextJson)
end
redis.call("ZADD", cancelledKey, nowMs, rec.id)
return {nextJson, payloadRaw, resultRaw}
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
local payloadKey = KEYS[5]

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
redis.call("PERSIST", payloadKey)
local seq = redis.call("INCR", seqKey)
local clamped = math.max(-999, math.min(999, tonumber(rec.priority) or 0))
local score = (999 - clamped) * 1000000000000 + (seq % 1000000000000)
redis.call("ZADD", readyKey, score, rec.id)
local payloadRaw = redis.call("GET", payloadKey)
return {nextJson, payloadRaw}
`.trim();

export const REDIS_QUEUE_GET_LUA = `
-- ROVIX_QUEUE_GET
local jobKey = KEYS[1]
local payloadKey = KEYS[2]
local resultKey = KEYS[3]

local raw = redis.call("GET", jobKey)
if raw == false then
  return false
end
local payloadRaw = redis.call("GET", payloadKey)
local resultRaw = redis.call("GET", resultKey)
return {raw, payloadRaw, resultRaw}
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
local payloadPrefix = ARGV[4]
local resultPrefix = ARGV[5]

local collected = {}
for i = 1, #KEYS do
  local ids = redis.call("ZRANGE", KEYS[i], 0, -1)
  for _, id in ipairs(ids) do
    local raw = redis.call("GET", jobPrefix .. id)
    if raw ~= false then
      table.insert(collected, raw)
      table.insert(collected, redis.call("GET", payloadPrefix .. id))
      table.insert(collected, redis.call("GET", resultPrefix .. id))
    else
      redis.call("ZREM", KEYS[i], id)
    end
  end
end

local sliced = {}
local totalRecords = math.floor(#collected / 3)
local startIdx = offset + 1
local endIdx = math.min(totalRecords, offset + limit)
for idx = startIdx, endIdx do
  local base = (idx - 1) * 3
  table.insert(sliced, collected[base + 1])
  table.insert(sliced, collected[base + 2])
  table.insert(sliced, collected[base + 3])
end
return sliced
`.trim();

export const REDIS_QUEUE_PURGE_DLQ_LUA = `
-- ROVIX_QUEUE_PURGE_DLQ
local dlqKey = KEYS[1]
local jobPrefix = ARGV[1]
local targetJobId = ARGV[2]
local payloadPrefix = ARGV[3]
local resultPrefix = ARGV[4]

if targetJobId ~= "" then
  local removed = redis.call("ZREM", dlqKey, targetJobId)
  if removed > 0 then
    redis.call("DEL", jobPrefix .. targetJobId, payloadPrefix .. targetJobId, resultPrefix .. targetJobId)
  end
  return removed
end

local ids = redis.call("ZRANGE", dlqKey, 0, -1)
for _, id in ipairs(ids) do
  redis.call("DEL", jobPrefix .. id, payloadPrefix .. id, resultPrefix .. id)
end
redis.call("DEL", dlqKey)
return #ids
`.trim();

export const REDIS_QUEUE_CLEANUP_EXPIRED_LUA = `
-- ROVIX_QUEUE_CLEANUP_EXPIRED
local jobPrefix = ARGV[1]
local payloadPrefix = ARGV[2]
local resultPrefix = ARGV[3]
local pruned = 0

for i = 1, #KEYS do
  local ids = redis.call("ZRANGE", KEYS[i], 0, -1)
  for _, id in ipairs(ids) do
    if redis.call("EXISTS", jobPrefix .. id) == 0 then
      redis.call("ZREM", KEYS[i], id)
      redis.call("DEL", payloadPrefix .. id, resultPrefix .. id)
      pruned = pruned + 1
    end
  end
end

return pruned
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
  payloadRaw?: string | false | null,
  resultRaw?: string | false | null,
): JobRecord<TPayload, TResult> {
  const history = Array.isArray(raw["attemptHistory"]) ? raw["attemptHistory"] : [];
  const metadata =
    raw["metadata"] !== null &&
    typeof raw["metadata"] === "object" &&
    !Array.isArray(raw["metadata"])
      ? (raw["metadata"] as Record<string, unknown>)
      : {};
  const payload =
    typeof payloadRaw === "string"
      ? (safeRedisJsonParse(payloadRaw) as TPayload)
      : (raw["payload"] as TPayload);
  const result =
    typeof resultRaw === "string"
      ? (safeRedisJsonParse(resultRaw) as TResult)
      : (raw["result"] as TResult | undefined);

  return Object.freeze({
    ...(raw as unknown as JobRecord<TPayload, TResult>),
    attemptHistory: Object.freeze(history as JobAttemptRecord[]),
    metadata: Object.freeze(metadata),
    payload,
    ...(result !== undefined ? { result } : {}),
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
      payloadPrefix: `${b}:payload:`,
      readyKey: `${b}:ready`,
      resultPrefix: `${b}:result:`,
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
    const metadataRecord = {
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
      priority: input.priority,
      queue: input.queue,
      ...(input.retry !== undefined ? { retry: input.retry } : {}),
      scheduledForMs: input.scheduledForMs,
      status: initialStatus,
      ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}),
      ...(input.traceparent !== undefined ? { traceparent: input.traceparent } : {}),
      updatedAtMs: input.createdAtMs,
    };

    const jobJson = safeRedisJsonStringify(metadataRecord);
    const payloadJson = safeRedisJsonStringify(input.payload === undefined ? null : input.payload);
    const res = (await this.#manager.exec("queue.enqueue", (client) =>
      client.eval(
        REDIS_QUEUE_ENQUEUE_LUA,
        6,
        k.seqKey,
        k.readyKey,
        k.delayedKey,
        `${k.jobPrefix}${safeId}`,
        idemKey,
        `${k.payloadPrefix}${safeId}`,
        safeId,
        jobJson,
        input.priority,
        input.scheduledForMs,
        input.createdAtMs,
        input.idempotencyKey ?? "",
        this.#idempotencyTtlMs,
        k.jobPrefix,
        payloadJson,
        k.payloadPrefix,
        k.resultPrefix,
      ),
    )) as [string, string, string | false | null, string | false | null];

    const parsed = safeRedisJsonParse(res[1]) as Record<string, unknown>;
    return normalizeJobRecord<TPayload>(parsed, res[2], res[3]);
  }

  async reserve(
    queue: string,
    workerId: string,
    leaseDurationMs: number,
    nowMs: number = this.#clock(),
  ): Promise<JobRecord | undefined> {
    const k = this.#keys(queue);
    const res = (await this.#manager.exec("queue.reserve", (client) =>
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
        k.payloadPrefix,
      ),
    )) as [string, string | false | null] | false | null;

    if (!res || !Array.isArray(res) || typeof res[0] !== "string") {
      return undefined;
    }
    return normalizeJobRecord(safeRedisJsonParse(res[0]) as Record<string, unknown>, res[1]);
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

    const res = (await this.#manager.exec("queue.ack", (client) =>
      client.eval(
        REDIS_QUEUE_ACK_LUA,
        5,
        k.activeKey,
        k.completedKey,
        `${k.jobPrefix}${safeId}`,
        `${k.payloadPrefix}${safeId}`,
        `${k.resultPrefix}${safeId}`,
        workerId,
        nowMs,
        resultJson,
        hasResult,
        this.#completedTtlMs,
        this.#maxCompletedHistory,
        k.jobPrefix,
        k.payloadPrefix,
        k.resultPrefix,
      ),
    )) as [string, string | false | null, string | false | null] | false | null;

    if (!res || !Array.isArray(res) || typeof res[0] !== "string") {
      return undefined;
    }
    return normalizeJobRecord(
      safeRedisJsonParse(res[0]) as Record<string, unknown>,
      res[1],
      res[2],
    );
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
    const res = (await this.#manager.exec("queue.retry", (client) =>
      client.eval(
        REDIS_QUEUE_RETRY_LUA,
        6,
        k.activeKey,
        k.delayedKey,
        k.readyKey,
        k.seqKey,
        `${k.jobPrefix}${safeId}`,
        `${k.payloadPrefix}${safeId}`,
        workerId,
        nowMs,
        nextRunAtMs,
        safeRedisJsonStringify(error),
        safeRedisJsonStringify(attemptRecord),
      ),
    )) as [string, string | false | null] | false | null;

    if (!res || !Array.isArray(res) || typeof res[0] !== "string") {
      return undefined;
    }
    return normalizeJobRecord(safeRedisJsonParse(res[0]) as Record<string, unknown>, res[1]);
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

    const res = (await this.#manager.exec("queue.release", (client) =>
      client.eval(
        REDIS_QUEUE_RELEASE_LUA,
        6,
        k.activeKey,
        k.delayedKey,
        k.readyKey,
        k.seqKey,
        `${k.jobPrefix}${safeId}`,
        `${k.payloadPrefix}${safeId}`,
        workerId,
        nowMs,
        nextRunAtMs,
      ),
    )) as [string, string | false | null] | false | null;

    if (!res || !Array.isArray(res) || typeof res[0] !== "string") {
      return undefined;
    }
    return normalizeJobRecord(safeRedisJsonParse(res[0]) as Record<string, unknown>, res[1]);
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

    const res = (await this.#manager.exec("queue.dlq", (client) =>
      client.eval(
        REDIS_QUEUE_DEAD_LETTER_LUA,
        4,
        k.activeKey,
        k.dlqKey,
        `${k.jobPrefix}${safeId}`,
        `${k.payloadPrefix}${safeId}`,
        workerId,
        nowMs,
        safeRedisJsonStringify(error),
        safeRedisJsonStringify(attemptRecord),
        this.#deadLetterTtlMs,
        this.#maxDeadLetterHistory,
        k.jobPrefix,
        k.payloadPrefix,
        k.resultPrefix,
      ),
    )) as [string, string | false | null] | false | null;

    if (!res || !Array.isArray(res) || typeof res[0] !== "string") {
      return undefined;
    }
    return normalizeJobRecord(safeRedisJsonParse(res[0]) as Record<string, unknown>, res[1]);
  }

  async cancel(
    queue: string,
    jobId: string,
    reason?: string,
    nowMs: number = this.#clock(),
  ): Promise<JobRecord | undefined> {
    const k = this.#keys(queue);
    const safeId = validateRedisKeySegment("jobId", jobId);
    const res = (await this.#manager.exec("queue.cancel", (client) =>
      client.eval(
        REDIS_QUEUE_CANCEL_LUA,
        6,
        k.readyKey,
        k.delayedKey,
        k.cancelledKey,
        `${k.jobPrefix}${safeId}`,
        `${k.payloadPrefix}${safeId}`,
        `${k.resultPrefix}${safeId}`,
        nowMs,
        reason ?? "",
        this.#completedTtlMs,
      ),
    )) as [string, string | false | null, string | false | null] | false | null;

    if (!res || !Array.isArray(res) || typeof res[0] !== "string") {
      return undefined;
    }
    return normalizeJobRecord(
      safeRedisJsonParse(res[0]) as Record<string, unknown>,
      res[1],
      res[2],
    );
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
    const rawPairs = (await this.#manager.exec("queue.recover", (client) =>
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
        this.#maxDeadLetterHistory,
        k.payloadPrefix,
        k.resultPrefix,
      ),
    )) as (string | false | null)[];

    if (!Array.isArray(rawPairs)) {
      return Object.freeze([]);
    }
    const results: JobRecord[] = [];
    for (let i = 0; i + 1 < rawPairs.length; i += 2) {
      const raw = rawPairs[i];
      const payloadRaw = rawPairs[i + 1];
      if (typeof raw === "string") {
        results.push(
          normalizeJobRecord(safeRedisJsonParse(raw) as Record<string, unknown>, payloadRaw),
        );
      }
    }
    return Object.freeze(results);
  }

  async getJob<TPayload = unknown, TResult = unknown>(
    queue: string,
    jobId: string,
  ): Promise<JobRecord<TPayload, TResult> | undefined> {
    const k = this.#keys(queue);
    const safeId = validateRedisKeySegment("jobId", jobId);
    const res = (await this.#manager.exec("queue.get", (client) =>
      client.eval(
        REDIS_QUEUE_GET_LUA,
        3,
        `${k.jobPrefix}${safeId}`,
        `${k.payloadPrefix}${safeId}`,
        `${k.resultPrefix}${safeId}`,
      ),
    )) as [string, string | false | null, string | false | null] | false | null;

    if (!res || !Array.isArray(res) || typeof res[0] !== "string") {
      return undefined;
    }
    return normalizeJobRecord<TPayload, TResult>(
      safeRedisJsonParse(res[0]) as Record<string, unknown>,
      res[1],
      res[2],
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
    const rawTriples = (await this.#manager.exec("queue.list", (client) =>
      client.eval(
        REDIS_QUEUE_LIST_LUA,
        keysToRead.length,
        ...keysToRead,
        k.jobPrefix,
        offset,
        limit,
        k.payloadPrefix,
        k.resultPrefix,
      ),
    )) as (string | false | null)[];

    if (!Array.isArray(rawTriples)) {
      return Object.freeze([]);
    }
    const results: JobRecord[] = [];
    for (let i = 0; i + 2 < rawTriples.length; i += 3) {
      const raw = rawTriples[i];
      if (typeof raw === "string") {
        results.push(
          normalizeJobRecord(
            safeRedisJsonParse(raw) as Record<string, unknown>,
            rawTriples[i + 1],
            rawTriples[i + 2],
          ),
        );
      }
    }
    return Object.freeze(results);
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
    const res = (await this.#manager.exec("queue.retry_dlq", (client) =>
      client.eval(
        REDIS_QUEUE_RETRY_DLQ_LUA,
        5,
        k.dlqKey,
        k.readyKey,
        k.seqKey,
        `${k.jobPrefix}${safeId}`,
        `${k.payloadPrefix}${safeId}`,
        nowMs,
      ),
    )) as [string, string | false | null] | false | null;

    if (!res || !Array.isArray(res) || typeof res[0] !== "string") {
      return undefined;
    }
    return normalizeJobRecord(safeRedisJsonParse(res[0]) as Record<string, unknown>, res[1]);
  }

  async purgeDeadLetter(queue: string, jobId?: string): Promise<number> {
    const k = this.#keys(queue);
    const safeId = jobId !== undefined ? validateRedisKeySegment("jobId", jobId) : "";
    const removed = await this.#manager.exec("queue.purge_dlq", (client) =>
      client.eval(
        REDIS_QUEUE_PURGE_DLQ_LUA,
        1,
        k.dlqKey,
        k.jobPrefix,
        safeId,
        k.payloadPrefix,
        k.resultPrefix,
      ),
    );
    return Number(removed ?? 0);
  }

  async cleanupExpired(queue: string): Promise<number> {
    const k = this.#keys(queue);
    const pruned = await this.#manager.exec("queue.cleanup_expired", (client) =>
      client.eval(
        REDIS_QUEUE_CLEANUP_EXPIRED_LUA,
        3,
        k.completedKey,
        k.dlqKey,
        k.cancelledKey,
        k.jobPrefix,
        k.payloadPrefix,
        k.resultPrefix,
      ),
    );
    return Number(pruned ?? 0);
  }

  async ping(signal?: AbortSignal): Promise<JobHealthStatus> {
    const health = await this.#manager.ping(signal);
    return Object.freeze({
      ...health,
      name: this.name,
    });
  }
}
