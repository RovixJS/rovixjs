# Phase 15 Distributed Integration Fixture

This isolated consumer fixture demonstrates a realistic multi-instance RovixJS deployment (`Instance A` and `Instance B`) sharing distributed Redis infrastructure across public `@rovixjs/*` package exports.

## Architecture

- **Instance A & Instance B**: Independent `createApp()` servers with isolated DI containers, Pino loggers, `ObservabilityManager` instances, and `HealthCheckRegistry` probes.
- **Shared Redis Backend (`@rovixjs/storage-redis`)**:
  - `RedisRefreshTokenStore`: Atomic Lua single-use refresh-token rotation and cross-instance replay/reuse revocation.
  - `RedisSessionStore`: Shared sessions, sliding expiration, and user-wide logout.
  - `RedisRevocationStore`: Cross-instance JWT JTI and monotonic user revocation.
  - `RedisDistributedRateLimitStore`: Atomic shared rate-limit counters (`fail-closed` when Redis is unavailable).
  - `RedisCacheStore` + `@rovixjs/cache` (`CacheManager` & `httpCache`): Cross-instance cache sharing, tag invalidation, and ETag/304 support.
- **Observability & Diagnostics (`@rovixjs/observability` & `@rovixjs/logger-pino`)**:
  - W3C `traceparent` propagation, child spans (`traceOperation`), `{ reqId, traceId, spanId }` correlated Pino logs, bounded infrastructure/auth metrics (`/metrics`), and separate `/health/live` vs `/health/ready` endpoints.

## Running Against Real Redis & PostgreSQL (Optional)

1. Start local infrastructure:

```sh
docker compose up -d
```

2. Run the integration tests with live connection strings:

```sh
REDIS_URL=redis://127.0.0.1:6379 POSTGRES_URL=postgres://rovix:rovix_dev_password@127.0.0.1:5432/rovix_auth pnpm exec vitest run tests/phase15-distributed-integration.test.ts tests/storage-redis.test.ts tests/storage-postgres.test.ts
```

## Limitations

- Default CI execution uses `InMemoryRedisServer` (in-process simulation) so tests remain deterministic without requiring Docker or external Redis/PostgreSQL daemons.
- Single-node Redis locking and Lua scripts assume a single primary Redis shard (not multi-datacenter Redlock consensus).
