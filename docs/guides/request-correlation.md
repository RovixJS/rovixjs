# Request Correlation

## 1. What It Does

Combining `@rovixjs/observability` (`observability()`) with `@rovixjs/logger-pino` (`requestLogger()`) binds a unique request ID (`reqId`), W3C `traceId`, and `spanId` onto a request-scoped Pino child logger stored in a `WeakMap`—without mutable global request state.

## 2. When to Use It

Mount `observability()` before `requestLogger()` on every production HTTP application so every log line, trace span, and RFC 7807 error response can be correlated.

## 3. Installation

```bash
pnpm add @rovixjs/logger-pino @rovixjs/observability pino
```

## 4. Complete Example

**File:** `src/request-correlation-example.ts`

```ts
import { Writable } from "node:stream";

import type { HttpRequest } from "@rovixjs/http";
import { createLogger, getRequestLogger, requestLogger } from "@rovixjs/logger-pino";
import { createApp } from "@rovixjs/node";
import { createObservabilityManager, getActiveSpan, observability } from "@rovixjs/observability";
import { withTestServer } from "@rovixjs/testing";

const entries: Array<Record<string, unknown>> = [];
const destination = new Writable({
  write(chunk, _enc, cb) {
    for (const line of chunk.toString("utf8").split("\n")) {
      if (line.trim()) entries.push(JSON.parse(line) as Record<string, unknown>);
    }
    cb();
  },
});

const logger = createLogger({ destination, name: "orders" });
const obs = createObservabilityManager({ serviceName: "orders" });

const app = createApp({
  logger: logger.asCoreLogger(),
  middleware: [requestLogger({ logger })],
  observability: observability<{ readonly request: HttpRequest }>(obs),
  rateLimit: false,
});

app.get("/orders/:id", (ctx) => {
  const log = getRequestLogger(ctx);
  const span = getActiveSpan(ctx);
  log.info({ orderId: ctx.getParam("id") }, "Order loaded");
  return ctx.json({ traceId: span?.spanContext.traceId });
});

await withTestServer(app, async ({ client }) => {
  await client.get("/orders/99", {
    headers: {
      traceparent: "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
      "x-request-id": "req-corr-1",
    },
  });
  console.log("Correlated log entries:", entries.filter((e) => e["reqId"] === "req-corr-1").length);
});

await obs.shutdown();
```

## 5. Security & Performance Notes

- **Secret redaction**: `DEFAULT_REDACT_PATHS` masks `authorization`, `cookie`, `password`, `refreshToken`, `sessionId`, `redisUrl`, and `databaseUrl` automatically.
- **No mutable globals**: Correlation state lives in request-scoped `WeakMap` entries or opt-in `AsyncLocalStorage`.
