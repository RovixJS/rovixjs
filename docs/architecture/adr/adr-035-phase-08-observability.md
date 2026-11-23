# ADR-035: Phase 08 Observability, Distributed Tracing, and Metrics Foundation

Status: Accepted  
Requirements: PKG-024, METRIC-001, OBS-001, PERF-009, DEPLOY-006, SEC-004

## Context

Production services require robust observability to understand request behavior, measure latency distributions, diagnose distributed transaction failures, and monitor health under load. Prior to Phase 08, RovixJS provided structured logging through `@rovixjs-internal/logger-pino`, but lacked unified distributed tracing, OpenTelemetry interoperability, standard HTTP server metrics, and correlated telemetry across the request lifecycle.

Standard industry solutions often introduce heavyweight dependencies (e.g. `@opentelemetry/sdk-node`, large metric registries) that violate RovixJS's lightweight, zero-dependency core principles (`VISION-003`, `VISION-004`, `ARCH-010`). Furthermore, mandatory `AsyncLocalStorage` usage introduces measureable request hot-path overhead (`PERF-009`).

RovixJS requires a high-performance, modular observability foundation that satisfies:

1. **Zero Runtime Dependencies**: The core observability package (`@rovixjs-internal/observability`) must rely solely on Node.js built-ins (`node:crypto`, `node:perf_hooks`, `node:async_hooks`).
2. **OpenTelemetry & W3C Standards Compatibility**: Full support for W3C Trace Context (`traceparent`, `tracestate`) and standard OTel semantic conventions and span statuses, without mandating third-party SDK dependencies.
3. **Telemetry Triad Correlation**: Seamless correlation between Traces (Trace ID, Span ID), Logs (via `@rovixjs-internal/logger-pino`), and Metrics.
4. **Cardinality & Privacy Protections**: Strict protection against unbounded metric label cardinality and automatic redaction of sensitive credentials, query parameters, and headers.
5. **Zero-Overhead Opt-In Architecture**: Zero performance penalty when disabled; opt-in `AsyncLocalStorage` context propagation; explicit request-level context propagation by default.

## Decisions

1. **Package Architecture (`@rovixjs-internal/observability`)**:
   Establish `@rovixjs-internal/observability` as the official observability package. It provides tracing primitives (Tracer, Span, Sampler, SpanProcessor, SpanExporter), metrics primitives (Counter, UpDownCounter/Gauge, Histogram, MetricsRegistry), W3C Trace Context parsers, semantic conventions, and Prometheus exposition format.

2. **W3C Trace Context & Semantic Conventions**:
   Implement standard W3C Trace Context header parsing (`traceparent` version-traceId-parentSpanId-traceFlags) with strict validation. Invalid headers safely fallback to generated root traces without throwing. Implement standard OpenTelemetry span attributes (`http.request.method`, `http.response.status_code`, `http.route`, `url.path`, `network.peer.address`) and span statuses (`UNSET`, `OK`, `ERROR`).

3. **Pluggable Samplers & Processors**:
   Provide standard samplers (`AlwaysOnSampler`, `AlwaysOffSampler`, `ParentBasedSampler`, `TraceIdRatioBasedSampler`) and span processors (`SimpleSpanProcessor`, `BatchSpanProcessor`) with clean batch flushing and timeout guarantees.

4. **Metrics Foundation & Cardinality Protection**:
   Provide standard HTTP server metrics (`http.server.request.count`, `http.server.request.duration`, `http.server.active_requests`, `http.server.errors.count`). Prohibit raw request URLs in metric labels; normalize routes to matched route templates (e.g. `/users/:id`) or `'UNMATCHED'`. Support Prometheus text exposition format natively without third-party dependencies.

5. **Pino Logger Correlation**:
   Integrate with `@rovixjs-internal/logger-pino` by extracting active `traceId` and `spanId` from request context and binding them directly into request-scoped child loggers (`{ reqId, traceId, spanId }`).

6. **Lifecycle & Exporter Resource Management**:
   Integrate observability shutdown into Core's reverse resource manager. On server shutdown, span processors and metric exporters flush and terminate cleanly within application shutdown deadlines.

7. **Extensibility & OTel Bridge**:
   Expose standard exporter interfaces (`SpanExporter`, `MetricExporter`). Provide `InMemorySpanExporter`, `ConsoleSpanExporter`, and open contract interfaces compatible with OpenTelemetry SDK exporters.

## Consequences

- Applications gain end-to-end distributed tracing, Prometheus-compatible metrics, and correlated structured logs.
- The framework core remains dependency-free and ultra-lightweight.
- Metric label cardinality is bounded and secure against Denial of Service memory exhaustion.
- Developers can inspect traces and metrics locally in memory or route them to production collectors.
