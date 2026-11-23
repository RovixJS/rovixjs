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

- **Logs**: High-cardinality textual or structured JSON descriptions of discrete events. RovixJS provides official structured logging via `@rovixjs-internal/logger-pino`.
- **Traces**: Visual, timed representations of a request’s execution journey through individual components and network boundaries. A trace is a tree of **spans**, connected by a shared `traceId`.
- **Metrics**: Quantifiable aggregations of performance numbers over time (e.g. rate of requests, latency distribution, memory usage, error counts). Metrics answer trends and trigger alerts.

---

## 2. Distributed Tracing in RovixJS

Distributed tracing allows requests traversing distributed microservices to be stitched together into a single cohesive trace.

### W3C Trace Context Standard

RovixJS implements the official [W3C Trace Context](https://www.w3.org/TR/trace-context/) standard for HTTP context propagation via the `traceparent` and `tracestate` headers:

$$\text{traceparent: } \underbrace{\text{00}}_{\text{version}}-\underbrace{\text{4bf92f3577b34da6a3ce929d0e0e4736}}_{\text{traceId (16 bytes / 32 hex)}}-\underbrace{\text{00f067aa0ba902b7}}_{\text{parentSpanId (8 bytes / 16 hex)}}-\underbrace{\text{01}}_{\text{traceFlags (01 = sampled)}}$$

When an incoming request arrives:

1. RovixJS parses the `traceparent` header. If valid, the incoming `traceId` and `parentSpanId` are preserved as a remote parent.
2. If the header is missing, corrupted, or contains an all-zeros ID, RovixJS automatically generates a pristine root `traceId` and `spanId` without throwing errors.
3. Upon request completion, RovixJS injects the outgoing `traceparent` (and optional `tracestate`) into the HTTP response headers, ensuring seamless propagation across upstream gateways or downstream consumers.

### Spans and Span Lifecycles

A `Span` represents an individual unit of work:

```ts
import { Tracer, SpanKind, SpanStatusCode } from "@rovixjs-internal/observability";

const tracer = new Tracer("order-service");

// Start a span
const span = tracer.startSpan("payment.charge", {
  kind: SpanKind.CLIENT,
  attributes: { "payment.amount": 99.5 },
});

try {
  await processPayment();
  span.setStatus({ code: SpanStatusCode.OK });
} catch (error) {
  span.recordException(error);
  span.setStatus({ code: SpanStatusCode.ERROR, message: error.message });
  throw error;
} finally {
  span.end(); // Computes durationMs and dispatches to span processors
}
```

Or execute within an active span with automatic completion and error capture:

```ts
const result = await tracer.startActiveSpan("payment.charge", async (span) => {
  span.setAttribute("payment.amount", 99.5);
  return await processPayment();
});
```

---

## 3. Metrics Foundation & Prometheus Exposition

RovixJS provides high-performance, low-overhead metrics primitives:

- **Counter**: Monotonically increasing number (e.g. `http.server.request.count`, `http.server.errors.count`).
- **UpDownCounter / Gauge**: Value that can increase or decrease or be set explicitly (e.g. `http.server.active_requests`, `db.pool.active_connections`).
- **Histogram**: Frequency distribution with configurable boundary buckets (e.g. `http.server.request.duration` in seconds). Computes total count, sum, min, max, and bucket counts.

### Built-in HTTP Metrics

When the `observability()` middleware is mounted, RovixJS automatically collects standard OpenTelemetry HTTP server metrics:

| Metric Name                    | Type      | Unit    | Standard Labels                                                  |
| :----------------------------- | :-------- | :------ | :--------------------------------------------------------------- |
| `http.server.request.count`    | Counter   | -       | `http.request.method`, `http.route`, `http.response.status_code` |
| `http.server.request.duration` | Histogram | seconds | `http.request.method`, `http.route`, `http.response.status_code` |
| `http.server.active_requests`  | Gauge     | -       | `http.request.method`                                            |
| `http.server.errors.count`     | Counter   | -       | `http.request.method`, `http.route`, `error.type`                |

### Prometheus Text Exposition

Expose metrics to Prometheus scrapers without third-party dependencies using `createPrometheusMetricsHandler()`:

```ts
import { createApplication } from "@rovixjs-internal/node";
import {
  createObservabilityManager,
  createPrometheusMetricsHandler,
  observability,
} from "@rovixjs-internal/observability";

const manager = createObservabilityManager({ serviceName: "api-gateway" });
const app = createApplication({
  observability: observability(manager),
});

// Prometheus scraping endpoint
app.get("/metrics", createPrometheusMetricsHandler(manager.metrics));

await app.listen(3000);
```

Sample `/metrics` response:

```text
# HELP http_server_request_count Total number of HTTP requests received.
# TYPE http_server_request_count counter
http_server_request_count{http_request_method="GET",http_response_status_code="200",http_route="/users/:id"} 42
# HELP http_server_request_duration Duration of HTTP request processing in seconds.
# TYPE http_server_request_duration histogram
http_server_request_duration_bucket{http_request_method="GET",http_response_status_code="200",http_route="/users/:id",le="0.005"} 15
http_server_request_duration_bucket{http_request_method="GET",http_response_status_code="200",http_route="/users/:id",le="0.01"} 32
http_server_request_duration_bucket{http_request_method="GET",http_response_status_code="200",http_route="/users/:id",le="+Inf"} 42
http_server_request_duration_sum{http_request_method="GET",http_response_status_code="200",http_route="/users/:id"} 0.354
http_server_request_duration_count{http_request_method="GET",http_response_status_code="200",http_route="/users/:id"} 42
```

---

## 4. Log and Trace Correlation (Pino Integration)

Distributed tracing and structured logging are linked when log entries include the active `traceId` and `spanId`.

When `@rovixjs-internal/observability` and `@rovixjs-internal/logger-pino` are both enabled:

1. `observability()` extracts or creates the trace context.
2. `requestLogger()` creates a child logger bound to `{ reqId, traceId, spanId }`.
3. Every log message emitted during request processing automatically includes trace and span correlation:

```json
{
  "level": 30,
  "reqId": "d1c08be2-72cb-4bc1-9c63-63ea81966212",
  "traceId": "4bf92f3577b34da6a3ce929d0e0e4736",
  "spanId": "00f067aa0ba902b7",
  "msg": "Order placed successfully",
  "orderId": "ord_99"
}
```

---

## 5. Security & Sensitive Information Protection

Observability data must never leak confidential user data, passwords, or tokens.

1. **Query Parameter Redaction**: Keys like `password`, `token`, `secret`, `key`, `apiKey`, `auth`, `authorization`, `credit_card` are automatically masked with `[REDACTED]` in `url.query` attributes.
2. **Header Redaction**: `authorization`, `cookie`, `set-cookie`, `proxy-authorization`, and API key headers are masked before recording on spans or diagnostic logs.
3. **Connection String Redaction**: Error messages and stack traces containing database credentials (e.g. `postgresql://user:pass@host/db`) or bearer tokens are automatically sanitized.
4. **Cardinality Protection**: Metric label values are strictly normalized. RovixJS uses matched route patterns (e.g. `/users/:id`) rather than raw URLs (`/users/12345`), preventing unbounded memory usage. Custom metrics that exceed `maxCardinality` route excess entries to a safe `overflow="true"` bucket.

---

## 6. End-to-End Example

```ts
import { createApplication } from "@rovixjs-internal/node";
import { createLogger, requestLogger } from "@rovixjs-internal/logger-pino";
import {
  createObservabilityManager,
  createPrometheusMetricsHandler,
  observability,
  InMemorySpanExporter,
} from "@rovixjs-internal/observability";

// 1. Configure Exporters and Logger
const spanExporter = new InMemorySpanExporter();
const manager = createObservabilityManager({
  serviceName: "checkout-api",
  spanExporters: [spanExporter],
});
const logger = createLogger();

// 2. Initialize Application
const app = createApplication({
  observability: observability(manager),
});

app.use(requestLogger({ logger }));

// 3. Define Route with Trace and Metrics Inspection
app.post("/checkout", async (ctx) => {
  // Access trace context and span directly on ctx
  ctx.span?.setAttribute("checkout.currency", "USD");

  const body = await ctx.readJson<{ amount: number }>();
  ctx.logger?.info({ amount: body.amount }, "Processing payment");

  return ctx.json({ status: "confirmed" });
});

// 4. Prometheus Metrics
app.get("/metrics", createPrometheusMetricsHandler(manager.metrics));

await app.listen(3000);
```
