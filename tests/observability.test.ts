import { get as httpGet } from "node:http";
import { Writable } from "node:stream";

import { afterEach, describe, expect, it } from "vitest";

import { createApplication } from "../packages/core/src/index.js";
import { HttpError, type HttpRequest } from "../packages/http/src/index.js";
import { createLogger, requestLogger } from "../packages/logger-pino/src/index.js";
import { createNodeHttpApplication } from "../packages/node/src/index.js";
import {
  ALWAYS_OFF,
  ALWAYS_ON,
  attachObservability,
  BatchSpanProcessor,
  ConsoleMetricExporter,
  ConsoleSpanExporter,
  createObservabilityFeature,
  createObservabilityManager,
  createPrometheusMetricsHandler,
  createRootTraceContext,
  disableAsyncLocalStorage,
  enableAsyncLocalStorage,
  formatPrometheus,
  generateSpanId,
  generateTraceId,
  getActiveSpan,
  getCurrentSpan,
  getCurrentTraceContext,
  getTraceContext,
  hasActiveSpan,
  InMemoryMetricExporter,
  InMemorySpanExporter,
  isAsyncLocalStorageEnabled,
  isValidSpanId,
  isValidTraceId,
  METRICS_TOKEN,
  MetricsRegistry,
  observability,
  OBSERVABILITY_TOKEN,
  ParentBasedSampler,
  parseTraceParent,
  parseTraceState,
  redactSecretsInString,
  runWithSpan,
  sanitizeHeaders,
  sanitizeUrl,
  SamplingDecision,
  serializeTraceParent,
  SimpleSpanProcessor,
  SpanKind,
  SpanStatusCode,
  TraceIdRatioBasedSampler,
  Tracer,
  TRACER_TOKEN,
  type SpanExporter,
  type TraceContext,
} from "../packages/observability/src/index.js";

class MemoryLogStream extends Writable {
  readonly chunks: string[] = [];

  override _write(
    chunk: Buffer | string,
    _encoding: BufferEncoding,
    callback: (error?: Error | null) => void,
  ): void {
    this.chunks.push(chunk.toString());
    callback();
  }

  get lines(): readonly string[] {
    return this.chunks
      .join("")
      .split("\n")
      .filter((line) => line.trim().length > 0);
  }

  get entries(): readonly Record<string, unknown>[] {
    return this.lines
      .map((line) => {
        try {
          return JSON.parse(line) as Record<string, unknown>;
        } catch {
          return null;
        }
      })
      .filter((entry): entry is Record<string, unknown> => entry !== null);
  }

  clear(): void {
    this.chunks.length = 0;
  }
}

async function* emptyAsyncBody(): AsyncIterable<Uint8Array> {
  // empty
}

function createFakeHttpRequest(overrides: Partial<HttpRequest> = {}): HttpRequest {
  return {
    body: emptyAsyncBody(),
    headers: {},
    method: "GET",
    signal: new AbortController().signal,
    url: "/",
    ...overrides,
  };
}

describe("RovixJS Phase 08 — Observability, Distributed Tracing & Metrics", () => {
  afterEach(() => {
    disableAsyncLocalStorage();
  });

  describe("1. W3C Trace Context Parsing & Serialization", () => {
    it("parses a valid W3C traceparent header", () => {
      const header = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01";
      const parsed = parseTraceParent(header);

      expect(parsed).toBeDefined();
      expect(parsed?.traceId).toBe("4bf92f3577b34da6a3ce929d0e0e4736");
      expect(parsed?.spanId).toBe("00f067aa0ba902b7");
      expect(parsed?.traceFlags).toBe(1);
      expect(parsed?.isRemote).toBe(true);
    });

    it("rejects invalid traceparent versions and formats", () => {
      // Invalid version ff
      expect(
        parseTraceParent("ff-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01"),
      ).toBeUndefined();
      // Length not 55 for version 00
      expect(
        parseTraceParent("00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01-extra"),
      ).toBeUndefined();
      // All-zeros traceId
      expect(
        parseTraceParent("00-00000000000000000000000000000000-00f067aa0ba902b7-01"),
      ).toBeUndefined();
      // All-zeros spanId
      expect(
        parseTraceParent("00-4bf92f3577b34da6a3ce929d0e0e4736-0000000000000000-01"),
      ).toBeUndefined();
      // Garbage string
      expect(parseTraceParent("not-a-valid-traceparent")).toBeUndefined();
      expect(parseTraceParent(undefined)).toBeUndefined();
    });

    it("parses and limits W3C tracestate header", () => {
      const state = "ro=1,con=2,vendor=abc";
      const parsed = parseTraceState(state);
      expect(parsed).toBe("ro=1,con=2,vendor=abc");

      // Empty or invalid tracestate returns undefined
      expect(parseTraceState("")).toBeUndefined();
      expect(parseTraceState(undefined)).toBeUndefined();
    });

    it("serializes TraceContext to W3C traceparent string", () => {
      const context: TraceContext = {
        spanId: "00f067aa0ba902b7",
        traceFlags: 1,
        traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
      };
      const serialized = serializeTraceParent(context);
      expect(serialized).toBe("00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01");
    });

    it("creates a fresh root TraceContext with non-zero IDs", () => {
      const root = createRootTraceContext();
      expect(isValidTraceId(root.traceId)).toBe(true);
      expect(isValidSpanId(root.spanId)).toBe(true);
      expect(root.traceFlags).toBe(1);
      expect(root.isRemote).toBe(false);

      const unsampled = createRootTraceContext(false);
      expect(unsampled.traceFlags).toBe(0);
    });

    it("generates random valid IDs", () => {
      const traceId1 = generateTraceId();
      const traceId2 = generateTraceId();
      expect(traceId1).not.toBe(traceId2);
      expect(isValidTraceId(traceId1)).toBe(true);

      const spanId1 = generateSpanId();
      const spanId2 = generateSpanId();
      expect(spanId1).not.toBe(spanId2);
      expect(isValidSpanId(spanId1)).toBe(true);
    });
  });

  describe("2. Distributed Tracing Primitives (Tracer, Span, Sampler)", () => {
    it("starts a span, sets attributes and status, and calculates duration", () => {
      const exporter = new InMemorySpanExporter();
      const tracer = new Tracer("test-tracer", "1.0.0", {
        processors: [new SimpleSpanProcessor(exporter)],
        sampler: ALWAYS_ON,
      });

      const span = tracer.startSpan("order.process", {
        attributes: { "order.id": "ord-123" },
        kind: SpanKind.SERVER,
      });

      expect(span.name).toBe("order.process");
      expect(span.kind).toBe(SpanKind.SERVER);
      expect(span.isRecording()).toBe(true);
      expect(span.attributes["order.id"]).toBe("ord-123");

      span.setAttribute("customer.tier", "gold");
      span.setStatus({ code: SpanStatusCode.OK });
      span.end();

      expect(span.ended).toBe(true);
      expect(span.isRecording()).toBe(false);
      expect(typeof span.durationMs).toBe("number");
      expect(span.durationMs).toBeGreaterThanOrEqual(0);

      const finished = exporter.getFinishedSpans();
      expect(finished.length).toBe(1);
      expect(finished[0]?.name).toBe("order.process");
      expect(finished[0]?.attributes["customer.tier"]).toBe("gold");
      expect(finished[0]?.status.code).toBe(SpanStatusCode.OK);
    });

    it("maintains parent-child relationship across spans", () => {
      const exporter = new InMemorySpanExporter();
      const tracer = new Tracer("test-tracer", "1.0.0", {
        processors: [new SimpleSpanProcessor(exporter)],
      });

      const parentSpan = tracer.startSpan("http.request", { kind: SpanKind.SERVER });
      const childSpan = tracer.startSpan(
        "db.query",
        { kind: SpanKind.CLIENT },
        parentSpan.spanContext,
      );

      expect(childSpan.spanContext.traceId).toBe(parentSpan.spanContext.traceId);
      expect(childSpan.parentSpanId).toBe(parentSpan.spanContext.spanId);
      expect(childSpan.spanContext.spanId).not.toBe(parentSpan.spanContext.spanId);

      childSpan.end();
      parentSpan.end();

      const spans = exporter.getFinishedSpans();
      expect(spans.length).toBe(2);
      expect(spans[0]?.name).toBe("db.query");
      expect(spans[1]?.name).toBe("http.request");
    });

    it("records exceptions and events with secret redaction", () => {
      const exporter = new InMemorySpanExporter();
      const tracer = new Tracer("test-tracer", "1.0.0", {
        processors: [new SimpleSpanProcessor(exporter)],
      });

      const span = tracer.startSpan("risky.operation");
      span.addEvent("cache.miss", { key: "user:123" });

      const err = new Error(
        "Database connection postgresql://admin:super_secret@localhost:5432/db failed",
      );
      span.recordException(err);
      span.end();

      const finished = exporter.getFinishedSpans()[0];
      expect(finished).toBeDefined();
      expect(finished?.status.code).toBe(SpanStatusCode.ERROR);
      expect(finished?.events.length).toBe(2);
      expect(finished?.events[0]?.name).toBe("cache.miss");

      const exceptionEvent = finished?.events[1];
      expect(exceptionEvent?.name).toBe("exception");
      const msg = exceptionEvent?.attributes?.["exception.message"] as string;
      expect(msg).toContain("[REDACTED]:[REDACTED]@localhost");
      expect(msg).not.toContain("super_secret");
    });

    it("executes startActiveSpan with automatic completion and error handling", async () => {
      const exporter = new InMemorySpanExporter();
      const tracer = new Tracer("test-tracer", "1.0.0", {
        processors: [new SimpleSpanProcessor(exporter)],
      });

      const result = await tracer.startActiveSpan("compute.task", (span) => {
        span.setAttribute("input.size", 42);
        return Promise.resolve("success-result");
      });

      expect(result).toBe("success-result");
      const finished = exporter.getFinishedSpans();
      expect(finished.length).toBe(1);
      expect(finished[0]?.name).toBe("compute.task");
      expect(finished[0]?.status.code).toBe(SpanStatusCode.OK);

      // Exception path
      await expect(
        tracer.startActiveSpan("failing.task", () => {
          throw new Error("computation failure");
        }),
      ).rejects.toThrow("computation failure");

      expect(exporter.getFinishedSpans().length).toBe(2);
      expect(exporter.getFinishedSpans()[1]?.status.code).toBe(SpanStatusCode.ERROR);
    });

    it("evaluates samplers correctly (AlwaysOn, AlwaysOff, ParentBased, Ratio)", () => {
      expect(ALWAYS_ON.shouldSample().decision).toBe(SamplingDecision.RECORD_AND_SAMPLE);
      expect(ALWAYS_OFF.shouldSample().decision).toBe(SamplingDecision.NOT_RECORD);

      const parentBased = new ParentBasedSampler();
      const sampledParent: TraceContext = {
        spanId: "1234567812345678",
        traceFlags: 1,
        traceId: "12345678123456781234567812345678",
      };
      const unsampledParent: TraceContext = {
        spanId: "1234567812345678",
        traceFlags: 0,
        traceId: "12345678123456781234567812345678",
      };

      expect(
        parentBased.shouldSample(sampledParent, "trace", "span", SpanKind.SERVER).decision,
      ).toBe(SamplingDecision.RECORD_AND_SAMPLE);
      expect(
        parentBased.shouldSample(unsampledParent, "trace", "span", SpanKind.SERVER).decision,
      ).toBe(SamplingDecision.NOT_RECORD);

      const ratioSampler = new TraceIdRatioBasedSampler(0.5);
      expect(ratioSampler.ratio).toBe(0.5);
      const zeroRatio = new TraceIdRatioBasedSampler(0);
      expect(zeroRatio.shouldSample(undefined, generateTraceId()).decision).toBe(
        SamplingDecision.NOT_RECORD,
      );
      const fullRatio = new TraceIdRatioBasedSampler(1);
      expect(fullRatio.shouldSample(undefined, generateTraceId()).decision).toBe(
        SamplingDecision.RECORD_AND_SAMPLE,
      );
    });
  });

  describe("3. Span Processors & Exporters", () => {
    it("buffers and exports spans using BatchSpanProcessor", async () => {
      const exporter = new InMemorySpanExporter();
      const processor = new BatchSpanProcessor(exporter, {
        maxExportBatchSize: 2,
        maxQueueSize: 10,
        scheduledDelayMillis: 10000,
      });

      const tracer = new Tracer("batch-tracer", "1.0.0", {
        processors: [processor],
      });

      tracer.startSpan("span-1").end();
      expect(exporter.getFinishedSpans().length).toBe(0);

      // Reaching batch size 2 triggers immediate batch flush
      tracer.startSpan("span-2").end();
      // Wait microtask for batch export
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(exporter.getFinishedSpans().length).toBe(2);

      tracer.startSpan("span-3").end();
      await processor.forceFlush();
      expect(exporter.getFinishedSpans().length).toBe(3);

      await processor.shutdown();
    });

    it("survives span exporter failures without throwing", () => {
      const failingExporter: SpanExporter = {
        export: () => {
          throw new Error("Exporter network timeout");
        },
        forceFlush: () => {
          // no-op
        },
        shutdown: () => {
          // no-op
        },
      };

      const processor = new SimpleSpanProcessor(failingExporter);
      const tracer = new Tracer("failing-tracer", "1.0.0", {
        processors: [processor],
      });

      expect(() => {
        tracer.startSpan("span-should-not-crash").end();
      }).not.toThrow();
    });

    it("supports ConsoleSpanExporter and ConsoleMetricExporter", () => {
      const consoleSpanExporter = new ConsoleSpanExporter();
      const consoleMetricExporter = new ConsoleMetricExporter();

      expect(() => {
        consoleSpanExporter.export([]);
        consoleSpanExporter.forceFlush();
        consoleSpanExporter.shutdown();
        consoleMetricExporter.export([]);
        consoleMetricExporter.forceFlush();
        consoleMetricExporter.shutdown();
      }).not.toThrow();
    });
  });

  describe("4. Metrics Foundation (Counter, Gauge, Histogram, Cardinality)", () => {
    it("tracks monotonically increasing counters and throws on negative add", () => {
      const registry = new MetricsRegistry();
      const counter = registry.createCounter("http_requests_total", {
        description: "Total HTTP requests",
      });

      counter.add(1, { method: "GET", status: "200" });
      counter.add(2, { method: "GET", status: "200" });
      counter.add(5, { method: "POST", status: "201" });

      expect(() => {
        counter.add(-1);
      }).toThrow("must be non-negative");

      const snapshots = registry.getMetrics();
      expect(snapshots.length).toBe(1);
      const snap = snapshots[0];
      expect(snap?.name).toBe("http_requests_total");
      expect(snap?.type).toBe("counter");
      expect(snap?.values.length).toBe(2);

      const getVal = snap?.values.find((v) => v.attributes["method"] === "GET");
      expect(getVal?.value).toBe(3);
    });

    it("tracks gauges with add and set", () => {
      const registry = new MetricsRegistry();
      const gauge = registry.createGauge("active_connections");

      gauge.add(5, { host: "server-1" });
      gauge.add(-2, { host: "server-1" });
      gauge.set(10, { host: "server-2" });

      const snap = registry.getMetrics()[0];
      expect(snap?.type).toBe("gauge");
      const host1 = snap?.values.find((v) => v.attributes["host"] === "server-1");
      expect(host1?.value).toBe(3);
      const host2 = snap?.values.find((v) => v.attributes["host"] === "server-2");
      expect(host2?.value).toBe(10);
    });

    it("records distributions into histogram buckets", () => {
      const registry = new MetricsRegistry();
      const histogram = registry.createHistogram("request_duration_seconds", {
        boundaries: [0.1, 0.5, 1.0],
      });

      histogram.record(0.05, { route: "/users" });
      histogram.record(0.2, { route: "/users" });
      histogram.record(0.8, { route: "/users" });
      histogram.record(1.5, { route: "/users" });

      const snap = registry.getMetrics()[0];
      expect(snap?.type).toBe("histogram");
      const val = snap?.values[0] as {
        count: number;
        sum: number;
        min: number;
        max: number;
        buckets: readonly { boundary: number; count: number }[];
      };

      expect(val.count).toBe(4);
      expect(val.sum).toBeCloseTo(2.55, 2);
      expect(val.min).toBe(0.05);
      expect(val.max).toBe(1.5);
      expect(val.buckets[0]?.boundary).toBe(0.1);
      expect(val.buckets[0]?.count).toBe(1); // 0.05
      expect(val.buckets[1]?.boundary).toBe(0.5);
      expect(val.buckets[1]?.count).toBe(2); // 0.05, 0.2
      expect(val.buckets[2]?.boundary).toBe(1.0);
      expect(val.buckets[2]?.count).toBe(3); // 0.05, 0.2, 0.8
    });

    it("enforces high-cardinality protection by routing excess labels to overflow", () => {
      const registry = new MetricsRegistry({ maxCardinality: 3 });
      const counter = registry.createCounter("cardinality_test");

      counter.add(1, { id: "1" });
      counter.add(1, { id: "2" });
      counter.add(1, { id: "3" });

      // 4th and 5th unique attribute combinations exceed maxCardinality 3
      counter.add(10, { id: "4" });
      counter.add(20, { id: "5" });

      const snap = registry.getMetrics()[0];
      // Expect 3 original keys + 1 overflow key
      expect(snap?.values.length).toBe(4);
      const overflow = snap?.values.find((v) => v.attributes["overflow"] === "true");
      expect(overflow).toBeDefined();
      expect(overflow?.value).toBe(30);
    });

    it("resets metrics and flushes to MetricExporters", async () => {
      const exporter = new InMemoryMetricExporter();
      const registry = new MetricsRegistry({ exporters: [exporter] });
      const counter = registry.createCounter("requests");
      counter.add(5);

      await registry.flush();
      expect(exporter.getExportedMetrics().length).toBe(1);

      registry.reset();
      expect(registry.getMetrics()[0]?.values.length).toBe(0);

      await registry.shutdown();
    });
  });

  describe("5. Prometheus Exposition Format", () => {
    it("formats counters, gauges, and histograms into Prometheus exposition text", () => {
      const registry = new MetricsRegistry();
      const counter = registry.createCounter("http.server.requests", {
        description: "Total HTTP requests",
      });
      counter.add(10, { method: "GET", status: "200" });

      const gauge = registry.createGauge("system.memory.usage", {
        description: "Memory usage bytes",
      });
      gauge.set(1024, { unit: "bytes" });

      const histogram = registry.createHistogram("http.server.duration", {
        boundaries: [0.1, 0.5],
        description: "Request latency",
      });
      histogram.record(0.05, { route: "/test" });
      histogram.record(0.2, { route: "/test" });

      const output = formatPrometheus(registry);

      expect(output).toContain("# HELP http_server_requests Total HTTP requests");
      expect(output).toContain("# TYPE http_server_requests counter");
      expect(output).toContain('http_server_requests{method="GET",status="200"} 10');

      expect(output).toContain("# HELP system_memory_usage Memory usage bytes");
      expect(output).toContain("# TYPE system_memory_usage gauge");
      expect(output).toContain('system_memory_usage{unit="bytes"} 1024');

      expect(output).toContain("# HELP http_server_duration Request latency");
      expect(output).toContain("# TYPE http_server_duration histogram");
      expect(output).toContain('http_server_duration_bucket{route="/test",le="0.1"} 1');
      expect(output).toContain('http_server_duration_bucket{route="/test",le="0.5"} 2');
      expect(output).toContain('http_server_duration_bucket{route="/test",le="+Inf"} 2');
      expect(output).toContain('http_server_duration_sum{route="/test"} 0.25');
      expect(output).toContain('http_server_duration_count{route="/test"} 2');
    });

    it("creates a Prometheus route handler returning text response", () => {
      const registry = new MetricsRegistry();
      const counter = registry.createCounter("pings");
      counter.add(1);

      const handler = createPrometheusMetricsHandler(registry);
      const response = handler();

      expect(response.statusCode).toBe(200);
      expect(response.headers?.["content-type"]).toBe("text/plain; version=0.0.4; charset=utf-8");
      expect(response.body).toContain("pings 1");
    });
  });

  describe("6. Security & Sensitive Data Redaction", () => {
    it("redacts sensitive query keys from URLs", () => {
      const url = "/login?user=alice&password=secretPassword123&token=tok_abc&redirect=/home";
      const sanitized = sanitizeUrl(url);

      expect(sanitized).toContain("user=alice");
      expect(sanitized).toContain("password=%5BREDACTED%5D");
      expect(sanitized).toContain("token=%5BREDACTED%5D");
      expect(sanitized).toContain("redirect=%2Fhome");
      expect(sanitized).not.toContain("secretPassword123");
    });

    it("redacts credentials from basic auth URLs", () => {
      const url = "https://admin:superSecret@example.com/api?key=myKey";
      const sanitized = sanitizeUrl(url);

      expect(sanitized).not.toContain("superSecret");
      expect(sanitized).toContain("key=%5BREDACTED%5D");
    });

    it("redacts authorization and cookie headers", () => {
      const headers = {
        authorization: "Bearer secret-token-xyz",
        cookie: "session_id=12345",
        "user-agent": "RovixTest/1.0",
      };
      const sanitized = sanitizeHeaders(headers);

      expect(sanitized["authorization"]).toBe("[REDACTED]");
      expect(sanitized["cookie"]).toBe("[REDACTED]");
      expect(sanitized["user-agent"]).toBe("RovixTest/1.0");
    });

    it("redacts connection strings and bearer tokens in strings", () => {
      const raw =
        "Error: connect to mongodb://root:mypassword@cluster0.net:27017/prod with Bearer eyJhbGciOi failed";
      const redacted = redactSecretsInString(raw);

      expect(redacted).not.toContain("mypassword");
      expect(redacted).toContain("[REDACTED]:[REDACTED]@cluster0.net");
      expect(redacted).toContain("Bearer [REDACTED]");
    });
  });

  describe("7. Observability Context & Opt-in AsyncLocalStorage", () => {
    it("associates and retrieves trace and span from context objects", () => {
      const ctx = {};
      const spanContext: TraceContext = {
        spanId: "1111222233334444",
        traceFlags: 1,
        traceId: "aaaabbbbccccddddeeeeffff00001111",
      };
      const tracer = new Tracer("ctx-test");
      const span = tracer.startSpan("ctx-span");
      expect(span.name).toBe("ctx-span");

      expect(getActiveSpan(ctx)).toBeUndefined();
      expect(hasActiveSpan(ctx)).toBe(false);
      expect(getTraceContext(ctx)).toBeUndefined();

      const span2 = tracer.startSpan("test", {}, spanContext);
      expect(span2.spanContext.traceId).toBe(spanContext.traceId);
    });

    it("supports opt-in AsyncLocalStorage ambient context preservation", async () => {
      expect(isAsyncLocalStorageEnabled()).toBe(false);
      enableAsyncLocalStorage();
      expect(isAsyncLocalStorageEnabled()).toBe(true);

      const tracer = new Tracer("als-test");
      const span = tracer.startSpan("async-span");

      await runWithSpan(span, async () => {
        expect(getCurrentSpan()).toBe(span);
        expect(getCurrentTraceContext()?.traceId).toBe(span.spanContext.traceId);

        // Nested async promise
        await new Promise((resolve) => setTimeout(resolve, 5));
        expect(getCurrentSpan()?.name).toBe("async-span");
      });

      expect(getCurrentSpan()).toBeUndefined();
      disableAsyncLocalStorage();
      expect(isAsyncLocalStorageEnabled()).toBe(false);
    });
  });

  describe("8. HTTP Lifecycle Middleware Integration", () => {
    it("processes incoming request, extracts W3C header, injects response header, and records metrics", async () => {
      const spanExporter = new InMemorySpanExporter();
      const manager = createObservabilityManager({
        serviceName: "user-service",
        spanExporters: [spanExporter],
      });

      const mw = observability(manager);
      const incomingTraceParent = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01";
      const request = createFakeHttpRequest({
        headers: { traceparent: incomingTraceParent },
        method: "GET",
        url: "/users/42?token=secret123",
      });

      const context = {
        request,
        route: { path: "/users/:id" },
      };

      const response = await mw(context, () => {
        // Assert context attachment during request
        const activeSpan = getActiveSpan(context);
        expect(activeSpan).toBeDefined();
        expect(activeSpan?.spanContext.traceId).toBe("4bf92f3577b34da6a3ce929d0e0e4736");
        expect(activeSpan?.parentSpanId).toBe("00f067aa0ba902b7");

        return Promise.resolve({
          body: '{"id":42}',
          headers: { "content-type": "application/json" },
          statusCode: 200,
        });
      });

      // Assert response headers include traceparent
      expect(response.headers?.["traceparent"]).toBeDefined();
      expect(response.headers?.["traceparent"]).toContain("4bf92f3577b34da6a3ce929d0e0e4736");

      // Assert span recorded
      const finished = spanExporter.getFinishedSpans();
      expect(finished.length).toBe(1);
      const span = finished[0];
      expect(span).toBeDefined();
      if (span === undefined) {
        return;
      }
      expect(span.name).toBe("GET /users/:id");
      expect(span.attributes["http.route"]).toBe("/users/:id");
      expect(span.attributes["http.response.status_code"]).toBe(200);
      expect(span.status.code).toBe(SpanStatusCode.OK);

      // Assert metrics recorded
      const metrics = manager.metrics.getMetrics();
      const requestCount = metrics.find((m) => m.name === "http.server.request.count");
      expect(requestCount?.values[0]?.value).toBe(1);
      const durationMetric = metrics.find((m) => m.name === "http.server.request.duration");
      expect(durationMetric?.values.length).toBe(1);

      await manager.shutdown();
    });

    it("generates a new root trace when incoming traceparent is invalid", async () => {
      const spanExporter = new InMemorySpanExporter();
      const manager = createObservabilityManager({
        spanExporters: [spanExporter],
      });

      const mw = observability(manager);
      const request = createFakeHttpRequest({
        headers: { traceparent: "garbage-invalid-header" },
        method: "POST",
        url: "/orders",
      });

      const context = { request };

      const response = await mw(context, () =>
        Promise.resolve({
          statusCode: 201,
        }),
      );

      expect(response.statusCode).toBe(201);
      const span = spanExporter.getFinishedSpans()[0];
      expect(span).toBeDefined();
      if (span === undefined) {
        return;
      }
      expect(isValidTraceId(span.spanContext.traceId)).toBe(true);
      expect(span.parentSpanId).toBeUndefined();

      await manager.shutdown();
    });

    it("records exception and updates metrics when handler throws", async () => {
      const spanExporter = new InMemorySpanExporter();
      const manager = createObservabilityManager({
        spanExporters: [spanExporter],
      });

      const mw = observability(manager);
      const request = createFakeHttpRequest({
        method: "GET",
        url: "/fail",
      });
      const context = { request, route: { path: "/fail" } };

      await expect(
        mw(context, () => {
          throw new HttpError(500, "Handler error occurred");
        }),
      ).rejects.toThrow("Handler error occurred");

      const span = spanExporter.getFinishedSpans()[0];
      expect(span).toBeDefined();
      if (span === undefined) {
        return;
      }
      expect(span.status.code).toBe(SpanStatusCode.ERROR);
      expect(span.attributes["http.response.status_code"]).toBe(500);

      const metrics = manager.metrics.getMetrics();
      const errorMetric = metrics.find((m) => m.name === "http.server.errors.count");
      expect(errorMetric?.values[0]?.value).toBe(1);

      await manager.shutdown();
    });

    it("handles aborted requests gracefully", async () => {
      const spanExporter = new InMemorySpanExporter();
      const manager = createObservabilityManager({
        spanExporters: [spanExporter],
      });

      const mw = observability(manager);
      const controller = new AbortController();
      const request = createFakeHttpRequest({
        method: "GET",
        signal: controller.signal,
        url: "/slow",
      });

      const context = { request };

      const responsePromise = mw(context, () => {
        controller.abort("client closed connection");
        return Promise.resolve({ statusCode: 200 });
      });

      await responsePromise;
      const span = spanExporter.getFinishedSpans()[0];
      expect(span).toBeDefined();
      if (span === undefined) {
        return;
      }
      const abortEvent = span.events.find((e) => e.name === "request.aborted");
      expect(abortEvent).toBeDefined();

      await manager.shutdown();
    });
  });

  describe("9. Pino Logger Correlation", () => {
    it("correlates request traceId and spanId into Pino child logger", async () => {
      const logStream = new MemoryLogStream();
      const pinoLogger = createLogger({
        base: null,
        destination: logStream,
        level: "trace",
        timestamp: false,
      });

      const spanExporter = new InMemorySpanExporter();
      const manager = createObservabilityManager({
        spanExporters: [spanExporter],
      });

      const obsMw = observability(manager);
      const logMw = requestLogger({ logger: pinoLogger });

      const request = createFakeHttpRequest({
        headers: { "x-request-id": "req-custom-999" },
        method: "GET",
        url: "/correlated",
      });

      const context: { request: HttpRequest; logger?: unknown } = { request };

      // Compose: observability wraps requestLogger
      await obsMw(context, () => {
        return logMw(context, () => {
          const childLog = context.logger as { info: (msg: string) => void };
          childLog.info("inside handler logic");
          return Promise.resolve({ statusCode: 200 });
        });
      });

      // Find the log entry produced inside the handler
      const insideEntry = logStream.entries.find((e) => e["msg"] === "inside handler logic");
      expect(insideEntry).toBeDefined();
      expect(insideEntry?.["reqId"]).toBe("req-custom-999");
      expect(insideEntry?.["traceId"]).toBeDefined();
      expect(insideEntry?.["spanId"]).toBeDefined();

      const span = spanExporter.getFinishedSpans()[0];
      expect(span).toBeDefined();
      if (span === undefined) {
        return;
      }
      expect(insideEntry?.["traceId"]).toBe(span.spanContext.traceId);
      expect(insideEntry?.["spanId"]).toBe(span.spanContext.spanId);

      await manager.shutdown();
    });
  });

  describe("10. Feature & DI System Integration", () => {
    it("registers observability providers into DI container and flushes on shutdown", async () => {
      const spanExporter = new InMemorySpanExporter();
      const feature = createObservabilityFeature({
        serviceName: "di-service",
        spanExporters: [spanExporter],
      });

      const app = createApplication({
        configuration: { input: {}, validate: (v) => v },
        features: [feature],
      });

      await app.initialize();

      const tracer = app.container.get(TRACER_TOKEN);
      const metrics = app.container.get(METRICS_TOKEN);
      const manager = app.container.get(OBSERVABILITY_TOKEN);

      expect(tracer).toBeDefined();
      expect(metrics).toBeDefined();
      expect(manager).toBeDefined();

      tracer.startSpan("di-span").end();
      expect(spanExporter.getFinishedSpans().length).toBe(1);

      await app.shutdown();
    });
  });

  describe("11. Real HTTP Application Integration Test", () => {
    it("runs an end-to-end HTTP server with observability and metrics endpoint", async () => {
      const spanExporter = new InMemorySpanExporter();
      const manager = createObservabilityManager({
        serviceName: "e2e-app",
        spanExporters: [spanExporter],
      });

      const app = createNodeHttpApplication({
        configuration: { input: {}, validate: (v) => v },
        http: { host: "127.0.0.1", port: 0 },
        observability: observability(manager),
      });

      app.get("/api/items/:id", (ctx) => {
        expect(ctx.trace).toBeDefined();
        expect(ctx.span).toBeDefined();
        expect(ctx.metrics).toBeDefined();
        return ctx.json({ item: ctx.params["id"] });
      });

      app.get("/metrics", createPrometheusMetricsHandler(manager.metrics));

      await app.listen();
      const address = app.address;
      expect(address).toBeDefined();

      // 1. Send request to /api/items/101
      const itemResponse = await new Promise<{
        body: string;
        headers: Record<string, string | string[]>;
      }>((resolve, reject) => {
        const req = httpGet(
          {
            host: "127.0.0.1",
            path: "/api/items/101",
            port: address?.port,
          },
          (res) => {
            const chunks: Buffer[] = [];
            res.on("data", (chunk: Buffer | Uint8Array | string) => {
              chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
            });
            res.on("end", () => {
              resolve({
                body: Buffer.concat(chunks).toString("utf8"),
                headers: res.headers as Record<string, string | string[]>,
              });
            });
          },
        );
        req.on("error", reject);
      });

      expect(JSON.parse(itemResponse.body)).toEqual({ item: "101" });
      expect(itemResponse.headers["traceparent"]).toBeDefined();

      // 2. Fetch /metrics endpoint
      const metricsResponse = await new Promise<string>((resolve, reject) => {
        const req = httpGet(
          {
            host: "127.0.0.1",
            path: "/metrics",
            port: address?.port,
          },
          (res) => {
            const chunks: Buffer[] = [];
            res.on("data", (chunk: Buffer | Uint8Array | string) => {
              chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
            });
            res.on("end", () => {
              resolve(Buffer.concat(chunks).toString("utf8"));
            });
          },
        );
        req.on("error", reject);
      });

      expect(metricsResponse).toContain("http_server_request_count");
      expect(metricsResponse).toContain('http_route="/api/items/:id"');

      // 3. Inspect captured span
      const finishedSpans = spanExporter.getFinishedSpans();
      const apiSpan = finishedSpans.find((s) => s.attributes["http.route"] === "/api/items/:id");
      expect(apiSpan).toBeDefined();
      expect(apiSpan?.name).toBe("GET /api/items/:id");
      expect(apiSpan?.status.code).toBe(SpanStatusCode.OK);

      await app.shutdown();
      await manager.shutdown();
    });

    it("supports attachObservability helper on application", async () => {
      const spanExporter = new InMemorySpanExporter();
      const app = createNodeHttpApplication({
        configuration: { input: {}, validate: (v) => v },
        http: { host: "127.0.0.1", port: 0 },
      });

      const manager = attachObservability(app, {
        serviceName: "attach-test",
        spanExporters: [spanExporter],
      });

      app.get("/hello", (ctx) => ctx.text("world"));

      await app.listen();
      const address = app.address;

      const body = await new Promise<string>((resolve, reject) => {
        const req = httpGet({ host: "127.0.0.1", path: "/hello", port: address?.port }, (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (c: Buffer | Uint8Array | string) => {
            chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
          });
          res.on("end", () => {
            resolve(Buffer.concat(chunks).toString("utf8"));
          });
        });
        req.on("error", reject);
      });

      expect(body).toBe("world");
      expect(spanExporter.getFinishedSpans().length).toBe(1);

      await app.shutdown();
      await manager.shutdown();
    });
  });
});
