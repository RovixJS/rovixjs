# Production Infrastructure Deployment

## 1. What It Does

This guide explains how to deploy multi-instance RovixJS applications with Redis, PostgreSQL, HTTP caching, OpenTelemetry/Prometheus observability, separate liveness/readiness probes, and bounded graceful shutdown.

## 2. Environment Checklist

```dotenv
NODE_ENV=production
HOST=0.0.0.0
PORT=3000
REDIS_URL=rediss://default:replace-me@redis.internal:6379/0
DATABASE_URL=postgresql://app:replace-me@postgres.internal:5432/app?sslmode=require
OTEL_EXPORTER_OTLP_ENDPOINT=http://otel-collector:4318
```

## 3. Complete Production Bootstrap Example

**File:** `src/production-infra-example.ts`

```ts
import type { HttpRequest } from "@rovixjs/http";
import { createLogger, requestLogger } from "@rovixjs/logger-pino";
import { createApp } from "@rovixjs/node";
import {
  OtlpHttpSpanExporter,
  BatchSpanProcessor,
  createHealthCheck,
  createHealthRegistry,
  createLivenessHandler,
  createObservabilityFeature,
  createObservabilityManager,
  createPrometheusMetricsHandler,
  createReadinessHandler,
  observability,
} from "@rovixjs/observability";
import {
  createInMemoryRedisServer,
  createRedisClient,
  createRedisFeature,
} from "@rovixjs/storage-redis";
import { withTestServer } from "@rovixjs/testing";

const redisServer = createInMemoryRedisServer();
const redis = createRedisClient({
  client: redisServer.createClient(),
  commandTimeoutMs: 2000,
  connectTimeoutMs: 5000,
  keyPrefix: "prod:",
  maxReconnectAttempts: 10,
});

const logger = createLogger({ level: "info", name: "api-prod" });
const spanExporter = new OtlpHttpSpanExporter({
  endpoint: "http://127.0.0.1:4318/v1/traces",
  onError: (err) => logger.warn({ err }, "OTLP export failed"),
  serviceName: "api-prod",
  timeoutMs: 2000,
});

const obs = createObservabilityManager({
  serviceName: "api-prod",
  spanProcessors: [new BatchSpanProcessor(spanExporter, { maxQueueSize: 2048 })],
});

const health = createHealthRegistry({ defaultTimeoutMs: 2000 });
health.register(redis.asHealthCheck(), { critical: true });
health.register(
  createHealthCheck("memory", () => "healthy"),
  { critical: false },
);

const app = createApp({
  environment: "production",
  features: [
    createObservabilityFeature({ healthRegistry: health, manager: obs }),
    createRedisFeature({ manager: redis }),
  ],
  logger: logger.asCoreLogger(),
  middleware: [requestLogger({ logger })],
  observability: observability<{ readonly request: HttpRequest }>(obs),
  rateLimit: false,
  shutdownTimeoutMs: 15_000,
});

app.get("/health/live", createLivenessHandler(health));
app.get("/health/ready", createReadinessHandler(health, { exposeDetails: false }));
app.get("/metrics", createPrometheusMetricsHandler(obs.metrics));

await withTestServer(app, async ({ client }) => {
  const ready = await client.get("/health/ready");
  console.log("Production ready probe:", ready.statusCode, ready.json());
});
```

## 4. Operational Responsibilities

- Terminate TLS at your ingress/load balancer and configure `trustProxy` CIDRs explicitly.
- Restrict `/metrics` and detailed operator health endpoints to internal networks.
- Size PostgreSQL/Redis connection pools proportionally to replica counts.
