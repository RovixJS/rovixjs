import { performance } from "node:perf_hooks";

import {
  runWithSpan,
  setActiveSpan,
  setMetricsRegistry,
  setTraceContext,
  setTracer,
} from "./context.js";
import {
  SpanKind,
  SpanStatusCode,
  type ObservabilityOptions,
  type Span,
  type SpanProcessor,
  type TraceContext,
} from "./contracts.js";
import { InMemorySpanExporter } from "./exporter.js";
import { MetricsRegistry } from "./metrics.js";
import { SimpleSpanProcessor } from "./processor.js";
import { DEFAULT_REDACT_QUERY_KEYS, redactSecretsInString, sanitizeQueryString } from "./redact.js";
import { ALWAYS_ON, ParentBasedSampler } from "./sampler.js";
import { Tracer } from "./tracer.js";
import { parseTraceParent, parseTraceState, serializeTraceParent } from "./w3c.js";

import type {
  HttpMiddleware,
  HttpRequest,
  HttpResponse,
  HttpResponseHeaderValue,
} from "@rovixjs/http";

export interface ObservabilityManager {
  readonly tracer: Tracer;
  readonly metrics: MetricsRegistry;
  shutdown(): Promise<void>;
  forceFlush(): Promise<void>;
}

export function createObservabilityManager(
  options: ObservabilityOptions = {},
): ObservabilityManager {
  const processors: SpanProcessor[] = [...(options.spanProcessors ?? [])];

  if (options.spanExporters !== undefined && options.spanExporters.length > 0) {
    for (const exporter of options.spanExporters) {
      processors.push(new SimpleSpanProcessor(exporter, { onExportError: options.onExportError }));
    }
  }

  // If no processors or exporters configured, add default in-memory exporter for safe diagnostics
  if (processors.length === 0) {
    processors.push(new SimpleSpanProcessor(new InMemorySpanExporter()));
  }

  const sampler = options.sampler ?? (options.serviceName ? new ParentBasedSampler() : ALWAYS_ON);
  const tracer = new Tracer(options.serviceName ?? "rovix-http-server", "0.0.0", {
    processors,
    sampler,
  });

  const metrics = new MetricsRegistry({
    exporters: options.metricExporters,
    maxCardinality: options.maxMetricCardinality,
    onExportError: options.onExportError,
  });

  return Object.freeze({
    metrics,
    tracer,
    async forceFlush(): Promise<void> {
      for (const processor of processors) {
        await processor.forceFlush();
      }
      await metrics.flush();
    },
    async shutdown(): Promise<void> {
      for (const processor of processors) {
        await processor.shutdown();
      }
      await metrics.shutdown();
    },
  });
}

function parseUrlParts(url: string): { pathname: string; queryString: string } {
  const queryIndex = url.indexOf("?");
  if (queryIndex === -1) {
    return { pathname: url, queryString: "" };
  }
  return {
    pathname: url.slice(0, queryIndex),
    queryString: url.slice(queryIndex + 1),
  };
}

function extractRoutePattern(context: unknown): string {
  if (typeof context === "object" && context !== null) {
    if ("route" in context) {
      const route = (context as { route?: { path?: string } }).route;
      if (typeof route?.path === "string" && route.path.length > 0) {
        return route.path;
      }
    }
  }
  return "UNMATCHED";
}

/**
 * Observability middleware for RovixJS HTTP request lifecycle.
 */
export function observability<
  TContext extends {
    readonly request: HttpRequest;
    route?: { readonly path?: string | undefined } | undefined;
  } = {
    readonly request: HttpRequest;
    route?: { readonly path?: string | undefined } | undefined;
  },
>(options: ObservabilityOptions | ObservabilityManager = {}): HttpMiddleware<TContext> {
  const manager: ObservabilityManager =
    "tracer" in options && "metrics" in options ? options : createObservabilityManager(options);

  const tracer = manager.tracer;
  const metrics = manager.metrics;

  // Standard OpenTelemetry HTTP Server Metrics
  const requestsTotal = metrics.createCounter("http.server.request.count", {
    description: "Total number of HTTP requests received.",
  });
  const requestDuration = metrics.createHistogram("http.server.request.duration", {
    boundaries: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
    description: "Duration of HTTP request processing in seconds.",
    unit: "s",
  });
  const activeRequestsGauge = metrics.createGauge("http.server.active_requests", {
    description: "Number of active in-flight HTTP requests.",
  });
  const errorCount = metrics.createCounter("http.server.errors.count", {
    description: "Total number of HTTP server request errors.",
  });

  const redactQueryKeysList =
    (options as ObservabilityOptions).redactQueryKeys ?? DEFAULT_REDACT_QUERY_KEYS;
  const propagateHeaders = (options as ObservabilityOptions).propagateResponseHeaders ?? true;

  return async (context: TContext, next: () => Promise<HttpResponse>): Promise<HttpResponse> => {
    const request = context.request;
    const { pathname, queryString } = parseUrlParts(request.url);

    // 1. Trace Context Extraction (W3C traceparent / tracestate)
    const traceParentHeader = request.headers["traceparent"];
    const traceStateHeader = request.headers["tracestate"];

    let parentContext: TraceContext | undefined = parseTraceParent(traceParentHeader);
    if (parentContext !== undefined && traceStateHeader !== undefined) {
      const parsedState = parseTraceState(traceStateHeader);
      if (parsedState !== undefined) {
        parentContext = Object.freeze({
          ...parentContext,
          traceState: parsedState,
        });
      }
    }

    // 2. Start Root Server Span
    const spanName = `HTTP ${request.method}`;
    const span: Span = tracer.startSpan(
      spanName,
      {
        attributes: {
          "http.request.method": request.method,
          "network.peer.address":
            (request as unknown as { raw?: { socket?: { remoteAddress?: string } } }).raw?.socket
              ?.remoteAddress ?? "127.0.0.1",
          "url.path": pathname,
          "url.query": sanitizeQueryString(queryString, redactQueryKeysList),
          "url.scheme": "http",
        },
        kind: SpanKind.SERVER,
      },
      parentContext,
    );

    // 3. Request Context Attachment
    setActiveSpan(context, span);
    setActiveSpan(request, span);
    setTraceContext(context, span.spanContext);
    setTraceContext(request, span.spanContext);
    setMetricsRegistry(context, metrics);
    setMetricsRegistry(request, metrics);
    setTracer(context, tracer);
    setTracer(request, tracer);

    // Correlate with logger if present on context/request
    try {
      const existingLogger =
        (
          context as unknown as {
            logger?: { child?: (bindings: Record<string, unknown>) => unknown };
          }
        ).logger ??
        (
          request as unknown as {
            logger?: { child?: (bindings: Record<string, unknown>) => unknown };
          }
        ).logger;

      if (typeof existingLogger?.child === "function") {
        const correlatedChild = existingLogger.child({
          spanId: span.spanContext.spanId,
          traceId: span.spanContext.traceId,
        });
        (context as unknown as { logger?: unknown }).logger = correlatedChild;
        (request as unknown as { logger?: unknown }).logger = correlatedChild;
      }
    } catch {
      // Logger correlation failure must never disrupt request
    }

    // Increment active requests
    activeRequestsGauge.add(1, { "http.request.method": request.method });

    const startTime = performance.now();
    let isFinished = false;

    // Handle premature abort/disconnect
    const onAbort = (): void => {
      if (!isFinished && !span.ended) {
        span.addEvent("request.aborted", {
          "abort.reason":
            request.signal.reason !== undefined
              ? redactSecretsInString(String(request.signal.reason))
              : "aborted",
        });
        span.setStatus({ code: SpanStatusCode.ERROR, message: "Request aborted by client" });
      }
    };
    request.signal.addEventListener("abort", onAbort, { once: true });

    let response: HttpResponse;

    try {
      response = await runWithSpan(span, next);
    } catch (cause) {
      isFinished = true;
      request.signal.removeEventListener("abort", onAbort);

      const durationMs = Math.max(0, performance.now() - startTime);
      const durationSeconds = durationMs / 1000;
      const routePattern = extractRoutePattern(context);

      span.updateName(`${request.method} ${routePattern}`);
      span.setAttribute("http.route", routePattern);
      span.setAttribute("http.response.status_code", 500);
      span.recordException(cause);
      span.setStatus({
        code: SpanStatusCode.ERROR,
        message:
          cause instanceof Error ? redactSecretsInString(cause.message) : "Internal Server Error",
      });

      // Record metrics
      activeRequestsGauge.add(-1, { "http.request.method": request.method });
      requestsTotal.add(1, {
        "http.request.method": request.method,
        "http.response.status_code": 500,
        "http.route": routePattern,
      });
      requestDuration.record(durationSeconds, {
        "http.request.method": request.method,
        "http.response.status_code": 500,
        "http.route": routePattern,
      });
      errorCount.add(1, {
        "error.type": cause instanceof Error ? cause.name : "Error",
        "http.request.method": request.method,
        "http.route": routePattern,
      });

      if (!span.ended) {
        span.end();
      }

      throw cause;
    }

    isFinished = true;
    request.signal.removeEventListener("abort", onAbort);

    const durationMs = Math.max(0, performance.now() - startTime);
    const durationSeconds = durationMs / 1000;
    const routePattern = extractRoutePattern(context);

    span.updateName(`${request.method} ${routePattern}`);
    span.setAttribute("http.route", routePattern);
    span.setAttribute("http.response.status_code", response.statusCode);

    if (response.statusCode >= 500) {
      span.setStatus({
        code: SpanStatusCode.ERROR,
        message: `HTTP ${String(response.statusCode)}`,
      });
      errorCount.add(1, {
        "error.type": `HTTP_${String(response.statusCode)}`,
        "http.request.method": request.method,
        "http.route": routePattern,
      });
    } else {
      span.setStatus({ code: SpanStatusCode.OK });
    }

    // Record metrics
    activeRequestsGauge.add(-1, { "http.request.method": request.method });
    requestsTotal.add(1, {
      "http.request.method": request.method,
      "http.response.status_code": response.statusCode,
      "http.route": routePattern,
    });
    requestDuration.record(durationSeconds, {
      "http.request.method": request.method,
      "http.response.status_code": response.statusCode,
      "http.route": routePattern,
    });

    if (!span.ended) {
      span.end();
    }

    if (!propagateHeaders) {
      return response;
    }

    const responseHeaders = Object.create(null) as Record<string, HttpResponseHeaderValue>;
    if (response.headers !== undefined) {
      for (const [k, v] of Object.entries(response.headers)) {
        responseHeaders[k.toLowerCase()] = v;
      }
    }

    responseHeaders["traceparent"] = serializeTraceParent(span.spanContext);
    if (span.spanContext.traceState !== undefined) {
      responseHeaders["tracestate"] = span.spanContext.traceState;
    }

    return Object.freeze({
      ...(response.body !== undefined ? { body: response.body } : {}),
      ...(response.stream !== undefined ? { stream: response.stream } : {}),
      headers: Object.freeze(responseHeaders),
      statusCode: response.statusCode,
    });
  };
}

export interface ApplicationWithUse<TContext = unknown> {
  use(...middleware: readonly HttpMiddleware<TContext>[]): unknown;
}

/**
 * Attaches observability to an application via its .use() method.
 */
export function attachObservability<
  TContext extends { readonly request: HttpRequest } = { readonly request: HttpRequest },
>(app: ApplicationWithUse<TContext>, options?: ObservabilityOptions): ObservabilityManager {
  const manager = createObservabilityManager(options);
  app.use(observability(manager));
  return manager;
}
