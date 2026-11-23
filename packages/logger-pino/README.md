# @rovixjs-internal/logger-pino

Official Pino logging integration for RovixJS.

Provides high-performance structured JSON logging, framework-aware error serialization, request-scoped child loggers with correlation IDs, deep secret redaction, and seamless integration with the RovixJS application lifecycle.

---

## Features

- **Pino Performance**: Leverages Pino's ultra-low overhead JSON streaming engine.
- **Framework-Aware**: Out-of-the-box serialization for `RovixError`, `HttpError`, `ValidationError`, and application diagnostics.
- **Request-Scoped Logging**: Automatic request ID generation/propagation, child loggers, and request completion metrics (method, URL, status code, duration).
- **Strict Secret Redaction**: Automatic defense-in-depth sanitization of passwords, API keys, bearer tokens, cookies, database URLs, and connection strings in logs, error messages, and stack traces.
- **Lifecycle Integration**: Directly implements `CoreLogger` to capture RovixJS application initialization, rollback, and shutdown events.
- **Dependency Injection**: First-class support for `LOGGER_TOKEN` and `REQUEST_LOGGER_TOKEN` in RovixJS features and services.

---

## Installation

```bash
pnpm add @rovixjs-internal/logger-pino
# Pino peer dependency:
pnpm add pino
# Optional development prettifier:
pnpm add -D pino-pretty
```

---

## Quick Start

### Basic Standalone Usage

```typescript
import { createLogger } from "@rovixjs-internal/logger-pino";

const logger = createLogger({
  level: "info",
});

logger.info("Application starting...");
logger.info({ port: 3000, env: "production" }, "Server listening");
```

---

## Application Lifecycle Integration

The `Logger` instance returned by `createLogger()` directly implements RovixJS's `CoreLogger`. Passing it to `createApplication` or `createNodeHttpApplication` captures all lifecycle state transitions, resource registrations, and rollback events automatically:

```typescript
import { createNodeHttpApplication } from "@rovixjs-internal/node";
import { createRouter } from "@rovixjs-internal/router";
import { createLogger, createLoggingFeature } from "@rovixjs-internal/logger-pino";

const logger = createLogger({
  level: process.env.NODE_ENV === "production" ? "info" : "debug",
});

const router = createRouter((routes) => {
  routes.get("/healthz", () => ({ statusCode: 200, body: "ok" }));
});

const app = createNodeHttpApplication({
  configuration: { input: {}, validate: (v) => v },
  handler: router.handle,
  http: { host: "127.0.0.1", port: 3000 },
  logger, // Automatically receives core lifecycle events
  features: [
    createLoggingFeature({ logger }), // Injects logger into DI & flushes on shutdown
  ],
});

await app.initialize();
// Logs: {"level":30,"event":"core.lifecycle.initialization.started","state":"initializing"}
// Logs: {"level":30,"event":"core.lifecycle.initialization.ready","state":"ready"}

await app.shutdown();
// Logs: {"level":30,"event":"core.lifecycle.shutdown.started","state":"shuttingDown"}
// Logs: {"level":30,"event":"core.lifecycle.shutdown.stopped","state":"stopped"}
```

---

## Request Logging & Correlation IDs

The `requestLogger` middleware generates or extracts request correlation IDs, attaches a request-scoped child logger to the context, and logs request completion with method, path, status code, and duration in milliseconds.

```typescript
import { createRouter } from "@rovixjs-internal/router";
import { createLogger, requestLogger, getRequestLogger } from "@rovixjs-internal/logger-pino";
import type { NodeHttpRequest } from "@rovixjs-internal/node";

const logger = createLogger();

const router = createRouter<NodeHttpRequest>((routes) => {
  // Apply request logging middleware to all routes
  routes.use(requestLogger({ logger }));

  routes.get("/users/:id", (context) => {
    // Access request-scoped child logger (includes reqId binding)
    const reqLogger = getRequestLogger(context);
    reqLogger.info({ userId: context.params["id"] }, "Fetching user record");

    return {
      statusCode: 200,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: context.params["id"], name: "Ada Lovelace" }),
    };
  });
});
```

### Request Logger Options

```typescript
requestLogger({
  logger,                          // Root logger instance
  headerName: "x-request-id",      // Header to read/emit (default: "x-request-id")
  includeResponseHeaders: true,    // Attach correlation header to response (default: true)
  generateRequestId: (req) => ..., // Optional custom ID generator
  customLogLevel: (ctx, ms, err) => {
    if (err) return "error";
    return ms > 1000 ? "warn" : "info";
  },
  customSuccessMessage: (ctx, ms) => `Request finished in ${ms}ms`,
  customProps: (ctx) => ({ tier: "enterprise" }),
});
```

---

## Error & Exception Serialization

RovixJS errors are serialized with rich structured diagnostics while keeping stack traces intact and redacting any sensitive data:

```typescript
import { createLogger } from "@rovixjs-internal/logger-pino";
import { HttpError } from "@rovixjs-internal/http";

const logger = createLogger();

try {
  throw new HttpError(404, "User not found", {
    code: "USER_NOT_FOUND",
    headers: { "x-reason": "missing" },
  });
} catch (error) {
  logger.error(error, "Failed to resolve resource");
}
```

Output:

```json
{
  "level": 50,
  "msg": "Failed to resolve resource",
  "err": {
    "type": "HttpError",
    "message": "User not found",
    "statusCode": 404,
    "code": "USER_NOT_FOUND",
    "stack": "HttpError: User not found\n    at ..."
  }
}
```

Nested error causes are serialized recursively (`err.cause`).

---

## Security & Secret Redaction

By default, `@rovixjs-internal/logger-pino` redacts sensitive fields from objects and sanitizes credentials found within strings (database connection URLs, bearer tokens, cookie headers, and query parameters).

### Default Redacted Paths

- `req.headers.authorization`, `req.headers.cookie`, `req.headers["set-cookie"]`
- `headers.authorization`, `headers.cookie`, `headers["set-cookie"]`
- `password`, `*.password`, `*.*.password`
- `secret`, `*.secret`, `*.*.secret`
- `token`, `accessToken`, `refreshToken`, `*.token`
- `apiKey`, `api_key`, `*.apiKey`, `*.api_key`
- `credential`, `credentials`, `*.credential`
- `databaseUrl`, `datasourceUrl`, `connectionString`, `*.databaseUrl`

### Custom Redaction

Custom paths augment safe defaults and never remove base protections:

```typescript
const logger = createLogger({
  redact: {
    paths: ["payment.cardNumber", "ssn", "*.privateKey"],
    censor: "[CONFIDENTIAL]", // default: "[REDACTED]"
  },
});
```

To delete redacted keys instead of masking them:

```typescript
const logger = createLogger({
  redact: {
    paths: ["secretField"],
    remove: true,
  },
});
```

---

## Dependency Injection

Register the logger as a provider in your RovixJS DI container using `createLoggingFeature`:

```typescript
import { createApplication, defineFeature } from "@rovixjs-internal/core";
import {
  createLogger,
  createLoggingFeature,
  LOGGER_TOKEN,
  REQUEST_LOGGER_TOKEN,
  type Logger,
} from "@rovixjs-internal/logger-pino";

class OrderService {
  static readonly inject = [LOGGER_TOKEN] as const;
  constructor(private readonly logger: Logger) {}

  createOrder(order: unknown) {
    this.logger.info({ order }, "Order created");
  }
}

const app = createApplication({
  configuration: { input: {}, validate: (v) => v },
  features: [
    createLoggingFeature({
      options: { level: "info" },
    }),
  ],
  providers: [OrderService],
});
```

---

## Production vs Development Configuration

```typescript
const isProduction = process.env.NODE_ENV === "production";

const logger = createLogger({
  level: isProduction ? "info" : "debug",
  pretty: !isProduction, // Enables pino-pretty in development if installed
});
```

In production, structured JSON is streamed directly to stdout with minimal allocations. In development, logs can be colorized and human-formatted without introducing `pino-pretty` as a required production runtime dependency.
