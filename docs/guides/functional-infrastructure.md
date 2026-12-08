# Functional Infrastructure Integration

## 1. What It Does

Functional composition wires `createRedisClient`, `createCache`, `createObservabilityManager`, `createHealthRegistry`, and route handlers directly with explicit factory functions and zero decorators.

## 2. Complete Functional Example

**File:** `src/functional-infra-example.ts`

```ts
import type { HttpRequest } from "@rovixjs/http";
import { createCache, MemoryCacheStore, httpCache } from "@rovixjs/cache";
import { createApp } from "@rovixjs/node";
import {
  createHealthCheck,
  createHealthRegistry,
  createLivenessHandler,
  createObservabilityManager,
  createPrometheusMetricsHandler,
  createReadinessHandler,
  observability,
} from "@rovixjs/observability";
import { withTestServer } from "@rovixjs/testing";

const cache = createCache({
  defaultTtl: 60,
  store: new MemoryCacheStore({ cleanupIntervalMs: 0 }),
});
const obs = createObservabilityManager({ serviceName: "functional-infra" });
const health = createHealthRegistry();
health.register(createHealthCheck("cache", () => cache.ping()));

const app = createApp({
  observability: observability<{ readonly request: HttpRequest }>(obs),
  rateLimit: false,
});

app.get("/health/live", createLivenessHandler(health));
app.get("/health/ready", createReadinessHandler(health));
app.get("/metrics", createPrometheusMetricsHandler(obs.metrics));
app.get("/feed", { middleware: [httpCache({ cache, ttlSeconds: 30 })] }, (ctx) =>
  ctx.json({ items: ["a", "b"] }),
);

await withTestServer(app, async ({ client }) => {
  const feed = await client.get("/feed");
  const ready = await client.get("/health/ready");
  console.log("Feed:", feed.statusCode, feed.headers["x-cache"], "Ready:", ready.statusCode);
});

await obs.shutdown();
await cache.dispose();
```
