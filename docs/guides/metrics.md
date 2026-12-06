# Metrics

## 1. What It Does

`@rovixjs/observability` provides bounded-cardinality `Counter`, `UpDownCounter` (`Gauge`), and `Histogram` primitives (`MetricsRegistry`), built-in HTTP server metrics, `createInfrastructureMetrics` for Redis/Cache/RateLimit/Auth events, Prometheus text exposition (`/metrics`), and `PeriodicMetricReader` + `OtlpHttpMetricExporter`.

## 2. When to Use It

Use metrics to monitor request throughput, latency percentiles, error rates, cache hit ratios, Redis health/latency, rate-limit rejections, and refresh-token reuse detections.

## 3. Installation

```bash
pnpm add @rovixjs/observability
```

## 4. Complete Example

**File:** `src/metrics-example.ts`

```ts
import type { HttpRequest } from "@rovixjs/http";
import { createApp } from "@rovixjs/node";
import {
  createInfrastructureMetrics,
  createObservabilityManager,
  createPrometheusMetricsHandler,
  observability,
} from "@rovixjs/observability";
import { withTestServer } from "@rovixjs/testing";

const manager = createObservabilityManager({
  maxMetricCardinality: 500,
  serviceName: "auth-gateway",
});
const infra = createInfrastructureMetrics(manager.metrics);

const app = createApp({
  observability: observability<{ readonly request: HttpRequest }>(manager),
  rateLimit: false,
});

app.get("/demo", (ctx) => {
  infra.recordCacheHit("sessions", "auth");
  infra.recordRedisOperation("get", 1.2, "ok");
  return ctx.json({ ok: true });
});

app.get("/metrics", createPrometheusMetricsHandler(manager.metrics));

await withTestServer(app, async ({ client }) => {
  await client.get("/demo");
  const res = await client.get("/metrics");
  console.log(res.text().split("\n").slice(0, 10).join("\n"));
});

await manager.shutdown();
```

## 5. Cardinality, Security & Production Notes

- **Cardinality protection**: Never pass raw user IDs, emails, session IDs, tokens, or raw URLs as metric labels. `MetricsRegistry` collapses excess unique series above `maxCardinality` into `{ overflow: "true" }`.
- **Endpoint security**: Restrict `/metrics` to internal networks, mTLS, or bearer authentication in production so internal operational counters are not exposed publicly.
