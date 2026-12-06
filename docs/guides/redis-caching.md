# Redis Caching

## 1. What It Does

`RedisCacheStore` (`@rovixjs/storage-redis`) implements `CacheStore` from `@rovixjs/cache` over Redis with TTL expiration (`PX`), safe JSON serialization, tag index sets (`SADD`), and non-blocking `SCAN`-based prefix invalidation.

## 2. When to Use It

Use `RedisCacheStore` when multiple RovixJS instances must read and invalidate shared cache entries consistently.

## 3. Installation

```bash
pnpm add @rovixjs/cache @rovixjs/storage-redis ioredis
```

## 4. Working Example

**File:** `src/redis-cache-example.ts`

```ts
import { CacheManager } from "@rovixjs/cache";
import {
  RedisCacheStore,
  createInMemoryRedisServer,
  createRedisClient,
} from "@rovixjs/storage-redis";

const sharedServer = createInMemoryRedisServer();
const redisA = createRedisClient({ client: sharedServer.createClient(), keyPrefix: "shop:" });
const redisB = createRedisClient({ client: sharedServer.createClient(), keyPrefix: "shop:" });

const cacheA = new CacheManager({
  readFailurePolicy: "fail-open",
  store: new RedisCacheStore({ manager: redisA, namespace: "catalog" }),
  writeFailurePolicy: "fail-open",
});
const cacheB = new CacheManager({
  readFailurePolicy: "fail-open",
  store: new RedisCacheStore({ manager: redisB, namespace: "catalog" }),
  writeFailurePolicy: "fail-open",
});

await cacheA.set("sku:100", { priceCents: 2499 }, { tags: ["catalog"], ttlSeconds: 60 });
console.log("Read on instance B:", await cacheB.get("sku:100"));

await cacheB.invalidateByTag("catalog");
console.log("After tag invalidation on A:", await cacheA.get("sku:100"));

await redisA.close();
await redisB.close();
```

## 5. Failure, Security & Performance Notes

- **Failure behavior**: With `readFailurePolicy: "fail-open"`, Redis hiccups fall back to origin computation instead of failing non-critical reads.
- **No `KEYS *`**: Prefix clearing uses bounded `SCAN` cursor iteration (`scanBatchSize`) so Redis's single-threaded event loop is not blocked.
- **Security**: Only serialize non-sensitive or properly scoped tenant data; never store raw passwords or secrets in shared cache entries.
