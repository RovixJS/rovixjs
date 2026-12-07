# `@rovixjs/observability`

Zero-dependency distributed tracing (W3C `traceparent` / `tracestate`), `AsyncLocalStorage` span propagation, metrics (`Counter`, `Gauge`, `Histogram`), Prometheus exposition, and telemetry secret redaction for **RovixJS** (`ADR-035`).

---

## Quick Start

**File:** `src/observability-quickstart.ts`

```ts
import type { HttpRequest } from "@rovixjs/http";
import { createApplication } from "@rovixjs/node";
import {
  InMemorySpanExporter,
  createObservabilityManager,
  createPrometheusMetricsHandler,
  getActiveSpan,
  observability,
} from "@rovixjs/observability";

const spanExporter = new InMemorySpanExporter();
const manager = createObservabilityManager({
  serviceName: "users-service",
  spanExporters: [spanExporter],
});

const app = createApplication({
  observability: observability<{ readonly request: HttpRequest }>(manager),
});

app.get("/users/:id", (ctx) => {
  const span = getActiveSpan(ctx);
  span?.setAttribute("user.id", ctx.getParam("id") ?? "unknown");
  return ctx.json({ id: ctx.getParam("id"), traceId: span?.spanContext.traceId });
});

app.get("/metrics", createPrometheusMetricsHandler(manager.metrics));

const addr = await app.listen(0, "127.0.0.1");
const baseUrl = `http://${addr.host}:${String(addr.port)}`;

const userRes = await fetch(`${baseUrl}/users/42`);
const metricsRes = await fetch(`${baseUrl}/metrics`);

console.log("User:", userRes.status, await userRes.json());
console.log("Spans captured:", spanExporter.getFinishedSpans().length);
console.log("Metrics header:", (await metricsRes.text()).split("\n")[0]);

await app.shutdown();
await manager.shutdown();
```

---

## Exported API Summary

- **Middleware & Manager**: `observability`, `createObservabilityManager`, `attachObservability`, `createObservabilityFeature`, tokens (`OBSERVABILITY_TOKEN`, `TRACER_TOKEN`, `METRICS_TOKEN`, `HEALTH_REGISTRY_TOKEN`, `INFRASTRUCTURE_METRICS_TOKEN`).
- **Tracing & Context**: `Tracer` (`startSpan`, `startActiveSpan`), `SpanImpl`, `traceOperation`, `getActiveSpan`, `getTraceContext`, `getTracer`, `getMetricsRegistry`, `enableAsyncLocalStorage`, `disableAsyncLocalStorage`, `runWithSpan`, `getCurrentSpan`, `getCurrentTraceContext`.
- **Samplers, Processors & Exporters**: `AlwaysOnSampler`, `AlwaysOffSampler`, `ParentBasedSampler`, `TraceIdRatioBasedSampler`, `SimpleSpanProcessor`, `BatchSpanProcessor`, `InMemorySpanExporter`, `ConsoleSpanExporter`, `InMemoryMetricExporter`, `ConsoleMetricExporter`, `OtlpHttpSpanExporter`, `OtlpHttpMetricExporter`, `PeriodicMetricReader`.
- **Metrics, Health & Prometheus**: `MetricsRegistry`, `createInfrastructureMetrics`, `createWorkloadMetrics`, `createJobTelemetryHooks`, `createStreamTelemetryHooks`, `formatPrometheus`, `createPrometheusMetricsHandler`, `HealthCheckRegistry`, `createHealthRegistry`, `createHealthCheck`, `createLivenessHandler`, `createReadinessHandler`.
- **W3C & Redaction**: `parseTraceParent`, `parseTraceState`, `serializeTraceParent`, `createRootTraceContext`, `sanitizeUrl`, `sanitizeHeaders`, `sanitizeQueryString`, `sanitizeSpanAttributes`, `redactSecretsInString`.

---

## Hands-on Practice

1. **Beginner**: Parse `"00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01"` with `parseTraceParent` and confirm `traceId`, `spanId`, and `sampled === true`.
2. **Intermediate**: Record a latency measurement via `manager.metrics.createHistogram("db.query.seconds").record(0.012, { table: "users" })` and inspect `formatPrometheus(manager.metrics.getMetrics())`.

<details>
<summary>Practice Solution</summary>

```ts
import { MetricsRegistry, formatPrometheus, parseTraceParent } from "@rovixjs/observability";

console.log(parseTraceParent("00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01"));

const metrics = new MetricsRegistry();
metrics.createHistogram("db.query.seconds").record(0.012, { table: "users" });
console.log(formatPrometheus(metrics.getMetrics()));
```

</details>

---

## Troubleshooting

| Symptom                                                | Cause                                                       | Solution                                                                            |
| :----------------------------------------------------- | :---------------------------------------------------------- | :---------------------------------------------------------------------------------- |
| Passing `observability: true` fails TypeScript         | `NodeHttpApplicationOptions.observability` takes middleware | Pass `observability: observability()` or `observability(manager)`.                  |
| `getCurrentSpan()` returns `undefined` outside handler | AsyncLocalStorage disabled globally by default              | Call `enableAsyncLocalStorage()` or run inside `observability()` / `runWithSpan()`. |

---

## Full Guides

- [Logging and Observability Guide](../../docs/guides/logging-and-observability.md)
- [Health Checks Guide](../../docs/guides/health-checks.md)
- [Metrics Guide](../../docs/guides/metrics.md)
- [Observability, Distributed Tracing & Metrics Deep Dive](../../docs/architecture/observability.md)
