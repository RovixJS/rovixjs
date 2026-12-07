# `@rovixjs/storage-redis`

Optional Redis integration for **RovixJS**: managed `ioredis` / `node-redis` connections, bounded retries and timeouts, TLS, secret redaction, health checks, distributed KV/locks, `RedisCacheStore`, `RedisDistributedRateLimitStore`, and atomic Lua-backed Phase 14 auth stores (`RedisRefreshTokenStore`, `RedisSessionStore`, `RedisRevocationStore`).

---

## Installation

```bash
pnpm add @rovixjs/storage-redis ioredis
```

---

## Quick Start

**File:** `src/redis-quickstart.ts`

```ts
import { CacheManager } from "@rovixjs/cache";
import {
  RedisCacheStore,
  RedisDistributedLock,
  RedisRefreshTokenStore,
  createInMemoryRedisServer,
  createRedisClient,
} from "@rovixjs/storage-redis";

// Use `url: process.env["REDIS_URL"]` with `ioredis` installed in production.
// InMemoryRedisServer provides a deterministic in-process test backend here.
const testServer = createInMemoryRedisServer();
const manager = createRedisClient({
  client: testServer.createClient(),
  keyPrefix: "orders:",
});

const cache = new CacheManager({ store: new RedisCacheStore({ manager }) });
const lock = new RedisDistributedLock({ manager });
const refreshTokens = new RedisRefreshTokenStore({ manager });

await lock.withLock("sync:inventory", 5000, async () => {
  await cache.set("inventory:sku-1", { available: 12 }, { ttlSeconds: 60 });
});

console.log("Health:", (await manager.ping()).status);
console.log("Cached:", await cache.get("inventory:sku-1"));
console.log("Token lookup:", await refreshTokens.getTokenByHash("missing"));

await manager.close();
```

---

## Exported API Summary

- **Client & Lifecycle**: `RedisManager`, `createRedisClient`, `createRedisFeature`, `adaptNodeRedisClient`, `getRedisManagerToken`, `REDIS_MANAGER_TOKEN`, `REDIS_HEALTH_CHECK_TOKEN`.
- **KV & Distributed Locks**: `RedisKeyValueStore`, `RedisDistributedLock`, `REDIS_KV_STORE_TOKEN`, `REDIS_LOCK_MANAGER_TOKEN`.
- **Cache & Rate Limiting**: `RedisCacheStore`, `RedisDistributedRateLimitStore`, `createRedisRateLimitStore`, `REDIS_CACHE_STORE_TOKEN`, `REDIS_RATE_LIMIT_STORE_TOKEN`.
- **Authentication Stores**: `RedisRefreshTokenStore`, `RedisSessionStore`, `RedisRevocationStore`, `REDIS_REFRESH_TOKEN_STORE_TOKEN`, `REDIS_SESSION_STORE_TOKEN`, `REDIS_REVOCATION_STORE_TOKEN`.
- **Distributed Queues & Scheduler Stores**: `RedisQueueStore`, `RedisSchedulerStore`, `REDIS_QUEUE_STORE_TOKEN`, `REDIS_SCHEDULER_STORE_TOKEN`.
- **Redaction & Errors**: `redactRedisSecrets`, `redactRedisUrl`, `redactRedisError`, `RedisError`, `RedisConfigurationError`, `RedisConnectionError`, `RedisCommandError`, `RedisLockError`, `RedisSerializationError`.

---

## Full Guides

- [Redis Integration](../../docs/guides/redis-integration.md)
- [Redis Authentication Adapters](../../docs/guides/redis-authentication.md)
- [Distributed Rate Limiting](../../docs/guides/distributed-rate-limiting.md)
- [Redis Caching](../../docs/guides/redis-caching.md)
- [Queues, Workers, Retries & Dead-Letter Queues](../../docs/guides/queues-and-workers.md)
- [Scheduled Tasks & Cron](../../docs/guides/scheduled-tasks.md)
