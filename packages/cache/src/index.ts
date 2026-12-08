export type {
  CacheFailurePolicy,
  CacheGetOrSetOptions,
  CacheHealthStatus,
  CacheHealthStatusType,
  CacheSerializer,
  CacheSetOptions,
  CacheStats,
  CacheStore,
  CacheStoreSetOptions,
  CacheTelemetryHooks,
} from "./contracts.js";

export {
  CacheBackendUnavailableError,
  CacheConfigurationError,
  CacheError,
  CacheSerializationError,
} from "./errors.js";

export { createSafeJsonSerializer, sanitizeDeserializedValue } from "./serializer.js";

export { MemoryCacheStore, type MemoryCacheStoreOptions } from "./memory-store.js";

export { CacheManager, createCache, type CacheOptions } from "./cache-manager.js";

export {
  cacheControl,
  computeEtag,
  formatCacheControl,
  httpCache,
  matchesIfNoneMatch,
  type CacheControlOptions,
  type HttpCacheOptions,
} from "./http-cache.js";

export { CACHE_STORE_TOKEN, CACHE_TOKEN } from "./tokens.js";

export { createCacheFeature, type CacheFeatureOptions } from "./feature.js";
