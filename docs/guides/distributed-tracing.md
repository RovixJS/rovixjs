# Distributed Tracing

## 1. What It Does

RovixJS extracts and propagates W3C `traceparent` and `tracestate` headers across HTTP requests, links parent-child spans (`traceOperation` and `Tracer.startActiveSpan`), and supports opt-in `AsyncLocalStorage` propagation across nested service, cache, Redis, and database calls.

## 2. When to Use It

Enable distributed tracing to follow request latency and failure causality across multiple RovixJS instances and backing stores.

## 3. Installation

```bash
pnpm add @rovixjs/observability
```

## 4. Complete Functional & Class Example

**File:** `src/distributed-tracing-example.ts`

```ts
import type { HttpRequest } from "@rovixjs/http";
import { createApp } from "@rovixjs/node";
import {
  InMemorySpanExporter,
  createObservabilityManager,
  enableAsyncLocalStorage,
  observability,
  traceOperation,
} from "@rovixjs/observability";
import { withTestServer } from "@rovixjs/testing";

enableAsyncLocalStorage();

const exporter = new InMemorySpanExporter();
const manager = createObservabilityManager({
  serviceName: "catalog-service",
  spanExporters: [exporter],
});

const app = createApp({
  observability: observability<{ readonly request: HttpRequest }>(manager),
  rateLimit: false,
});

app.get("/catalog/:id", async (ctx) => {
  const item = await traceOperation(
    manager.tracer,
    "cache.lookup",
    async (span) => {
      span.setAttribute("cache.hit", false);
      return { id: ctx.getParam("id") };
    },
    { target: ctx },
  );
  return ctx.json(item);
});

await withTestServer(app, async ({ client }) => {
  const res = await client.get("/catalog/7", {
    headers: {
      traceparent: "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
    },
  });
  console.log("Response traceparent:", res.headers["traceparent"]);
  console.log(
    "Spans:",
    exporter.getFinishedSpans().map((s) => ({ name: s.name, parent: s.parentSpanId })),
  );
});

await manager.shutdown();
```

## 5. Failure, Security & Performance Notes

- **Invalid headers**: Malformed `traceparent` headers safely fall back to newly generated root trace IDs without throwing.
- **Hot-path overhead**: Avoid creating spans inside tight loops; instrument coarse I/O boundaries (HTTP, Redis, DB, Cache).
- **Redaction**: Exception messages and span attributes are scrubbed via `redactSecretsInString`.
