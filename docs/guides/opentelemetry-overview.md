# OpenTelemetry Overview

## 1. What It Does

RovixJS supports OpenTelemetry telemetry through two complementary layers:

1. **Zero-dependency `@rovixjs/observability`**: Built-in W3C Trace Context (`traceparent`/`tracestate`), `Tracer`, `BatchSpanProcessor`, `MetricsRegistry`, `PeriodicMetricReader`, Prometheus exposition, and OTLP/HTTP JSON exporters (`OtlpHttpSpanExporter`, `OtlpHttpMetricExporter`).
2. **Optional `@rovixjs/telemetry-opentelemetry`**: Connects RovixJS directly to `@opentelemetry/api` `TracerProvider` and `MeterProvider` instances with automatic secret redaction and duplicate-span prevention.

## 2. When to Use It

- Use `@rovixjs/observability` when you want zero third-party telemetry dependencies with OTLP/HTTP or Prometheus export.
- Add `@rovixjs/telemetry-opentelemetry` when integrating into an application that already configures `@opentelemetry/sdk-node` and `@opentelemetry/api`.

## 3. Installation

```bash
# Built-in zero-dependency observability + OTLP/HTTP JSON
pnpm add @rovixjs/observability

# Optional @opentelemetry/api bridge
pnpm add @rovixjs/telemetry-opentelemetry @opentelemetry/api
```

## 4. Complete Example

**File:** `src/otel-overview-example.ts`

```ts
import { createApp } from "@rovixjs/node";
import {
  BatchSpanProcessor,
  InMemorySpanExporter,
  createObservabilityManager,
  observability,
} from "@rovixjs/observability";
import { withTestServer } from "@rovixjs/testing";
import type { HttpRequest } from "@rovixjs/http";

const exporter = new InMemorySpanExporter();
const manager = createObservabilityManager({
  serviceName: "checkout-api",
  spanProcessors: [new BatchSpanProcessor(exporter, { scheduledDelayMillis: 1000 })],
});

const app = createApp({
  observability: observability<{ readonly request: HttpRequest }>(manager),
  rateLimit: false,
});

app.get("/checkout/:orderId", (ctx) => ctx.json({ orderId: ctx.getParam("orderId") }));

await withTestServer(app, async ({ client }) => {
  const res = await client.get("/checkout/ord-99");
  await manager.forceFlush();
  console.log("Traceparent:", res.headers["traceparent"]);
  console.log("Finished spans:", exporter.getFinishedSpans().length);
});

await manager.shutdown();
```

## 5. Privacy, Failure & Performance Notes

- **Sensitive data protection**: `Authorization`, `Cookie`, `Set-Cookie`, passwords, tokens, session IDs, and query secrets are redacted before export via `sanitizeSpanAttributes` and `redactSecretsInString`.
- **Collector optional**: If no collector is running, OTLP exporters invoke `onError` and never crash request processing.
- **Duplicate span avoidance**: `openTelemetry({ avoidDuplicateHttpSpans: true })` detects active upstream OTel spans and enriches them rather than duplicating root spans.
