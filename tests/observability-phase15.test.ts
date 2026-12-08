import { createServer } from "node:http";

import { createApplication } from "@rovixjs/core";
import {
  BatchSpanProcessor,
  HEALTH_REGISTRY_TOKEN,
  HealthCheckRegistry,
  INFRASTRUCTURE_METRICS_TOKEN,
  InMemoryMetricExporter,
  InMemorySpanExporter,
  MetricsRegistry,
  OtlpHttpMetricExporter,
  OtlpHttpSpanExporter,
  PeriodicMetricReader,
  SimpleSpanProcessor,
  SpanStatusCode,
  Tracer,
  createHealthCheck,
  createHealthRegistry,
  createInfrastructureMetrics,
  createLivenessHandler,
  createObservabilityFeature,
  createReadinessHandler,
  disableAsyncLocalStorage,
  enableAsyncLocalStorage,
  formatPrometheus,
  getCurrentSpan,
  redactSecretsInString,
  sanitizeSpanAttributes,
  traceOperation,
} from "@rovixjs/observability";
import { withTestApplication } from "@rovixjs/testing";
import { afterEach, describe, expect, it, vi } from "vitest";

describe("Phase 15 Observability, OTLP, Infrastructure Metrics & Health Checks", () => {
  afterEach(() => {
    disableAsyncLocalStorage();
  });

  describe("Enhanced Redaction & Sanitization", () => {
    it("redacts Redis URLs, cookies, PHC hashes, JWTs, and sensitive span attributes", () => {
      const raw =
        "Failed connecting redis://:s3cr3tPass@redis.internal:6379/0 with cookie: session=xyz and token=abc123 $argon2id$v=19$m=65536,t=3,p=4$salt$hash";
      const cleaned = redactSecretsInString(raw);
      expect(cleaned).not.toContain("s3cr3tPass");
      expect(cleaned).not.toContain("session=xyz");
      expect(cleaned).not.toContain("abc123");
      expect(cleaned).not.toContain("salt$hash");
      expect(cleaned).toContain("redis://[REDACTED]:[REDACTED]@redis.internal:6379");

      const sanitized = sanitizeSpanAttributes({
        "auth.token": "raw-jwt-here",
        "db.password": "hunter2",
        "http.route": "/users/:id",
        sessionId: "sess_12345",
        url: "postgres://admin:topsecret@db:5432/app",
      });
      expect(sanitized["auth.token"]).toBe("[REDACTED]");
      expect(sanitized["db.password"]).toBe("[REDACTED]");
      expect(sanitized["sessionId"]).toBe("[REDACTED]");
      expect(sanitized["http.route"]).toBe("/users/:id");
      expect(sanitized["url"]).toBe("postgres://[REDACTED]:[REDACTED]@db:5432/app");
    });

    it("automatically sanitizes span attributes set via Tracer/SpanImpl", () => {
      const exporter = new InMemorySpanExporter();
      const tracer = new Tracer("sec-test", "1.0.0", {
        processors: [new SimpleSpanProcessor(exporter)],
      });
      const span = tracer.startSpan("auth.check", {
        attributes: { password: "my-password", "user.tier": "pro" },
      });
      span.setAttribute("refresh_token", "rt_secret");
      span.end();

      const recorded = exporter.getFinishedSpans()[0];
      expect(recorded?.attributes["password"]).toBe("[REDACTED]");
      expect(recorded?.attributes["refresh_token"]).toBe("[REDACTED]");
      expect(recorded?.attributes["user.tier"]).toBe("pro");
    });
  });

  describe("OTLP/HTTP JSON Exporters, PeriodicMetricReader & BatchSpanProcessor Diagnostics", () => {
    it("exports spans and metrics to an OTLP/HTTP JSON endpoint with attribute redaction", async () => {
      const receivedBodies: unknown[] = [];
      const server = createServer((req, res) => {
        const chunks: Buffer[] = [];
        req.on("data", (chunk: Buffer) => chunks.push(chunk));
        req.on("end", () => {
          receivedBodies.push(JSON.parse(Buffer.concat(chunks).toString("utf8")));
          res.statusCode = 200;
          res.end("{}");
        });
      });

      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const addr = server.address();
      if (addr === null || typeof addr === "string") {
        throw new Error("Expected numeric server address.");
      }
      const baseUrl = `http://127.0.0.1:${String(addr.port)}`;

      try {
        const spanExporter = new OtlpHttpSpanExporter({
          endpoint: `${baseUrl}/v1/traces`,
          serviceName: "phase15-api",
          serviceVersion: "0.1.2",
        });
        const metricExporter = new OtlpHttpMetricExporter({
          endpoint: `${baseUrl}/v1/metrics`,
          serviceName: "phase15-api",
        });

        const processor = new BatchSpanProcessor(spanExporter, {
          maxExportBatchSize: 2,
          scheduledDelayMillis: 5000,
        });
        const tracer = new Tracer("phase15-api", "0.1.2", { processors: [processor] });

        const s1 = tracer.startSpan("op1", { attributes: { password: "secret", ok: true } });
        s1.setStatus({ code: SpanStatusCode.OK });
        s1.end();
        const s2 = tracer.startSpan("op2");
        s2.end();

        await processor.forceFlush();
        expect(processor.getStats().exportedCount).toBe(2);

        const registry = new MetricsRegistry();
        const counter = registry.createCounter("demo.requests");
        counter.add(3, { route: "/health" });
        const hist = registry.createHistogram("demo.latency");
        hist.record(0.04, { route: "/health" });

        const reader = new PeriodicMetricReader({
          exportIntervalMs: 60_000,
          exporter: metricExporter,
          registry,
        });
        await reader.forceFlush();
        expect(reader.getStats().collectionsCompleted).toBe(1);

        await reader.shutdown();
        await processor.shutdown();

        // 1 span batch + 1 metric flush on forceFlush + 1 final metric flush on shutdown
        expect(receivedBodies.length).toBe(3);
        const tracePayload = receivedBodies[0] as {
          resourceSpans: Array<{
            scopeSpans: Array<{
              spans: Array<{ attributes: Array<{ key: string; value: { stringValue?: string } }> }>;
            }>;
          }>;
        };
        const spanAttrs = tracePayload.resourceSpans[0]?.scopeSpans[0]?.spans[0]?.attributes ?? [];
        const pwdAttr = spanAttrs.find((a) => a.key === "password");
        expect(pwdAttr?.value.stringValue).toBe("[REDACTED]");
      } finally {
        await new Promise<void>((resolve) =>
          server.close(() => {
            resolve();
          }),
        );
      }
    });

    it("handles exporter failures gracefully without throwing and tracks failure stats", async () => {
      const onExportError = vi.fn();
      const failingSpanExporter = new OtlpHttpSpanExporter({
        endpoint: "http://127.0.0.1:1/v1/traces",
        onError: onExportError,
        timeoutMs: 300,
      });

      await expect(
        failingSpanExporter.export([
          {
            attributes: {},
            durationMs: 1,
            ended: true,
            events: [],
            kind: 0,
            name: "test",
            spanContext: {
              spanId: "1111111111111111",
              traceFlags: 1,
              traceId: "11111111111111111111111111111111",
            },
            startTime: 0,
            status: { code: 1 },
          },
        ]),
      ).resolves.toBeUndefined();
      expect(onExportError).toHaveBeenCalledTimes(1);

      const readerError = vi.fn();
      const failingMetricExporter = new InMemoryMetricExporter();
      failingMetricExporter.export = () => {
        throw new Error("collector unreachable");
      };
      const registry = new MetricsRegistry();
      registry.createCounter("c").add(1);
      const reader = new PeriodicMetricReader({
        exportIntervalMs: 60_000,
        exporter: failingMetricExporter,
        onError: readerError,
        registry,
      });
      await reader.collect();
      expect(reader.getStats().failedExports).toBe(1);
      expect(readerError).toHaveBeenCalledTimes(1);
      await reader.shutdown();
    });
  });

  describe("InfrastructureMetrics, Child Span Helpers & HealthCheckRegistry", () => {
    it("records bounded infrastructure/auth metrics and parent-child traceOperation spans", async () => {
      enableAsyncLocalStorage();
      const spanExporter = new InMemorySpanExporter();
      const tracer = new Tracer("infra", "1.0.0", {
        processors: [new SimpleSpanProcessor(spanExporter)],
      });
      const registry = new MetricsRegistry();
      const infra = createInfrastructureMetrics(registry);

      await tracer.startActiveSpan("HTTP GET /orders", async (root) => {
        expect(getCurrentSpan()).toBe(root);
        await traceOperation(tracer, "redis.get", (child) => {
          expect(child.parentSpanId).toBe(root.spanContext.spanId);
          expect(child.spanContext.traceId).toBe(root.spanContext.traceId);
          infra.recordRedisConnectionState("default", 2);
          infra.recordRedisOperation("get", 1.5, "ok");
          infra.recordCacheHit("orders", "catalog");
          infra.recordCacheMiss("orders", "catalog");
          infra.recordCacheOperation("get", 0.8, "ok", "orders");
          infra.recordRateLimitRejected("api");
          infra.recordAuthFailure("jwt", "expired");
          infra.recordRefreshReuseDetected("revoked_family");
          infra.recordSessionOperation("rotate", "ok");
        });
      });

      const spans = spanExporter.getFinishedSpans();
      expect(spans.length).toBe(2);
      expect(spans[0]?.name).toBe("redis.get");
      expect(spans[1]?.name).toBe("HTTP GET /orders");

      const prom = formatPrometheus(registry);
      expect(prom).toContain("rovix_redis_connection_state");
      expect(prom).toContain("rovix_cache_hit_count");
      expect(prom).toContain("rovix_auth_refresh_reuse_count");
      expect(prom).toContain("rovix_rate_limit_rejected_count");
    });

    it("separates liveness from readiness, enforces check timeouts, and redacts details in non-detailed mode", async () => {
      const registry = createHealthRegistry({ defaultTimeoutMs: 80 });
      registry.register(
        createHealthCheck("redis", () => ({ status: "healthy" })),
        {
          critical: true,
        },
      );
      registry.register(
        createHealthCheck("slow-cache", async () => {
          await new Promise((resolve) => setTimeout(resolve, 250));
          return { status: "healthy" };
        }),
        { critical: false, timeoutMs: 60 },
      );

      // Liveness always responds 200 immediately without running dependency probes
      const liveRes = createLivenessHandler(registry)();
      expect(liveRes.statusCode).toBe(200);
      expect(JSON.parse(String(liveRes.body))).toMatchObject({ status: "alive" });

      // Non-critical timeout results in degraded -> ready=true (200)
      const readyRes = await createReadinessHandler(registry, { exposeDetails: false })({});
      expect(readyRes.statusCode).toBe(200);
      const readyJson = JSON.parse(String(readyRes.body)) as {
        checks: Array<Record<string, unknown>>;
        ready: boolean;
        status: string;
      };
      expect(readyJson.status).toBe("degraded");
      expect(readyJson.ready).toBe(true);
      expect(readyJson.checks[1]?.["error"]).toBeUndefined();

      // Critical dependency failing -> 503 Service Unavailable
      registry.register(
        createHealthCheck("postgres", () => ({
          error: "password=supersecret failed",
          status: "unavailable",
        })),
        { critical: true },
      );

      const unreadyPublic = await createReadinessHandler(registry, { exposeDetails: false })({});
      expect(unreadyPublic.statusCode).toBe(503);
      expect(String(unreadyPublic.body)).not.toContain("supersecret");

      const unreadyOperator = await createReadinessHandler(registry, { exposeDetails: true })({});
      expect(unreadyOperator.statusCode).toBe(503);
      expect(String(unreadyOperator.body)).toContain("[REDACTED]");
      expect(String(unreadyOperator.body)).not.toContain("supersecret");
    });

    it("exposes HealthCheckRegistry and InfrastructureMetrics via createObservabilityFeature DI", async () => {
      const obsFeature = createObservabilityFeature({
        healthChecks: [createHealthCheck("cache", () => "healthy")],
        serviceName: "obs-di",
      });

      await withTestApplication(
        {
          features: [obsFeature],
          routes: (routes, container) => {
            const health = container?.get(HEALTH_REGISTRY_TOKEN);
            const infra = container?.get(INFRASTRUCTURE_METRICS_TOKEN);
            expect(health).toBeInstanceOf(HealthCheckRegistry);
            expect(infra).toBeDefined();
            if (health !== undefined) {
              routes.get("/health/live", createLivenessHandler(health));
              routes.get("/health/ready", createReadinessHandler(health, { exposeDetails: true }));
            }
          },
        },
        async ({ client }) => {
          const live = await client.get("/health/live");
          expect(live.statusCode).toBe(200);
          const ready = await client.get("/health/ready");
          expect(ready.statusCode).toBe(200);
          expect(ready.json<{ ready: boolean }>()).toMatchObject({ ready: true });
        },
      );

      const coreApp = createApplication({
        configuration: { input: {}, validate: (v) => v },
        features: [createObservabilityFeature()],
      });
      await coreApp.initialize();
      expect(coreApp.container?.has(HEALTH_REGISTRY_TOKEN)).toBe(true);
      await coreApp.shutdown();
    });
  });
});
