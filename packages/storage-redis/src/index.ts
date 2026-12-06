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
  getRedisManagerToken,
  REDIS_CACHE_STORE_TOKEN,
  REDIS_HEALTH_CHECK_TOKEN,
  REDIS_KV_STORE_TOKEN,
  REDIS_LOCK_MANAGER_TOKEN,
  REDIS_MANAGER_TOKEN,
  REDIS_RATE_LIMIT_STORE_TOKEN,
  REDIS_REFRESH_TOKEN_STORE_TOKEN,
  REDIS_REVOCATION_STORE_TOKEN,
  REDIS_SESSION_STORE_TOKEN,
} from "./tokens.js";

export { createRedisFeature, type RedisFeatureOptions } from "./feature.js";

export {
  createInMemoryRedisServer,
  InMemoryRedisClient,
  InMemoryRedisServer,
  type InMemoryRedisServerOptions,
} from "./testing/in-memory-redis.js";
