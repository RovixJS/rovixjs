# @rovixjs-internal/observability

Lightweight, high-performance observability foundation for RovixJS:

- Distributed tracing compatible with W3C Trace Context (`traceparent`, `tracestate`) and OpenTelemetry standards
- Low-overhead metrics foundation (Counter, UpDownCounter/Gauge, Histogram)
- Prometheus exposition text format
- Automatic correlation with `@rovixjs-internal/logger-pino`
- Cardinality and sensitive data protections
- Zero third-party runtime dependencies

## Installation

Internal package linked via workspace:

```json
{
  "dependencies": {
    "@rovixjs-internal/observability": "workspace:*"
  }
}
```

## Quick Start

```ts
import { createApplication } from "@rovixjs-internal/node";
import { observability } from "@rovixjs-internal/observability";

const app = createApplication({
  observability: true,
});

app.get("/users/:id", (ctx) => {
  return ctx.json({ id: ctx.params.id });
});

await app.listen(3000);
```
