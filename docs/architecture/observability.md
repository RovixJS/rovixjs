# Observability, Distributed Tracing & Metrics in RovixJS

Observability enables developers and operators to understand the internal state of a system based on its external outputs. In distributed backend systems and high-throughput microservices, answering questions like _"Why did this request take 300ms?"_, _"Which downstream service failed?"_, or _"How is application throughput trending under load?"_ requires a cohesive telemetry foundation.

RovixJS delivers a unified, zero-dependency, OpenTelemetry- and W3C-compatible observability foundation through `@rovixjs-internal/observability`, tightly integrated with the framework's HTTP request lifecycle, DI system, and `@rovixjs-internal/logger-pino`.

---

## 1. The Three Pillars of Observability

Observability in modern applications is built on three complementary signals:

```text
┌────────────────────────────────────────────────────────────────────────┐
│                        TELEMETRY TRIAD                                 │
├──────────────────┬─────────────────────────────┬───────────────────────┤
│ Logs             │ Traces                      │ Metrics               │
│ (Events)         │ (Context & Flow)            │ (Aggregates)          │
├──────────────────┼─────────────────────────────┼───────────────────────┤
│ What happened?   │ Where and how long?         │ How much / how fast?  │
│ Discrete events  │ Causality graph             │ Numeric aggregates    │
│ Rich detail/msg  │ Spans, parent-child links   │ Counters, histograms  │
│ e.g. "User login │ e.g. HTTP GET /users/:id    │ e.g. req/sec, p99     │
│ succeeded"       │ ├─ middleware:auth (1.2ms)  │ latency (4.8ms)       │
│                  │ └─ db.query:select (3.1ms)  │                       │
└──────────────────┴─────────────────────────────┴───────────────────────┘
```

- **Logs**: High-cardinality textual or structured JSON descriptions of discrete events via `@rovixjs-internal/logger-pino`.
- **Traces**: Visual, timed representations of a request's execution journey across spans sharing a `traceId`.
- **Metrics**: Quantifiable numeric aggregations (`Counter`, `UpDownCounter`/`Gauge`, `Histogram`) exported on demand or via Prometheus text format.

---

## 2. Distributed Tracing in RovixJS

Distributed tracing allows requests traversing distributed microservices to be stitched together into a single cohesive trace.

### W3C Trace Context Standard

RovixJS implements the official [W3C Trace Context](https://www.w3.org/TR/trace-context/) standard for HTTP context propagation via `traceparent` and `tracestate` headers:

$$\text{traceparent: } \underbrace{\text{00}}_{\text{version}}-\underbrace{\text{4bf92f3577b34da6a3ce929d0e0e4736}}_{\text{traceId (16 bytes / 32 hex)}}-\underbrace{\text{00f067aa0ba902b7}}_{\text{parentSpanId (8 bytes / 16 hex)}}-\underbrace{\text{01}}_{\text{traceFlags (01 = sampled)}}$$

When an incoming request arrives:

1. RovixJS parses `traceparent` (`parseTraceParent`). Valid incoming `traceId` and `parentSpanId` preserve distributed causality.
2. Missing, malformed, or all-zero IDs fall back seamlessly to a newly generated root `traceId` and `spanId` without throwing errors.
3. Response headers include `traceparent` (and `tracestate` when provided) for downstream correlation.

### Spans and Span Lifecycles

A `Span` represents an individual timed operation:

**File:** `src/manual-span.ts`

```ts
import { SpanKind, SpanStatusCode, Tracer } from "@rovixjs-internal/observability";

async function processPayment(amount: number): Promise<string> {
  return `paid-${String(amount)}`;
}

const tracer = new Tracer("order-service");

// Start and finish a span manually with strict catch narrowing
const span = tracer.startSpan("payment.charge", {
  kind: SpanKind.CLIENT,
  attributes: { "payment.amount": 99.5 },
});

try {
  await processPayment(99.5);
  span.setStatus({ code: SpanStatusCode.OK });
} catch (error: unknown) {
  span.recordException(error);
  span.setStatus({
    code: SpanStatusCode.ERROR,
    message: error instanceof Error ? error.message : String(error),
  });
  throw error;
} finally {
  span.end(); // Computes durationMs and dispatches to span processors
}

// Or execute within an active span with automatic completion and error capture:
const result = await tracer.startActiveSpan("payment.authorize", async (activeSpan) => {
  activeSpan.setAttribute("payment.amount", 99.5);
  return processPayment(99.5);
});

console.log("Payment result:", result);
```

---

## 3. Metrics Foundation & Prometheus Exposition

RovixJS provides high-performance, low-overhead metrics primitives:

- **Counter**: Monotonically increasing count (`http.server.request.count`, `http.server.errors.count`).
- **UpDownCounter / Gauge**: Current active measurement (`http.server.active_requests`).
- **Histogram**: Latency bucket distribution (`http.server.request.duration` in seconds).

### Built-in HTTP Metrics

| Metric Name                    | Type      | Unit    | Standard Labels                                                  |
| :----------------------------- | :-------- | :------ | :--------------------------------------------------------------- |
| `http.server.request.count`    | Counter   | -       | `http.request.method`, `http.route`, `http.response.status_code` |
| `http.server.request.duration` | Histogram | seconds | `http.request.method`, `http.route`, `http.response.status_code` |
| `http.server.active_requests`  | Gauge     | -       | `http.request.method`                                            |
| `http.server.errors.count`     | Counter   | -       | `http.request.method`, `http.route`, `error.type`                |

### Prometheus Text Exposition

Expose `/metrics` using `createPrometheusMetricsHandler(registry)`:

**File:** `src/prometheus-server.ts`

```ts
import type { HttpRequest } from "@rovixjs-internal/http";
import { createApplication } from "@rovixjs-internal/node";
import {
  createObservabilityManager,
  createPrometheusMetricsHandler,
  observability,
} from "@rovixjs-internal/observability";

const manager = createObservabilityManager({ serviceName: "api-gateway" });
const app = createApplication({
  observability: observability<{ readonly request: HttpRequest }>(manager),
});

app.get("/users/:id", (ctx) => ctx.json({ id: ctx.getParam("id") }));
app.get("/metrics", createPrometheusMetricsHandler(manager.metrics));

const addr = await app.listen(0, "127.0.0.1");
await fetch(`http://${addr.host}:${String(addr.port)}/users/42`);
const scrape = await fetch(`http://${addr.host}:${String(addr.port)}/metrics`);
console.log(await scrape.text());
await app.shutdown();
await manager.shutdown();
```

---

## 4. Log and Trace Correlation (Pino Integration)

When `@rovixjs-internal/observability` (`observability()`) wraps `@rovixjs-internal/logger-pino` (`requestLogger()`), each request logger binds `{ reqId, traceId, spanId }` automatically.

Use the typed `WeakMap` helpers **`getActiveSpan(ctx)`** and **`getRequestLogger(ctx)`** inside handlers so TypeScript knows exact `Span` and `Logger` methods without casting `ctx.span` or `ctx.logger`.

---

## 5. Security & Sensitive Information Protection

1. **Query Parameter Redaction (`DEFAULT_REDACT_QUERY_KEYS`)**: Keys such as `password`, `token`, `secret`, `key`, `apiKey`, `auth`, `authorization`, and `credit_card` mask to `[REDACTED]`.
2. **Header Redaction (`DEFAULT_REDACT_HEADERS`)**: `authorization`, `cookie`, `set-cookie`, `proxy-authorization`, and API key headers are masked cleanly.
3. **Connection String Redaction (`redactSecretsInString`)**: URIs with inline credentials and bearer tokens are scrubbed inside exception events.
4. **Cardinality Protection**: Matched route patterns (`/users/:id`) prevent label explosion, and exceeding `maxCardinality` collapses overflow labels to `overflow="true"`.

---

## 6. End-to-End Example

**File:** `src/end-to-end-observability.ts`

```ts
import type { HttpRequest } from "@rovixjs-internal/http";
import { createLogger, getRequestLogger, requestLogger } from "@rovixjs-internal/logger-pino";
import { createApplication } from "@rovixjs-internal/node";
import {
  InMemorySpanExporter,
  createObservabilityManager,
  createPrometheusMetricsHandler,
  getActiveSpan,
  observability,
} from "@rovixjs-internal/observability";

const spanExporter = new InMemorySpanExporter();
const manager = createObservabilityManager({
  serviceName: "checkout-api",
  spanExporters: [spanExporter],
});
const logger = createLogger();

const app = createApplication({
  bodyParser: true,
  observability: observability<{ readonly request: HttpRequest }>(manager),
});

app.use(requestLogger({ logger }));

app.post("/checkout", async (ctx) => {
  const span = getActiveSpan(ctx);
  span?.setAttribute("checkout.currency", "USD");

  const body = await ctx.readJson<{ amount?: number }>();
  const reqLog = getRequestLogger(ctx);
  reqLog.info({ amount: body.amount ?? 0 }, "Processing payment");

  return ctx.json({ status: "confirmed", traceId: span?.spanContext.traceId });
});

app.get("/metrics", createPrometheusMetricsHandler(manager.metrics));

const addr = await app.listen(0, "127.0.0.1");
const baseUrl = `http://${addr.host}:${String(addr.port)}`;
const res = await fetch(`${baseUrl}/checkout`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ amount: 42 }),
});
console.log("Response:", res.status, await res.json());
console.log("Recorded spans:", spanExporter.getFinishedSpans().length);

await app.shutdown();
await manager.shutdown();
```

---

## 7. Hands-on Practice & Troubleshooting

1. **Exercise (Beginner)**: Send a request carrying a custom `traceparent` header (`00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01`) and assert the response echoes the same `traceId` (`4bf92f3577b34da6a3ce929d0e0e4736`).
2. **Exercise (Intermediate)**: Use `BatchSpanProcessor` with `InMemorySpanExporter`, trigger three requests, call `await manager.forceFlush()`, and inspect all ended spans.

### Common Mistakes

| Symptom                                    | Cause                                                 | Fix                                                    |
| :----------------------------------------- | :---------------------------------------------------- | :----------------------------------------------------- |
| `getActiveSpan(ctx)` returns `undefined`   | Forgot `observability: observability(manager)` option | Pass `observability(manager)` in `createApplication`.  |
| TS error `'ctx.span' is of type 'unknown'` | Accessed `ctx.span` directly instead of typed helper  | Call `getActiveSpan(ctx)` and `getRequestLogger(ctx)`. |

---

## 8. Related Documentation

- **Practical Learning Guide**: [Logging and Observability Guide](../guides/logging-and-observability.md)
- **Observability Package Reference**: [`@rovixjs-internal/observability` README](../../packages/observability/README.md)
- **Pino Logger Package Reference**: [`@rovixjs-internal/logger-pino` README](../../packages/logger-pino/README.md)
