# Distributed Rate Limiting

## 1. What It Does

RovixJS supports shared multi-instance rate limiting through `RateLimitStore` (`@rovixjs/security`) and `RedisDistributedRateLimitStore` (`@rovixjs/storage-redis`), executing an atomic Lua `INCR` + `PEXPIRE` + `PTTL` script per request window.

## 2. When to Use It

Use `RedisDistributedRateLimitStore` whenever your API runs across multiple Node.js processes or containers and `MemoryRateLimitStore` would otherwise permit `N * maxRequests` traffic across `N` replicas.

## 3. Installation

```bash
pnpm add @rovixjs/security @rovixjs/storage-redis ioredis
```

## 4. Complete Functional & Class Example

**File:** `src/distributed-rate-limit-example.ts`

```ts
import type { HttpRequest } from "@rovixjs/http";
import { createApp } from "@rovixjs/node";
import { rateLimit, resolveClientIp } from "@rovixjs/security";
import {
  RedisDistributedRateLimitStore,
  createInMemoryRedisServer,
  createRedisClient,
} from "@rovixjs/storage-redis";
import { withTestServer } from "@rovixjs/testing";

const sharedRedis = createInMemoryRedisServer();
const managerA = createRedisClient({ client: sharedRedis.createClient(), keyPrefix: "edge:" });
const managerB = createRedisClient({ client: sharedRedis.createClient(), keyPrefix: "edge:" });

const storeA = new RedisDistributedRateLimitStore({ manager: managerA });
const storeB = new RedisDistributedRateLimitStore({ manager: managerB });

const makeLimiter = (store: RedisDistributedRateLimitStore) =>
  rateLimit<{ readonly request: HttpRequest }>({
    failureMode: "fail-closed",
    keyGenerator: (ctx) => resolveClientIp(ctx.request, ["10.0.0.0/8", "127.0.0.1"]),
    maxRequests: 2,
    skip: (ctx) => ctx.request.url === "/health/live",
    store,
    windowMs: 60_000,
  });

const appA = createApp({
  middleware: [makeLimiter(storeA)],
  observability: false,
  rateLimit: false,
});
const appB = createApp({
  middleware: [makeLimiter(storeB)],
  observability: false,
  rateLimit: false,
});
appA.get("/api/data", (ctx) => ctx.json({ node: "A" }));
appB.get("/api/data", (ctx) => ctx.json({ node: "B" }));

await withTestServer(appA, async ({ client: cA }) => {
  await withTestServer(appB, async ({ client: cB }) => {
    const r1 = await cA.get("/api/data");
    const r2 = await cB.get("/api/data");
    const r3 = await cA.get("/api/data");
    console.log("Statuses across A/B:", r1.statusCode, r2.statusCode, r3.statusCode);
  });
});

await managerA.close();
await managerB.close();
```

## 5. Failure, Security & Performance Notes

- **Fail-closed default**: When `failureMode: "fail-closed"` (default), Redis outages return `503 Service Unavailable` (`ROVIX_RATE_LIMIT_UNAVAILABLE`) instead of silently disabling protection. Exempt `/health/live` via `skip`.
- **Proxy trust**: Configure explicit `trustProxy` CIDRs so clients cannot spoof `X-Forwarded-For`.
- **Edge DDoS (`ADR-019`)**: Application rate limiting protects worker budgets; place CDN/WAF rate limiting at the network edge for volumetric DDoS.
