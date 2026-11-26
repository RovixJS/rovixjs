# `@rovixjs-internal/logger-pino`

Official structured **Pino** logging integration for **RovixJS**: child loggers per request, W3C `traceId`/`spanId` correlation, framework error serializers, deep path secret redaction, and graceful log flushing on shutdown.

---

## Quick Start

**File:** `src/logger-quickstart.ts`

```ts
import { Writable } from "node:stream";

import { createLogger, getRequestLogger, requestLogger } from "@rovixjs-internal/logger-pino";
import { createApplication } from "@rovixjs-internal/node";

const entries: string[] = [];
const destination = new Writable({
  write(chunk: Buffer, _enc, cb) {
    entries.push(chunk.toString("utf8").trim());
    cb();
  },
});

const logger = createLogger({
  destination,
  level: "info",
  name: "quickstart-api",
});

const app = createApplication({ logger: logger.asCoreLogger() });
app.use(requestLogger({ logger }));

app.get("/users/:id", (ctx) => {
  const reqLog = getRequestLogger(ctx);
  reqLog.info({ userId: ctx.getParam("id"), authorization: "Bearer should-redact" }, "User read");
  return ctx.json({ id: ctx.getParam("id") });
});

const addr = await app.listen(0, "127.0.0.1");
await fetch(`http://${addr.host}:${String(addr.port)}/users/42`);
await app.shutdown();
await logger.flush();

console.log("Captured log records:", entries.length);
console.log("Last entry:", entries.at(-1));
```

---

## Exported API Summary

- **Logger Factory**: `createLogger(options?)` returning `Logger` (`trace`, `debug`, `info`, `warn`, `error`, `fatal`, `child()`, `flush()`, `asCoreLogger()`).
- **Request Middleware & Accessors**: `requestLogger(options?)`, `getRequestLogger(ctx)`, `hasRequestLogger(ctx)`, `setRequestLogger(ctx, logger)`.
- **DI Feature**: `createLoggingFeature(options?)` + tokens `LOGGER_TOKEN`, `REQUEST_LOGGER_TOKEN`, `getLoggerToken(name?)`.
- **Redaction & Serializers**: `DEFAULT_CENSOR`, `DEFAULT_REDACT_PATHS`, `resolveRedaction`, `redactSecrets`, `createErrorSerializer`, `frameworkErrorSerializer`, `requestSerializer`, `responseSerializer`.

---

## Hands-on Practice

1. **Beginner**: Call `redactSecrets("postgres://user:my-pass@host/db authorization=Bearer tok")` and confirm secrets become `"[REDACTED]"`.
2. **Intermediate**: Register `createLoggingFeature({ options: { level: "debug" } })` in an application's `features` array, resolve `LOGGER_TOKEN`, and confirm `logger.flush()` executes cleanly during `app.shutdown()`.

<details>
<summary>Practice Solution</summary>

```ts
import { createApplication } from "@rovixjs-internal/core";
import { LOGGER_TOKEN, createLoggingFeature, redactSecrets } from "@rovixjs-internal/logger-pino";

console.log(redactSecrets("Authorization: Bearer topsecret"));

const app = createApplication({
  configuration: { input: {}, validate: (v) => v },
  features: [createLoggingFeature({ options: { level: "debug", name: "worker" } })],
});

await app.initialize();
app.container!.get(LOGGER_TOKEN).info("Worker initialized via DI");
await app.shutdown();
```

</details>

---

## Troubleshooting

| Symptom                                  | Cause                                                  | Solution                                                              |
| :--------------------------------------- | :----------------------------------------------------- | :-------------------------------------------------------------------- |
| `Error: No request-scoped logger found`  | Called `getRequestLogger(ctx)` without `requestLogger` | Mount `app.use(requestLogger({ logger }))` globally before routes.    |
| Missing `traceId` on request log entries | `observability()` mounted after `requestLogger()`      | Pass `observability: observability()` to `createApplication` options. |

---

## Full Guides

- [Logging and Observability Guide](../../docs/guides/logging-and-observability.md)
- [Observability Deep Dive](../../docs/architecture/observability.md)
