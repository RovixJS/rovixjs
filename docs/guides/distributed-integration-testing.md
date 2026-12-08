# Distributed Integration Testing

## 1. What It Does

RovixJS supports deterministic multi-instance integration testing without requiring Docker or live Redis/PostgreSQL daemons in default unit runs, while letting you switch to real Redis and PostgreSQL servers via environment variables (`REDIS_URL`, `POSTGRES_URL`).

## 2. When to Use It

Write distributed integration tests whenever your app relies on cross-instance session state, refresh-token rotation, reuse detection, shared rate limits, or cache invalidation.

## 3. Complete Multi-Instance Test Example

**File:** `src/distributed-test-example.ts`

```ts
import assert from "node:assert/strict";

import { RefreshTokenReuseError, RefreshTokenService } from "@rovixjs/auth-jwt";
import { CacheManager } from "@rovixjs/cache";
import { createApp } from "@rovixjs/node";
import {
  RedisCacheStore,
  RedisRefreshTokenStore,
  createInMemoryRedisServer,
  createRedisClient,
} from "@rovixjs/storage-redis";
import { withTestServer } from "@rovixjs/testing";

const sharedRedis = createInMemoryRedisServer();
const mgrA = createRedisClient({ client: sharedRedis.createClient(), keyPrefix: "test:" });
const mgrB = createRedisClient({ client: sharedRedis.createClient(), keyPrefix: "test:" });

const refreshA = new RefreshTokenService({ store: new RedisRefreshTokenStore({ manager: mgrA }) });
const refreshB = new RefreshTokenService({ store: new RedisRefreshTokenStore({ manager: mgrB }) });
const cacheA = new CacheManager({ store: new RedisCacheStore({ manager: mgrA }) });
const cacheB = new CacheManager({ store: new RedisCacheStore({ manager: mgrB }) });

const appA = createApp({ observability: false, rateLimit: false });
const appB = createApp({ observability: false, rateLimit: false });

appA.post("/cache/:k", async (ctx) => {
  await cacheA.set(ctx.getParam("k") ?? "k", { from: "A" });
  return ctx.json({ stored: true });
});
appB.get("/cache/:k", async (ctx) => ctx.json(await cacheB.get(ctx.getParam("k") ?? "k")));

await withTestServer(appA, async ({ client: cA }) => {
  await withTestServer(appB, async ({ client: cB }) => {
    await cA.post("/cache/item-1");
    const readB = await cB.get("/cache/item-1");
    assert.deepEqual(readB.json(), { from: "A" });

    const issued = await refreshA.issue({ userId: "u-1" });
    await refreshB.rotate(issued.refreshToken);
    await assert.rejects(() => refreshA.rotate(issued.refreshToken), RefreshTokenReuseError);
  });
});

await mgrA.close();
await mgrB.close();
```

## 4. Running Against Docker Compose Services

Use `tests/fixtures/phase15-distributed-integration/docker-compose.yml` (`docker compose up -d`) and run Vitest with `REDIS_URL=redis://127.0.0.1:6379` and `POSTGRES_URL=postgres://rovix:rovix_dev_password@127.0.0.1:5432/rovix_auth`.
