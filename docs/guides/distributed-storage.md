# Distributed Storage Architecture

## 1. What It Does

RovixJS separates storage contracts (`RefreshTokenStore`, `SessionStore`, `RevocationStore`, `RateLimitStore`, `CacheStore`, `DistributedKeyValueStore`, `DistributedLockManager`) from runtime implementations so single-instance apps can run without external services while multi-instance production clusters share atomic state over Redis (`@rovixjs/storage-redis`) or PostgreSQL (`@rovixjs/storage-postgres`).

## 2. When to Use It

- Running two or more RovixJS Node.js processes or containers behind a load balancer.
- Requiring atomic single-use refresh-token rotation across instances.
- Sharing server-side sessions, token revocation lists, rate-limit counters, or distributed locks.

## 3. Installation

```bash
# Redis backend (recommended for low-latency ephemeral/TTL workloads)
pnpm add @rovixjs/storage-redis ioredis

# PostgreSQL backend (optional durable SQL storage for auth state)
pnpm add @rovixjs/storage-postgres pg
```

## 4. Required File Structure

```text
my-api/
└── src/
    ├── infrastructure/storage.ts
    └── app.ts
```

## 5. Configuration & Atomicity Guarantees

- **Refresh-token rotation**: Both `RedisRefreshTokenStore` (Lua script) and `PostgresRefreshTokenStore` (`SELECT ... FOR UPDATE` inside `BEGIN`/`COMMIT`) implement `consumeAndRotate` atomically so concurrent refresh calls never produce two active descendants.
- **Distributed locking**: `RedisDistributedLock` uses `SET key token PX ttl NX` with random 128-bit owner tokens and Lua compare-and-delete release.
- **Health checks**: Every storage manager exposes `.ping()` and `.asHealthCheck()` returning `"healthy" | "degraded" | "unavailable"`.

## 6. Complete Functional & Class Examples

**File:** `src/distributed-storage-example.ts`

```ts
import { defineProvider } from "@rovixjs/core";
import { createApp, defineFeature } from "@rovixjs/node";
import {
  REDIS_KV_STORE_TOKEN,
  REDIS_LOCK_MANAGER_TOKEN,
  createInMemoryRedisServer,
  createRedisClient,
  createRedisFeature,
  type DistributedKeyValueStore,
  type DistributedLockManager,
} from "@rovixjs/storage-redis";
import { withTestServer } from "@rovixjs/testing";

class InventoryService {
  static readonly inject = [REDIS_KV_STORE_TOKEN, REDIS_LOCK_MANAGER_TOKEN] as const;
  readonly #kv: DistributedKeyValueStore;
  readonly #locks: DistributedLockManager;

  constructor(kv: DistributedKeyValueStore, locks: DistributedLockManager) {
    this.#kv = kv;
    this.#locks = locks;
  }

  async incrementSku(sku: string): Promise<number> {
    return this.#locks.withLock(`sku:${sku}`, 2000, async () => {
      const current = (await this.#kv.get<number>(`qty:${sku}`)) ?? 0;
      const next = current + 1;
      await this.#kv.set(`qty:${sku}`, next, { ttlMs: 60_000 });
      return next;
    });
  }
}

// Replace `client` with `url: process.env["REDIS_URL"]` in production
const server = createInMemoryRedisServer();
const redisManager = createRedisClient({ client: server.createClient(), keyPrefix: "dist:" });

const inventoryFeature = defineFeature({
  name: "inventory",
  providers: [defineProvider({ provide: InventoryService, useClass: InventoryService })],
  routes(routes, container) {
    routes.post("/inventory/:sku", async (ctx) => {
      const svc = container.get(InventoryService);
      const qty = await svc.incrementSku(ctx.getParam("sku") ?? "default");
      return ctx.json({ qty });
    });
  },
});

const app = createApp({
  features: [createRedisFeature({ manager: redisManager }), inventoryFeature],
  observability: false,
  rateLimit: false,
});

await withTestServer(app, async ({ client }) => {
  const r1 = await client.post("/inventory/book-1");
  const r2 = await client.post("/inventory/book-1");
  console.log("Quantities:", r1.json(), r2.json());
});
```

## 7. Failure, Security & Performance Notes

- **Failure behavior**: Security-critical auth and rate-limit stores fail closed when backends are unreachable; cache reads may opt into `fail-open`.
- **Security**: Connection strings and credentials are redacted via `redactRedisSecrets` / `redactDatabaseError`. Keys are validated against control characters and whitespace.
- **Performance**: Connections/pools are reused at application scope—never opened per HTTP request.
- **Testing & Production**: Use `InMemoryRedisServer` in unit tests and real Redis/PostgreSQL in staging; configure bounded `connectTimeoutMs` and `commandTimeoutMs`.
