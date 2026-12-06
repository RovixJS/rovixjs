# Logging and Observability

## 1. Introduction

Production services rely on three correlated telemetry signals: **structured JSON logs** (`@rovixjs/logger-pino`), **W3C distributed traces** (`traceparent` / spans), and **Prometheus-ready metrics** (`@rovixjs/observability`). Both packages work with zero reflection and integrate with strict secret redaction so passwords, cookies, and authorization tokens never leak into log streams or trace attributes (`ADR-035`).

---

## 2. Core Concepts

- **Order Matters in Middleware**: Mount `observability()` **before** `requestLogger()` so `observability()` extracts/generates the W3C `traceId` and `spanId` before `requestLogger()` creates its child logger bound to `{ reqId, traceId, spanId }`.
- **Typed Context Accessors**: Because `RouteContext` stays dependency-free, `ctx.span` and `ctx.logger` are typed `unknown` on bare router types. Use **`getActiveSpan(ctx)`** (from `@rovixjs/observability`) and **`getRequestLogger(ctx)`** (from `@rovixjs/logger-pino`) for full TypeScript autocomplete without unsafe casts.
- **Cardinality Guards**: Built-in HTTP metrics automatically record `http.route` (route pattern such as `/orders/:id`, or `"UNMATCHED"`), preventing dynamic IDs from blowing up metric memory.

---

## 3. Quick Start

**File:** `src/observability-quickstart.ts`

```ts
import type { HttpRequest } from "@rovixjs/http";
import { createLogger, getRequestLogger, requestLogger } from "@rovixjs/logger-pino";
import { createApplication } from "@rovixjs/node";
import {
  InMemorySpanExporter,
  createObservabilityManager,
  createPrometheusMetricsHandler,
  getActiveSpan,
  observability,
} from "@rovixjs/observability";

const spanExporter = new InMemorySpanExporter();
const obsManager = createObservabilityManager({
  serviceName: "orders-service",
  spanExporters: [spanExporter],
});

const logger = createLogger({ level: "info", name: "orders-service" });

const app = createApplication({
  observability: observability<{ readonly request: HttpRequest }>(obsManager),
});

app.use(requestLogger({ logger }));

app.get("/orders/:id", (ctx) => {
  const span = getActiveSpan(ctx);
  span?.setAttribute("order.id", ctx.getParam("id") ?? "unknown");

  const log = getRequestLogger(ctx);
  log.info({ orderId: ctx.getParam("id") }, "Fetched order");

  return ctx.json({ id: ctx.getParam("id"), traceId: span?.spanContext.traceId });
});

app.get("/metrics", createPrometheusMetricsHandler(obsManager.metrics));

const addr = await app.listen(0, "127.0.0.1");
const baseUrl = `http://${addr.host}:${String(addr.port)}`;

const orderRes = await fetch(`${baseUrl}/orders/ord-7`);
const metricsRes = await fetch(`${baseUrl}/metrics`);

console.log("traceparent header:", orderRes.headers.get("traceparent"));
console.log("Order JSON:", await orderRes.json());
console.log("Exported spans:", spanExporter.getFinishedSpans().length);
console.log("Metrics sample:\n" + (await metricsRes.text()).split("\n").slice(0, 6).join("\n"));

await app.shutdown();
```

---

## 4. Function & Class Reference

### `@rovixjs/logger-pino`

- **`createLogger(options?)`**: Creates a Pino-backed `Logger` (`trace`, `debug`, `info`, `warn`, `error`, `fatal`, `child()`, `flush()`, `asCoreLogger()`). Enables deep path redaction by default (`DEFAULT_REDACT_PATHS`, censor `"[REDACTED]"`).
- **`requestLogger(options?)`**: Middleware generating or propagating `x-request-id`, binding a child logger with `{ reqId, traceId, spanId }`, logging completion/error duration, and storing the logger in a `WeakMap`.
- **`getRequestLogger(ctx)` / `hasRequestLogger(ctx)`**: Reads the typed `Logger` attached to `ctx`. Throws if `requestLogger` has not run.
- **`createLoggingFeature(options?)`**: Registers `getLoggerToken(name)` / `LOGGER_TOKEN` (`singleton`) and `REQUEST_LOGGER_TOKEN` (`request`) inside a Core feature with shutdown `flush()` cleanup (call `.asCoreLogger()` on the `Logger` from `createLogger()` when passing a logger to `ApplicationOptions.logger` or `createHttpErrorHandler`).
- **`redactSecrets(text)` / `frameworkErrorSerializer` / `requestSerializer` / `responseSerializer`**: Sanitize sensitive URLs, headers, cookies, and error strings.

### `@rovixjs/observability`

- **`createObservabilityManager(options?)`**: Initializes `{ tracer, metrics, forceFlush(), shutdown() }`. Uses `ParentBasedSampler` when `serviceName` is set (`ALWAYS_ON` otherwise) and attaches an `InMemorySpanExporter` when no custom exporters/processors are provided.
- **`observability(optionsOrManager?)`**: Request middleware managing W3C `traceparent` / `tracestate` propagation, server spans, AsyncLocalStorage scope, and OpenTelemetry HTTP metrics (`http.server.request.count`, `http.server.request.duration`, `http.server.active_requests`, `http.server.errors.count`). Under TypeScript `exactOptionalPropertyTypes: true`, parameterize `observability<{ readonly request: HttpRequest }>(...)` when assigning to `createApplication({ observability })` (as shown above).
- **`getActiveSpan(ctx)` / `getTraceContext(ctx)` / `getMetricsRegistry(ctx)`**: WeakMap-safe typed accessors on `RouteContext`.
- **`Tracer` (`startSpan`, `startActiveSpan`)** & **`SpanImpl` (`setAttribute`, `setStatus`, `recordException`, `addEvent`, `end`)**: Low-level manual span instrumentation.
- **`MetricsRegistry` (`createCounter`, `createGauge`, `createHistogram`, `getMetrics`, `flush`, `reset`)** & **`createPrometheusMetricsHandler(registry)`**: Zero-dependency metrics collection and Prometheus text exposition.
- **`enableAsyncLocalStorage()` / `getCurrentSpan()` / `runWithSpan()`**: Propagates active span context across nested async service calls without explicitly threading `ctx`.
- **`InMemorySpanExporter` / `InMemoryMetricExporter` / `ConsoleSpanExporter` / `ConsoleMetricExporter`**: Built-in exporters for testing and console debugging.

---

## 5. Practical Example: Propagating Spans Across Nested Async Service Calls

**File:** `src/tracing-als.ts`

```ts
import {
  InMemorySpanExporter,
  SpanStatusCode,
  Tracer,
  enableAsyncLocalStorage,
  getCurrentSpan,
  runWithSpan,
} from "@rovixjs/observability";
import { SimpleSpanProcessor } from "@rovixjs/observability";

enableAsyncLocalStorage();
const exporter = new InMemorySpanExporter();
const tracer = new Tracer("payments", "1.0.0", {
  processors: [new SimpleSpanProcessor(exporter)],
});

async function chargeCard(amount: number): Promise<string> {
  const active = getCurrentSpan();
  active?.addEvent("card.authorized", { amount });
  return "tx_9001";
}

const rootSpan = tracer.startSpan("checkout.execute");
try {
  const txId = await runWithSpan(rootSpan, () => chargeCard(49.5));
  rootSpan.setAttribute("transaction.id", txId);
  rootSpan.setStatus({ code: SpanStatusCode.OK });
} finally {
  rootSpan.end();
}

console.log("Span events:", exporter.getFinishedSpans()[0]?.events.length);
```

---

## 6. Hands-on Practice

### Exercise 1 (Beginner): Secret Redaction on Logs & Trace Attributes

- **Objective**: Verify passwords and tokens are masked automatically in URLs and logs.
- **Requirements**: Call `sanitizeUrl("/login?username=ada&password=secret123&token=abc")` and `redactSecrets("Authorization: Bearer top-secret")` and verify `"secret123"`, `"abc"`, and `"top-secret"` never appear in outputs.

### Exercise 2 (Intermediate): Custom Business Metric + Prometheus Output

- **Objective**: Record a domain counter in `MetricsRegistry` and scrape it in Prometheus format.
- **Requirements**: Create `const registry = new MetricsRegistry()`, register counter `"orders.created"`, increment by `3` with label `{ tier: "pro" }`, format output via `formatPrometheus(registry.getMetrics())`, and confirm `orders_created{tier="pro"} 3` appears.

<details>
<summary>Solutions for Exercises 1 and 2</summary>

**Solution 1 (`src/exercises/ex1-redact.ts`):**

```ts
import { redactSecrets } from "@rovixjs/logger-pino";
import { sanitizeUrl } from "@rovixjs/observability";

console.log(sanitizeUrl("/login?username=ada&password=secret123&token=abc"));
console.log(redactSecrets("Authorization: Bearer top-secret"));
```

**Solution 2 (`src/exercises/ex2-custom-metric.ts`):**

```ts
import { MetricsRegistry, formatPrometheus } from "@rovixjs/observability";

const registry = new MetricsRegistry();
const ordersCounter = registry.createCounter("orders.created", {
  description: "Total completed orders",
});

ordersCounter.add(3, { tier: "pro" });
console.log(formatPrometheus(registry.getMetrics()));
```

</details>

---

## 7. Mini Project Tutorial: Monitored Order Checkout API

### 1. Project Objective

Build a mini checkout API wiring `observability()`, `requestLogger()`, DI feature logging/metrics, custom child spans for inventory/payment checks, and a `/metrics` scrape endpoint.

### 2. Complete Source Code

**File:** `src/server.ts`

```ts
import { Writable } from "node:stream";

import type { HttpRequest } from "@rovixjs/http";
import { createLogger, getRequestLogger, requestLogger } from "@rovixjs/logger-pino";
import { BadRequestError, createApplication } from "@rovixjs/node";
import {
  InMemorySpanExporter,
  SpanKind,
  SpanStatusCode,
  createObservabilityManager,
  createPrometheusMetricsHandler,
  getActiveSpan,
  observability,
} from "@rovixjs/observability";

const logLines: string[] = [];
const memoryLogStream = new Writable({
  write(chunk: Buffer, _encoding, callback) {
    logLines.push(chunk.toString("utf8").trim());
    callback();
  },
});

const logger = createLogger({
  destination: memoryLogStream,
  level: "info",
  name: "checkout-api",
});

const spanExporter = new InMemorySpanExporter();
const manager = createObservabilityManager({
  serviceName: "checkout-api",
  spanExporters: [spanExporter],
});
const checkoutCounter = manager.metrics.createCounter("checkout.completed");

const app = createApplication({
  bodyParser: true,
  logger: logger.asCoreLogger(),
  observability: observability<{ readonly request: HttpRequest }>(manager),
});

app.use(requestLogger({ logger }));

app.post("/checkout", async (ctx) => {
  const reqLog = getRequestLogger(ctx);
  const parentSpan = getActiveSpan(ctx);

  const body = await ctx.readJson<{ itemId?: unknown; quantity?: unknown }>();
  if (typeof body?.itemId !== "string" || typeof body.quantity !== "number" || body.quantity <= 0) {
    throw new BadRequestError("itemId and positive quantity are required.");
  }

  const childSpan = manager.tracer.startSpan(
    "inventory.reserve",
    { kind: SpanKind.INTERNAL, attributes: { "item.id": body.itemId, quantity: body.quantity } },
    parentSpan?.spanContext,
  );
  childSpan.setStatus({ code: SpanStatusCode.OK });
  childSpan.end();

  checkoutCounter.add(1, { item: body.itemId });
  reqLog.info({ itemId: body.itemId, quantity: body.quantity }, "Checkout processed");

  return ctx.json(
    { accepted: true, itemId: body.itemId, traceId: parentSpan?.spanContext.traceId },
    201,
  );
});

app.get("/metrics", createPrometheusMetricsHandler(manager.metrics));

const addr = await app.listen(0, "127.0.0.1");
const baseUrl = `http://${addr.host}:${String(addr.port)}`;

try {
  const res = await fetch(`${baseUrl}/checkout`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ itemId: "sku-42", quantity: 2 }),
  });

  console.log("POST /checkout:", res.status, await res.json());
  console.log(
    "Spans recorded:",
    spanExporter.getFinishedSpans().map((s) => s.name),
  );
  console.log("Structured log entry:", logLines.at(-1));
} finally {
  await app.shutdown();
  await manager.shutdown();
}
```

### 3. Common Mistakes

| Symptom                                               | Likely Cause                                                        | Solution                                                                                                |
| :---------------------------------------------------- | :------------------------------------------------------------------ | :------------------------------------------------------------------------------------------------------ |
| `Error: No request-scoped logger found`               | Mounted `requestLogger()` after handler or inside wrong group scope | Mount `app.use(requestLogger({ logger }))` globally before routes.                                      |
| Log entries missing `traceId` / `spanId`              | `requestLogger()` ran **before** `observability()`                  | Pass `observability: observability(manager)` in `createApplication` options so it wraps `app.use(...)`. |
| Type error accessing `ctx.span.setAttribute` directly | `ctx.span` is typed `unknown` on generic `RouteContext`             | Use `getActiveSpan(ctx)` and `getRequestLogger(ctx)`.                                                   |

---

## 4. Related Documentation

- **Architecture Deep Dive**: [Observability & Prometheus Deep Dive](../architecture/observability.md)
- **Distributed Tracing & Metrics**: [Distributed Tracing](./distributed-tracing.md) · [Metrics](./metrics.md) · [OpenTelemetry Overview](./opentelemetry-overview.md) · [Health Checks](./health-checks.md)
- **Package References**: [`logger-pino` README](../../packages/logger-pino/README.md) · [`observability` README](../../packages/observability/README.md) · [`telemetry-opentelemetry` README](../../packages/telemetry-opentelemetry/README.md)
- **Testing Exporters**: [Testing RovixJS Applications](./testing.md)
