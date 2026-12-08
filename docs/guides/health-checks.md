# Health Checks

## 1. What It Does

`HealthCheckRegistry` (`@rovixjs/observability`) separates fast non-blocking **liveness** probes (`createLivenessHandler`) from dependency-aware **readiness** probes (`createReadinessHandler`), running registered checks (Database, Redis, Cache, Telemetry, custom probes) concurrently with bounded timeouts.

## 2. When to Use It

Expose `/health/live` for container restart orchestrators and `/health/ready` for load-balancer traffic routing.

## 3. Installation

```bash
pnpm add @rovixjs/observability
```

## 4. Complete Example

**File:** `src/health-checks-example.ts`

```ts
import { createApp } from "@rovixjs/node";
import {
  HEALTH_REGISTRY_TOKEN,
  createHealthCheck,
  createHealthRegistry,
  createLivenessHandler,
  createObservabilityFeature,
  createReadinessHandler,
} from "@rovixjs/observability";
import { withTestServer } from "@rovixjs/testing";

const healthRegistry = createHealthRegistry({ defaultTimeoutMs: 500 });
healthRegistry.register(
  createHealthCheck("redis", () => ({ status: "healthy" })),
  {
    critical: true,
  },
);
healthRegistry.register(
  createHealthCheck("cache", () => ({ status: "degraded", message: "High latency" })),
  {
    critical: false,
  },
);

const app = createApp({
  features: [createObservabilityFeature({ healthRegistry })],
  observability: false,
  rateLimit: false,
  routes: (routes, container) => {
    const registry = container?.get(HEALTH_REGISTRY_TOKEN) ?? healthRegistry;
    routes.get("/health/live", createLivenessHandler(registry));
    routes.get("/health/ready", createReadinessHandler(registry, { exposeDetails: false }));
  },
});

await withTestServer(app, async ({ client }) => {
  const live = await client.get("/health/live");
  const ready = await client.get("/health/ready");
  console.log("Live:", live.statusCode, live.json());
  console.log("Ready:", ready.statusCode, ready.json());
});
```

## 5. Failure, Security & Performance Notes

- **Liveness vs Readiness**: Temporary Redis or DB outages fail readiness (`503`) without failing liveness (`200`), preventing cascading container restart loops.
- **Public redaction**: `createReadinessHandler(registry, { exposeDetails: false })` strips internal error messages, hostnames, and diagnostic details in production.
- **Timeouts**: Each check runs under an `AbortController` timeout (`defaultTimeoutMs: 3000`) so hung sockets cannot stall readiness probes.
