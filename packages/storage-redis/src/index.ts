export type {
  AcquireLockOptions,
  DistributedKeyValueSetOptions,
  DistributedKeyValueStore,
  DistributedLockHandle,
  DistributedLockManager,
  RedisCommandClient,
  RedisTelemetryHooks,
  StorageHealthCheck,
  StorageHealthStatus,
  StorageHealthStatusType,
} from "./contracts.js";

export {
  RedisCommandError,
  RedisConfigurationError,
  RedisConnectionError,
  RedisError,
  RedisLockError,
  RedisSerializationError,
} from "./errors.js";

export { redactRedisError, redactRedisSecrets, redactRedisUrl } from "./redact.js";

export {
  adaptNodeRedisClient,
  createRedisClient,
  RedisManager,
  safeRedisJsonParse,
  safeRedisJsonStringify,
  sanitizeRedisJsonValue,
  validateRedisKeySegment,
  type NodeRedisClientLike,
  type RedisConnectionOptions,
  type RedisTlsOptions,
} from "./client.js";

export {
  RedisDistributedLock,
  RedisKeyValueStore,
  type RedisDistributedLockOptions,
  type RedisKeyValueStoreOptions,
} from "./kv-store.js";

export { RedisCacheStore, type RedisCacheStoreOptions } from "./cache-store.js";

export {
  createRedisRateLimitStore,
  RedisDistributedRateLimitStore,
  type RedisDistributedRateLimitStoreOptions,
} from "./rate-limit-store.js";

export {
  REDIS_REFRESH_CONSUME_AND_ROTATE_LUA,
  REDIS_REFRESH_REVOKE_FAMILY_LUA,
  RedisRefreshTokenStore,
  type RedisRefreshTokenStoreOptions,
} from "./auth/refresh-token-store.js";

export {
  REDIS_SESSION_ROTATE_LUA,
  REDIS_SESSION_TOUCH_LUA,
  RedisSessionStore,
  type RedisSessionStoreOptions,
} from "./auth/session-store.js";

export {
  REDIS_REVOKE_USER_MAX_LUA,
  RedisRevocationStore,
  type RedisRevocationStoreOptions,
} from "./auth/revocation-store.js";

export {
  REDIS_QUEUE_ACK_LUA,
  REDIS_QUEUE_CANCEL_LUA,
  REDIS_QUEUE_DEAD_LETTER_LUA,
  REDIS_QUEUE_ENQUEUE_LUA,
  REDIS_QUEUE_LIST_LUA,
  REDIS_QUEUE_PURGE_DLQ_LUA,
  REDIS_QUEUE_RECOVER_ABANDONED_LUA,
  REDIS_QUEUE_RELEASE_LUA,
  REDIS_QUEUE_RENEW_LEASE_LUA,
  REDIS_QUEUE_RESERVE_LUA,
  REDIS_QUEUE_RETRY_DLQ_LUA,
  REDIS_QUEUE_RETRY_LUA,
  REDIS_QUEUE_STATS_LUA,
  REDIS_QUEUE_UPDATE_PROGRESS_LUA,
  RedisQueueStore,
  type RedisQueueStoreOptions,
} from "./jobs/redis-queue-store.js";

export {
  RedisSchedulerStore,
  type RedisSchedulerStoreOptions,
} from "./jobs/redis-scheduler-store.js";

export {
  getRedisManagerToken,
  REDIS_CACHE_STORE_TOKEN,
  REDIS_HEALTH_CHECK_TOKEN,
  REDIS_KV_STORE_TOKEN,
  REDIS_LOCK_MANAGER_TOKEN,
  REDIS_MANAGER_TOKEN,
  REDIS_QUEUE_STORE_TOKEN,
  REDIS_RATE_LIMIT_STORE_TOKEN,
  REDIS_REFRESH_TOKEN_STORE_TOKEN,
  REDIS_REVOCATION_STORE_TOKEN,
  REDIS_SCHEDULER_STORE_TOKEN,
  REDIS_SESSION_STORE_TOKEN,
} from "./tokens.js";

export { createRedisFeature, type RedisFeatureOptions } from "./feature.js";

export {
  createInMemoryRedisServer,
  InMemoryRedisClient,
  InMemoryRedisServer,
  type InMemoryRedisServerOptions,
} from "./testing/in-memory-redis.js";
