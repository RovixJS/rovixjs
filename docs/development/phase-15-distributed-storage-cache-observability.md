# Phase 15: Distributed Storage, Cache & Observability Ecosystem

- **Date**: 2026-12-06
- **Decision**: [`ADR-042`](../architecture/adr/adr-042-phase-15-distributed-storage-cache-observability.md)
- **Fixture**: [`tests/fixtures/phase15-distributed-integration/`](../../tests/fixtures/phase15-distributed-integration/README.md)

## Delivered Packages & Extensions

1. **`@rovixjs/cache` (`packages/cache`)**:
   - Zero third-party runtime dependencies.
   - `MemoryCacheStore` (bounded LRU + TTL + caller-isolation cloning), `CacheManager` / `createCache` (`getOrSet` single-flight stampede protection, namespace isolation, prefix/tag invalidation, explicit failure policies), `createCacheFeature`, and secure HTTP caching (`httpCache`, `cacheControl`, `computeEtag`, `matchesIfNoneMatch`).
2. **`@rovixjs/storage-redis` (`packages/storage-redis`)**:
   - Optional `ioredis` peer (plus `adaptNodeRedisClient` and deterministic `InMemoryRedisServer` for unit/CI testing).
   - `RedisManager` (bounded retries, timeouts, TLS, secret redaction, `healthy`/`degraded`/`unavailable` health checks, graceful shutdown), `RedisKeyValueStore`, `RedisDistributedLock`, `RedisCacheStore`, `RedisDistributedRateLimitStore`, and atomic Lua-backed `RedisRefreshTokenStore`, `RedisSessionStore`, and `RedisRevocationStore`.
3. **`@rovixjs/storage-postgres` (`packages/storage-postgres`)**:
   - Optional `pg` peer with zero mandatory ORM.
   - Parameterized SQL, validated table prefixes, `POSTGRES_AUTH_SCHEMA_SQL` with indexes, transactional `FOR UPDATE` `PostgresRefreshTokenStore`, `PostgresSessionStore`, `PostgresRevocationStore`, and `PostgresStorageManager` health checks.
4. **`@rovixjs/observability` Extensions & `@rovixjs/telemetry-opentelemetry`**:
   - Zero-dep `OtlpHttpSpanExporter`, `OtlpHttpMetricExporter`, `PeriodicMetricReader`, `createInfrastructureMetrics`, `traceOperation`, `sanitizeSpanAttributes`, and `HealthCheckRegistry` (`createLivenessHandler`, `createReadinessHandler`).
   - Optional `@opentelemetry/api` bridge (`@rovixjs/telemetry-opentelemetry`) with duplicate-span prevention and secret redaction.
5. **Documentation & Integration Fixture**:
   - 20 developer guides in `docs/guides/`, 4 new package READMEs, updated `observability` README, and isolated multi-instance fixture `tests/fixtures/phase15-distributed-integration/`.
