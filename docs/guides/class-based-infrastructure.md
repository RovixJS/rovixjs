# Class-Based Infrastructure Integration

## 1. What It Does

RovixJS supports constructor-based dependency injection (`static readonly inject = [...] as const`) across `CacheManager`, `RedisManager`, `PostgresStorageManager`, `HealthCheckRegistry`, `Tracer`, and `MetricsRegistry` without decorators or `reflect-metadata`.

## 2. Complete Class-Based DI Example

**File:** `src/class-infra-example.ts`

```ts
import { CACHE_TOKEN, CacheManager, MemoryCacheStore, createCacheFeature } from "@rovixjs/cache";
import { createApp, defineFeature } from "@rovixjs/node";
import {
  HEALTH_REGISTRY_TOKEN,
  HealthCheckRegistry,
  createLivenessHandler,
  createObservabilityFeature,
  createReadinessHandler,
} from "@rovixjs/observability";
import {
  REDIS_MANAGER_TOKEN,
  RedisManager,
  createInMemoryRedisServer,
  createRedisClient,
  createRedisFeature,
} from "@rovixjs/storage-redis";
import { withTestServer } from "@rovixjs/testing";

class CatalogService {
  static readonly inject = [CACHE_TOKEN, REDIS_MANAGER_TOKEN] as const;
  readonly #cache: CacheManager;
  readonly #redis: RedisManager;

  constructor(cache: CacheManager, redis: RedisManager) {
    this.#cache = cache;
    this.#redis = redis;
  }

  async getStatus() {
    const cached = await this.#cache.getOrSet("status", () => ({ version: 1 }));
    const redisHealth = await this.#redis.ping();
    return { cached, redis: redisHealth.status };
  }
}

const server = createInMemoryRedisServer();
const redisManager = createRedisClient({ client: server.createClient() });
const healthRegistry = new HealthCheckRegistry();
healthRegistry.register(redisManager.asHealthCheck());

const apiFeature = defineFeature({
  name: "catalog-api",
  providers: [CatalogService],
  routes(routes, container) {
    const svc = container.get(CatalogService);
    const health = container.get(HEALTH_REGISTRY_TOKEN);
    routes.get("/status", async (ctx) => ctx.json(await svc.getStatus()));
    routes.get("/health/live", createLivenessHandler(health));
    routes.get("/health/ready", createReadinessHandler(health));
  },
});

const app = createApp({
  features: [
    createObservabilityFeature({ healthRegistry }),
    createRedisFeature({ manager: redisManager }),
    createCacheFeature({ store: new MemoryCacheStore({ cleanupIntervalMs: 0 }) }),
    apiFeature,
  ],
  observability: false,
  rateLimit: false,
});

await withTestServer(app, async ({ client }) => {
  const statusRes = await client.get("/status");
  const readyRes = await client.get("/health/ready");
  console.log("Status:", statusRes.json(), "Ready:", readyRes.statusCode);
});
```
