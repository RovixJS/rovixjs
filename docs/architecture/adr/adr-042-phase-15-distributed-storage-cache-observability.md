# ADR-042: Phase 15 Distributed Storage, Cache & Observability Ecosystem

- **Status**: Accepted
- **Date**: 2026-12-06
- **Related Requirements**: `VISION-001`–`VISION-010`, `ARCH-001`–`ARCH-010`, `PKG-024`, `OPEN-007`, `ADR-035`, `ADR-040`, `ADR-041`

## Context

Phase 14 introduced `@rovixjs/auth`, `@rovixjs/auth-jwt`, `@rovixjs/auth-session`, and `@rovixjs/auth-testing` with database-independent storage contracts (`RefreshTokenStore`, `SessionStore`, `RevocationStore`). Production clusters running multiple RovixJS instances require shared, atomic distributed storage for authentication, rate limiting, caching, OpenTelemetry interoperability, bounded infrastructure metrics, and liveness/readiness health diagnostics—without making Redis, PostgreSQL, or OpenTelemetry mandatory dependencies of `@rovixjs/core`.

## Decision

1. **Optional Modular Packages & Reuse**:
   - Add `@rovixjs/cache` (zero third-party runtime dependencies) delivering `CacheStore`, `CacheManager` / `createCache`, bounded LRU + TTL `MemoryCacheStore`, single-flight stampede protection (`getOrSet`), prefix/tag invalidation, explicit failure policies (`fail-open`, `fail-closed`, `throw`), and opt-in secure HTTP caching (`httpCache`, `cacheControl`, `computeEtag`).
   - Add `@rovixjs/storage-redis` (optional `ioredis` peer + structural `RedisCommandClient` and `adaptNodeRedisClient`) delivering `RedisManager`, `RedisKeyValueStore`, `RedisDistributedLock`, `RedisCacheStore`, `RedisDistributedRateLimitStore`, and atomic Lua-backed `RedisRefreshTokenStore`, `RedisSessionStore`, and `RedisRevocationStore`.
   - Add `@rovixjs/storage-postgres` (optional `pg` peer + structural `PostgresPoolLike`, zero mandatory ORM) delivering `PostgresStorageManager`, schema DDL with indexes, and transaction/row-locked (`FOR UPDATE`) `PostgresRefreshTokenStore`, `PostgresSessionStore`, and `PostgresRevocationStore`.
   - Extend `@rovixjs/observability` (zero third-party runtime dependencies) with `OtlpHttpSpanExporter`, `OtlpHttpMetricExporter`, `PeriodicMetricReader`, `createInfrastructureMetrics`, `traceOperation`, `sanitizeSpanAttributes`, and `HealthCheckRegistry` (`createLivenessHandler`, `createReadinessHandler`).
   - Add `@rovixjs/telemetry-opentelemetry` (optional `@opentelemetry/api` peer via structural interfaces) providing `OtelTelemetryManager`, `openTelemetry` middleware with duplicate-span prevention, `OtelSpanBridgeExporter`, and `createOtelTelemetryFeature`.
2. **Atomicity, Failure Policies & Security Invariants**:
   - Refresh-token rotation (`consumeAndRotate`) executes atomically in Redis Lua scripts and PostgreSQL `FOR UPDATE` transactions so concurrent refresh requests cannot produce multiple active token chains and replay immediately revokes the family.
   - Auth stores and `RedisDistributedRateLimitStore` (`failureMode: "fail-closed"`) fail closed on backend outages. Cache reads/writes allow explicit `fail-open` or `throw` policies.
   - Connection strings, passwords, JWTs, PHC hashes, cookies, and session IDs are redacted across errors, Pino logs, health checks, and telemetry attributes.
   - `httpCache` bypasses `Authorization`/`Cookie` requests by default and refuses `Set-Cookie`, `Cache-Control: private`, and `Cache-Control: no-store` responses.

## Consequences

- Single-instance RovixJS applications continue to install zero Redis, PostgreSQL, or OpenTelemetry dependencies.
- Multi-instance deployments gain production-ready shared state, atomic token rotation, shared caching, distributed rate limiting, OTLP/OpenTelemetry integration, and separated liveness/readiness probes.
