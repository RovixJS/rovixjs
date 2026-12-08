# Infrastructure Failure Handling

## 1. What It Does

RovixJS defines explicit fail-open and fail-closed policies across distributed infrastructure so partial outages degrade non-critical paths safely without compromising security or hanging shutdown.

## 2. Fail-Open vs Fail-Closed Matrix

| Subsystem                                      | Default Policy                      | Configurable Option                                                  | Rationale                                                               |
| ---------------------------------------------- | ----------------------------------- | -------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| **Auth Stores** (Refresh, Session, Revocation) | **Fail-Closed**                     | N/A (Security invariant)                                             | Outages must never admit invalid or revoked tokens.                     |
| **Distributed Rate Limiter**                   | **Fail-Closed (`503`)**             | `failureMode: "fail-closed" \| "fail-open"`                          | Prevents silent bypass of brute-force protection.                       |
| **Cache Reads & Writes**                       | **Fail-Open**                       | `readFailurePolicy`, `writeFailurePolicy` (`"fail-open" \| "throw"`) | Origin computation can safely serve traffic on transient cache hiccups. |
| **Telemetry & Metrics Exporters**              | **Fail-Open + `onError`**           | `onExportError` / `onError`                                          | Collector downtime must never fail user HTTP requests.                  |
| **Health Probes**                              | **Liveness `200`, Readiness `503`** | `critical`, `failOnDegraded`, `timeoutMs`                            | Stops traffic routing without triggering pod crash loops.               |

## 3. Complete Example

**File:** `src/failure-handling-example.ts`

```ts
import { CacheManager, type CacheStore } from "@rovixjs/cache";
import { createApp } from "@rovixjs/node";
import { rateLimit } from "@rovixjs/security";
import {
  RedisDistributedRateLimitStore,
  createInMemoryRedisServer,
  createRedisClient,
} from "@rovixjs/storage-redis";
import { withTestServer } from "@rovixjs/testing";

const server = createInMemoryRedisServer();
const client = server.createClient();
const redis = createRedisClient({ client, commandTimeoutMs: 200 });

const failingCacheStore: CacheStore = {
  delete: () => Promise.reject(new Error("cache backend down")),
  get: () => Promise.reject(new Error("cache backend down")),
  isDistributed: true,
  name: "down-cache",
  set: () => Promise.reject(new Error("cache backend down")),
};

const cache = new CacheManager({
  onError: (op, key) => console.log(`Cache ${op} failed open for ${key}`),
  readFailurePolicy: "fail-open",
  store: failingCacheStore,
  writeFailurePolicy: "fail-open",
});

const rlStore = new RedisDistributedRateLimitStore({ manager: redis });
const app = createApp({ observability: false, rateLimit: false });

app.get("/catalog", async (ctx) => {
  const data = await cache.getOrSet("home", () => ({ status: "origin-fallback" }));
  return ctx.json(data);
});

app.get(
  "/protected",
  { middleware: [rateLimit({ failureMode: "fail-closed", maxRequests: 10, store: rlStore })] },
  (ctx) => ctx.json({ ok: true }),
);

await withTestServer(app, async ({ client: http }) => {
  client.simulateDisconnect("Redis link severed");
  const cat = await http.get("/catalog");
  const prot = await http.get("/protected");
  console.log("Cache fallback status:", cat.statusCode, "Rate-limit fail-closed:", prot.statusCode);
});

await redis.close();
```

## 4. Production Notes

- Always bound `connectTimeoutMs`, `commandTimeoutMs`, `maxReconnectAttempts`, and `shutdownTimeoutMs` so disconnected backends cannot stall graceful shutdown.
