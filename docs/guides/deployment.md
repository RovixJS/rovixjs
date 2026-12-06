# Production Build and Deployment Guide

## 1. Introduction

Deploying a **RovixJS** service to production centers on five operational guarantees built directly into the framework:

1. **Ahead-of-Time TypeScript ESM Build**: Compile strict TypeScript to pure Node.js ES modules (`dist/`) and run directly with `node`.
2. **Production Error Redaction (`NODE_ENV=production`)**: Strip internal 5xx error messages, stack traces, and diagnostic frames automatically from `application/problem+json` responses.
3. **Separate Liveness & Readiness Probes**: Report process liveness immediately while validating database connections on readiness probes.
4. **Explicit Reverse-Proxy Trust**: Configure `resolveClientIp` and `rateLimit` CIDR ranges (`["10.0.0.0/8"]`) rather than blindly trusting `X-Forwarded-For`.
5. **Bounded Graceful Drain (`shutdownTimeoutMs`)**: Catch `SIGINT` / `SIGTERM`, close sockets, flush telemetry, and dispose database pools in reverse order.

---

## 2. Production Configuration Checklist

| Setting / Signal          | Development Default            | Production Recommendation                                                                     |
| :------------------------ | :----------------------------- | :-------------------------------------------------------------------------------------------- |
| `NODE_ENV`                | `development` / unset          | `"production"` (enables strict RFC 7807 5xx redaction)                                        |
| `http.host` / `http.port` | `"127.0.0.1"` / `3000`         | `"0.0.0.0"` / `Number(process.env["PORT"] ?? 3000)` inside containers                         |
| `shutdownTimeoutMs`       | `10_000`                       | Match container orchestrator grace period (e.g., `15_000` for Kubernetes 30s pod termination) |
| `securityPreset`          | Opt-in headers/CORS/rate-limit | Enable HSTS, CSP, explicit CORS origins, and external/Redis `RateLimitStore` if clustered     |
| `trustProxy`              | `false`                        | Explicit load-balancer CIDR ranges or trusted hop count                                       |

---

## 3. Standalone Production Entry Point

**File:** `src/main.ts`

```ts
import {
  createToken,
  defineProvider,
  type ConfigurationDefinition,
  type ProviderDefinition,
} from "@rovixjs/core";
import type { HttpRequest } from "@rovixjs/http";
import { createLogger, requestLogger } from "@rovixjs/logger-pino";
import { createApplication, createHttpErrorHandler, type NodeHttpRequest } from "@rovixjs/node";
import {
  createObservabilityManager,
  createPrometheusMetricsHandler,
  observability,
} from "@rovixjs/observability";
import { MemoryRateLimitStore, securityPreset } from "@rovixjs/security";

interface ProdConfig {
  readonly environment: "development" | "production" | "test";
  readonly host: string;
  readonly port: number;
}

const PROD_CONFIG_TOKEN = createToken<ProdConfig>("ProdConfig");

const rawEnv = process.env["NODE_ENV"] ?? "production";
const environment: ProdConfig["environment"] =
  rawEnv === "development" || rawEnv === "test" ? rawEnv : "production";

const configDef: ConfigurationDefinition<ProdConfig> = {
  defaults: { environment: "production", host: "0.0.0.0", port: 3000 },
  input: {
    environment,
    ...(process.env["HOST"] !== undefined ? { host: process.env["HOST"] } : {}),
    ...(process.env["PORT"] !== undefined ? { port: Number(process.env["PORT"]) } : {}),
  },
  validate(raw) {
    const rec = raw as Record<string, unknown>;
    const port = rec["port"];
    const host = rec["host"];
    if (
      typeof host !== "string" ||
      typeof port !== "number" ||
      !Number.isInteger(port) ||
      port < 0
    ) {
      throw new Error("Invalid HOST or PORT configuration.");
    }
    return { environment, host, port };
  },
};

export async function startServer(overridePort?: number, overrideHost?: string) {
  const logger = createLogger({
    level: environment === "production" ? "info" : "debug",
    name: "rovix-service",
  });
  const obs = createObservabilityManager({ serviceName: "rovix-service" });
  const rateStore = new MemoryRateLimitStore();

  const app = createApplication({
    bodyParser: { maxBytes: 1_048_576 },
    configuration: configDef,
    http: {
      handleRequestError: createHttpErrorHandler<NodeHttpRequest>({
        environment,
        logger: (evt) =>
          logger.error({ err: evt.error, correlationId: evt.correlationId }, evt.message),
      }),
    },
    logger: logger.asCoreLogger(),
    observability: observability<{ readonly request: HttpRequest }>(obs),
    providers: [
      defineProvider({
        provide: PROD_CONFIG_TOKEN,
        useValue: { environment, host: "0.0.0.0", port: overridePort ?? 3000 },
      }) as ProviderDefinition,
    ],
    shutdownTimeoutMs: 15_000,
    initialize(ctx) {
      ctx.registerResource({ name: "rate-limit-store", dispose: () => rateStore.dispose() });
      ctx.registerResource({ name: "observability", dispose: () => obs.shutdown() });
      ctx.registerResource({ name: "pino-logger", dispose: () => logger.flush() });
    },
  });

  app.use(requestLogger({ logger }));
  app.use(
    securityPreset({
      headers: {
        strictTransportSecurity: { maxAge: 31_536_000, includeSubDomains: true },
      },
      rateLimit: {
        maxRequests: 200,
        store: rateStore,
        trustProxy: ["10.0.0.0/8", "127.0.0.1"],
        windowMs: 60_000,
      },
    }),
  );

  // Liveness: fast process probe without I/O
  app.get("/health/live", (ctx) => ctx.json({ state: app.state, status: "alive" }));

  // Readiness: check ready state before routing traffic
  app.get("/health/ready", (ctx) => {
    const ready = app.state === "ready";
    return ctx.json({ state: app.state, ready }, ready ? 200 : 503);
  });

  app.get("/metrics", createPrometheusMetricsHandler(obs.metrics));

  const cfg = configDef.defaults as ProdConfig;
  const envPort = process.env["PORT"] !== undefined ? Number(process.env["PORT"]) : cfg.port;
  const host = overrideHost ?? process.env["HOST"] ?? cfg.host;
  const port = overridePort ?? (Number.isInteger(envPort) && envPort >= 0 ? envPort : cfg.port);
  const addr = await app.listen(port, host);

  return { app, addr };
}
```

### Registering Process Shutdown Signals

**File:** `src/entrypoint.ts`

```ts
import { startServer } from "./main.js";

const { app, addr } = await startServer();
console.log(`Ready on http://${addr.host}:${String(addr.port)} (${app.state})`);

let shuttingDown = false;
const onSignal = (signalName: string): void => {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  console.log(`Received ${signalName}, starting graceful shutdown...`);
  void app
    .shutdown()
    .then(() => {
      process.exitCode = 0;
    })
    .catch((err: unknown) => {
      console.error("Graceful shutdown error:", err);
      process.exitCode = 1;
    });
};

process.once("SIGINT", () => onSignal("SIGINT"));
process.once("SIGTERM", () => onSignal("SIGTERM"));
```

---

## 4. Build, Diagnostics & Horizontal Scaling Caveats

### 4.1 Compilation & Health Verification

Before shipping builds or container images:

```sh
pnpm build                    # Compile TypeScript ESM build targets to dist/
pnpm exec rovix doctor        # Verify package integrity, TS strictness, and env redaction
NODE_ENV=production node dist/src/entrypoint.js
```

### 4.2 Horizontal Scaling Notes

- **`MemoryRateLimitStore` is single-process**: When deploying multiple replicas or worker threads, supply a shared external `RateLimitStore` implementation backed by Redis or Memcached.
- **Metrics Scraping**: `createPrometheusMetricsHandler` serves per-instance metrics in Prometheus text exposition format; configure Prometheus per-pod scraping rather than aggregating counters in application memory.
- **Connection Pools**: Configure Prisma, Drizzle/PG, or Mongoose pool sizes (`maxPoolSize`) proportionally to `replicaCount * poolMax <= dbMaxConnections`.
- **Edge Protection (`ADR-019`)**: Terminate TLS, enforce upstream WAF rules, and strip untrusted `X-Forwarded-For` headers at your load balancer or CDN edge.

---

## 5. Hands-on Practice and Mini Project Verification

1. **Beginner Exercise**: Boot `startServer(0, "127.0.0.1")` with `NODE_ENV=production`, force an unhandled `new Error("DB password=secret")` route, and verify `500` responses hide the error message and stack trace.
2. **Intermediate Exercise**: Query `/health/live` and `/health/ready`, invoke `await app.shutdown()`, and assert `app.state === "stopped"` with clean zero-handle exit.

<details>
<summary>Verification Script Solution</summary>

```ts
import assert from "node:assert/strict";
import { startServer } from "./main.js";

const { app, addr } = await startServer(0, "127.0.0.1");
const baseUrl = `http://${addr.host}:${String(addr.port)}`;

try {
  const live = await fetch(`${baseUrl}/health/live`);
  const ready = await fetch(`${baseUrl}/health/ready`);
  assert.equal(live.status, 200);
  assert.equal(ready.status, 200);
} finally {
  await app.shutdown();
  assert.equal(app.state, "stopped");
}
```

</details>

---

## 6. Related Documentation

- **Lifecycle Drain Mechanics**: [Application and Lifecycle](./application-and-lifecycle.md)
- **Production Infrastructure & Health**: [Production Infrastructure](./production-infrastructure.md) · [Health Checks](./health-checks.md)
- **Configuration Validation**: [Configuration and Secrets](./configuration.md)
- **Security Hardening**: [Security](./security.md)
- **Telemetry & Metrics**: [Logging and Observability](./logging-and-observability.md)
- **CLI Diagnostics**: [CLI Guide (`rovix doctor`)](../architecture/cli.md)
