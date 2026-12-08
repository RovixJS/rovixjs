# `@rovixjs/telemetry-opentelemetry`

Optional `@opentelemetry/api` tracing and metrics integration for **RovixJS** featuring secret redaction, bounded-cardinality HTTP metrics, duplicate-span avoidance, W3C context propagation, and a `SpanExporter` bridge.

---

## Installation

```bash
pnpm add @rovixjs/telemetry-opentelemetry @opentelemetry/api
```

---

## Quick Start

**File:** `src/otel-quickstart.ts`

```ts
import { createApp } from "@rovixjs/node";
import { createOtelTelemetry, openTelemetry } from "@rovixjs/telemetry-opentelemetry";
import { withTestServer } from "@rovixjs/testing";

const otel = createOtelTelemetry({
  enabled: false, // Enable when @opentelemetry/api SDK providers are configured
  serviceName: "orders-api",
});

const app = createApp({
  middleware: [openTelemetry(otel)],
  observability: false,
  rateLimit: false,
});

app.get("/orders/:id", (ctx) => ctx.json({ id: ctx.getParam("id") }));

await withTestServer(app, async ({ client }) => {
  const res = await client.get("/orders/12");
  console.log("Response:", res.statusCode, res.json());
});
```

---

## Exported API Summary

- **Middleware & Manager**: `openTelemetry`, `OtelTelemetryManager`, `createOtelTelemetry`, `createOtelTelemetryFeature`, `OTEL_TELEMETRY_TOKEN`, `loadOtelApi`.
- **Span Bridge**: `OtelSpanBridgeExporter`.
- **Errors**: `OtelTelemetryError`, `OtelConfigurationError`.

---

## Full Guides

- [OpenTelemetry Overview](../../docs/guides/opentelemetry-overview.md)
- [Distributed Tracing](../../docs/guides/distributed-tracing.md)
- [Metrics](../../docs/guides/metrics.md)
