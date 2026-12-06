import { performance } from "node:perf_hooks";

import {
  DEFAULT_REDACT_QUERY_KEYS,
  parseTraceParent,
  redactSecretsInString,
  sanitizeQueryString,
  sanitizeSpanAttributes,
  serializeTraceParent,
  setTraceContext,
  type ReadableSpan,
  type SpanExporter,
  type TraceContext,
} from "@rovixjs/observability";

import { OtelConfigurationError } from "./errors.js";

import type {
  OpenTelemetryOptions,
  OtelApiModule,
  OtelContextLike,
  OtelHttpInstruments,
  OtelMeterLike,
  OtelSpanLike,
  OtelTracerLike,
} from "./contracts.js";
import type {
  HttpMiddleware,
  HttpRequest,
  HttpResponse,
  HttpResponseHeaderValue,
} from "@rovixjs/http";

export async function loadOtelApi(): Promise<OtelApiModule> {
  try {
    const moduleSpecifier: string = "@opentelemetry/api";
    const mod = (await import(moduleSpecifier)) as unknown as OtelApiModule;
    if (typeof mod.trace !== "object" || typeof mod.metrics !== "object") {
      throw new Error("Invalid @opentelemetry/api module shape.");
    }
    return mod;
  } catch (cause) {
    throw new OtelConfigurationError(
      "ROVIX_OTEL_API_MISSING",
      'Optional peer dependency "@opentelemetry/api" is not installed. Run "pnpm add @opentelemetry/api" or disable OpenTelemetry integration.',
      cause,
    );
  }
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
  if (typeof context === "object" && context !== null && "route" in context) {
    const route = (context as { route?: { path?: string } }).route;
    if (typeof route?.path === "string" && route.path.length > 0) {
      return route.path;
    }
  }
  return "UNMATCHED";
}

function createHeaderCarrier(
  headers: Readonly<Record<string, string | readonly string[] | undefined>>,
): Record<string, string> {
  const carrier = Object.create(null) as Record<string, string>;
  for (const [k, v] of Object.entries(headers)) {
    if (v === undefined) {
      continue;
    }
    const lower = k.toLowerCase();
    // Never pass auth/cookie headers into arbitrary propagators
    if (lower === "authorization" || lower === "cookie" || lower === "set-cookie") {
      continue;
    }
    carrier[lower] = Array.isArray(v) ? v.join(",") : String(v);
  }
  return carrier;
}

/**
 * Coordinates `@opentelemetry/api` tracing and metrics with strict secret redaction,
 * bounded metric cardinality, and duplicate-span prevention.
 */
export class OtelTelemetryManager {
  readonly enabled: boolean;
  readonly tracingEnabled: boolean;
  readonly metricsEnabled: boolean;
  readonly serviceName: string;
  readonly serviceVersion: string;
  readonly avoidDuplicateHttpSpans: boolean;
  readonly propagateResponseHeaders: boolean;
  readonly redactQueryKeys: readonly string[];

  readonly #options: OpenTelemetryOptions;
  #api: OtelApiModule | undefined;
  #tracer: OtelTracerLike | undefined;
  #meter: OtelMeterLike | undefined;
  #instruments: OtelHttpInstruments | undefined;
  #initPromise: Promise<void> | undefined;
  #initialized = false;
  #unavailable = false;

  constructor(options: OpenTelemetryOptions = {}) {
    this.#options = options;
    this.enabled = options.enabled ?? true;
    this.tracingEnabled = this.enabled && (options.tracing ?? true);
    this.metricsEnabled = this.enabled && (options.metrics ?? true);
    this.serviceName = options.serviceName ?? "rovix-service";
    this.serviceVersion = options.serviceVersion ?? "0.0.0";
    this.avoidDuplicateHttpSpans = options.avoidDuplicateHttpSpans ?? true;
    this.propagateResponseHeaders = options.propagateResponseHeaders ?? true;
    this.redactQueryKeys = options.redactQueryKeys ?? DEFAULT_REDACT_QUERY_KEYS;

    if (options.tracer !== undefined) {
      this.#tracer = options.tracer;
    }
    if (options.meter !== undefined) {
      this.#meter = options.meter;
    }
  }

  get tracer(): OtelTracerLike | undefined {
    return this.#tracer;
  }

  get meter(): OtelMeterLike | undefined {
    return this.#meter;
  }

  async initialize(): Promise<void> {
    if (!this.enabled || this.#initialized || this.#unavailable) {
      return;
    }
    if (this.#initPromise !== undefined) {
      return this.#initPromise;
    }

    this.#initPromise = (async () => {
      try {
        const api = await loadOtelApi();
        this.#api = api;

        if (this.tracingEnabled && this.#tracer === undefined) {
          this.#tracer =
            this.#options.tracerProvider !== undefined
              ? this.#options.tracerProvider.getTracer(this.serviceName, this.serviceVersion)
              : api.trace.getTracer(this.serviceName, this.serviceVersion);
        }

        if (this.metricsEnabled && this.#meter === undefined) {
          this.#meter =
            this.#options.meterProvider !== undefined
              ? this.#options.meterProvider.getMeter(this.serviceName, this.serviceVersion)
              : api.metrics.getMeter(this.serviceName, this.serviceVersion);
        }

        if (this.metricsEnabled && this.#meter !== undefined) {
          this.#instruments = {
            activeRequests: this.#meter.createUpDownCounter("http.server.active_requests", {
              description: "Number of active in-flight HTTP requests.",
            }),
            errorCount: this.#meter.createCounter("http.server.errors.count", {
              description: "Total number of HTTP server request errors.",
            }),
            requestCount: this.#meter.createCounter("http.server.request.count", {
              description: "Total number of HTTP requests received.",
            }),
            requestDuration: this.#meter.createHistogram("http.server.request.duration", {
              description: "Duration of HTTP request processing in seconds.",
              unit: "s",
            }),
          };
        }

        this.#initialized = true;
      } catch (error) {
        if (this.#options.optional === true) {
          this.#unavailable = true;
          this.#reportError(error);
          return;
        }
        throw error;
      } finally {
        this.#initPromise = undefined;
      }
    })();

    return this.#initPromise;
  }

  getInstruments(): OtelHttpInstruments | undefined {
    return this.#instruments;
  }

  getApi(): OtelApiModule | undefined {
    return this.#api;
  }

  async withSpan<T>(
    name: string,
    fn: (span: OtelSpanLike | undefined) => Promise<T> | T,
    attributes?: Record<string, string | number | boolean>,
  ): Promise<T> {
    if (!this.tracingEnabled) {
      return fn(undefined);
    }
    await this.initialize();
    const api = this.#api;
    const tracer = this.#tracer;
    if (api === undefined || tracer === undefined) {
      return fn(undefined);
    }

    const safeAttrs = attributes !== undefined ? sanitizeSpanAttributes(attributes) : undefined;
    return tracer.startActiveSpan(
      name,
      safeAttrs !== undefined ? { attributes: safeAttrs } : {},
      async (span) => {
        try {
          const result = await fn(span);
          span.setStatus({ code: api.SpanStatusCode.OK });
          return result;
        } catch (error) {
          const msg =
            error instanceof Error ? redactSecretsInString(error.message) : "Operation failed";
          span.recordException(new Error(msg));
          span.setStatus({ code: api.SpanStatusCode.ERROR, message: msg });
          throw error;
        } finally {
          span.end();
        }
      },
    );
  }

  middleware<
    TContext extends {
      readonly request: HttpRequest;
      route?: { readonly path?: string | undefined } | undefined;
    } = {
      readonly request: HttpRequest;
      route?: { readonly path?: string | undefined } | undefined;
    },
  >(): HttpMiddleware<TContext> {
    return async (context: TContext, next: () => Promise<HttpResponse>): Promise<HttpResponse> => {
      if (!this.enabled || this.#unavailable) {
        return next();
      }

      if (!this.#initialized) {
        await this.initialize();
      }

      const api = this.#api;
      if (api === undefined) {
        return next();
      }

      const request = context.request;
      const { pathname, queryString } = parseUrlParts(request.url);
      const tracer = this.#tracer;
      const instruments = this.#instruments;

      instruments?.activeRequests.add(1, { "http.request.method": request.method });

      const startTime = performance.now();
      const activeOtelSpan = api.trace.getSpan(api.context.active());
      const traceTarget =
        this.tracingEnabled &&
        tracer !== undefined &&
        (!this.avoidDuplicateHttpSpans || activeOtelSpan === undefined)
          ? tracer
          : undefined;
      const ownsSpan = traceTarget !== undefined;

      const carrier = createHeaderCarrier(request.headers);
      let extractedCtx: OtelContextLike = api.propagation.extract(api.context.active(), carrier);

      if (api.trace.getSpanContext(extractedCtx) === undefined) {
        const parsed = parseTraceParent(request.headers["traceparent"]);
        if (parsed !== undefined) {
          extractedCtx = api.trace.setSpanContext(extractedCtx, {
            isRemote: true,
            spanId: parsed.spanId,
            traceFlags: parsed.traceFlags,
            traceId: parsed.traceId,
          });
        }
      }

      const executeWithSpan = async (
        span: OtelSpanLike | undefined,
        activeCtx: OtelContextLike,
      ): Promise<HttpResponse> => {
        if (span !== undefined) {
          const sc = span.spanContext();
          const traceCtx: TraceContext = Object.freeze({
            isRemote: false,
            spanId: sc.spanId,
            traceFlags: sc.traceFlags,
            traceId: sc.traceId,
          });
          setTraceContext(context, traceCtx);
          setTraceContext(request, traceCtx);
        }

        let response: HttpResponse;
        try {
          response = await api.context.with(activeCtx, next);
        } catch (cause) {
          const durationSec = Math.max(0, performance.now() - startTime) / 1000;
          const routePattern = extractRoutePattern(context);

          if (span !== undefined) {
            const safeMsg =
              cause instanceof Error
                ? redactSecretsInString(cause.message)
                : "Internal Server Error";
            if (ownsSpan) {
              span.updateName(`${request.method} ${routePattern}`);
            }
            span.setAttribute("http.route", routePattern);
            span.setAttribute("http.response.status_code", 500);
            span.recordException(new Error(safeMsg));
            span.setStatus({ code: api.SpanStatusCode.ERROR, message: safeMsg });
            if (ownsSpan) {
              span.end();
            }
          }

          instruments?.activeRequests.add(-1, { "http.request.method": request.method });
          instruments?.requestCount.add(1, {
            "http.request.method": request.method,
            "http.response.status_code": 500,
            "http.route": routePattern,
          });
          instruments?.requestDuration.record(durationSec, {
            "http.request.method": request.method,
            "http.response.status_code": 500,
            "http.route": routePattern,
          });
          instruments?.errorCount.add(1, {
            "error.type": cause instanceof Error ? cause.name : "Error",
            "http.request.method": request.method,
            "http.route": routePattern,
          });

          throw cause;
        }

        const durationSec = Math.max(0, performance.now() - startTime) / 1000;
        const routePattern = extractRoutePattern(context);

        if (span !== undefined) {
          if (ownsSpan) {
            span.updateName(`${request.method} ${routePattern}`);
          }
          span.setAttribute("http.route", routePattern);
          span.setAttribute("http.response.status_code", response.statusCode);
          if (response.statusCode >= 500) {
            span.setStatus({
              code: api.SpanStatusCode.ERROR,
              message: `HTTP ${String(response.statusCode)}`,
            });
            instruments?.errorCount.add(1, {
              "error.type": `HTTP_${String(response.statusCode)}`,
              "http.request.method": request.method,
              "http.route": routePattern,
            });
          } else {
            span.setStatus({ code: api.SpanStatusCode.OK });
          }
          if (ownsSpan) {
            span.end();
          }
        }

        instruments?.activeRequests.add(-1, { "http.request.method": request.method });
        instruments?.requestCount.add(1, {
          "http.request.method": request.method,
          "http.response.status_code": response.statusCode,
          "http.route": routePattern,
        });
        instruments?.requestDuration.record(durationSec, {
          "http.request.method": request.method,
          "http.response.status_code": response.statusCode,
          "http.route": routePattern,
        });

        if (!this.propagateResponseHeaders || span === undefined) {
          return response;
        }

        const sc = span.spanContext();
        const responseHeaders = Object.create(null) as Record<string, HttpResponseHeaderValue>;
        if (response.headers !== undefined) {
          for (const [k, v] of Object.entries(response.headers)) {
            responseHeaders[k.toLowerCase()] = v;
          }
        }
        responseHeaders["traceparent"] = serializeTraceParent({
          spanId: sc.spanId,
          traceFlags: sc.traceFlags,
          traceId: sc.traceId,
        });

        return Object.freeze({
          ...(response.body !== undefined ? { body: response.body } : {}),
          headers: Object.freeze(responseHeaders),
          statusCode: response.statusCode,
        });
      };

      if (traceTarget !== undefined) {
        const sanitizedAttributes = sanitizeSpanAttributes({
          "http.request.method": request.method,
          "url.path": pathname,
          "url.query": sanitizeQueryString(queryString, this.redactQueryKeys),
          "url.scheme": "http",
        });

        const span = traceTarget.startSpan(
          `HTTP ${request.method}`,
          {
            attributes: sanitizedAttributes,
            kind: api.SpanKind.SERVER,
          },
          extractedCtx,
        );

        const nextCtx = api.trace.setSpan(extractedCtx, span);
        return executeWithSpan(span, nextCtx);
      }

      return executeWithSpan(activeOtelSpan, api.context.active());
    };
  }

  #reportError(error: unknown): void {
    try {
      this.#options.onError?.(error);
    } catch {
      // Ignore error hook failure
    }
  }
}

export function createOtelTelemetry(options: OpenTelemetryOptions = {}): OtelTelemetryManager {
  return new OtelTelemetryManager(options);
}

export function openTelemetry<
  TContext extends {
    readonly request: HttpRequest;
    route?: { readonly path?: string | undefined } | undefined;
  } = {
    readonly request: HttpRequest;
    route?: { readonly path?: string | undefined } | undefined;
  },
>(optionsOrManager: OpenTelemetryOptions | OtelTelemetryManager = {}): HttpMiddleware<TContext> {
  const manager =
    optionsOrManager instanceof OtelTelemetryManager
      ? optionsOrManager
      : new OtelTelemetryManager(optionsOrManager);
  return manager.middleware<TContext>();
}

/**
 * Adapts a RovixJS `SpanExporter` pipeline to forward completed spans to an `@opentelemetry/api` `Tracer`.
 */
export class OtelSpanBridgeExporter implements SpanExporter {
  readonly #tracer: OtelTracerLike;
  readonly #api: OtelApiModule;
  #isShutdown = false;

  constructor(tracer: OtelTracerLike, api: OtelApiModule) {
    this.#tracer = tracer;
    this.#api = api;
  }

  export(spans: readonly ReadableSpan[]): void {
    if (this.#isShutdown) {
      return;
    }

    const originEpochMs = Date.now() - performance.now();
    for (const rSpan of spans) {
      const sanitizedAttrs = sanitizeSpanAttributes(rSpan.attributes);
      const otelSpan = this.#tracer.startSpan(rSpan.name, {
        attributes: sanitizedAttrs,
        kind: rSpan.kind,
        startTime: originEpochMs + rSpan.startTime,
      });

      if (rSpan.status.code === 2) {
        otelSpan.setStatus({
          code: this.#api.SpanStatusCode.ERROR,
          ...(rSpan.status.message !== undefined
            ? { message: redactSecretsInString(rSpan.status.message) }
            : {}),
        });
      } else if (rSpan.status.code === 1) {
        otelSpan.setStatus({ code: this.#api.SpanStatusCode.OK });
      }

      otelSpan.end(originEpochMs + (rSpan.endTime ?? rSpan.startTime));
    }
  }

  forceFlush(): void {
    // Synchronous forwarding to @opentelemetry/api tracer
  }

  shutdown(): void {
    this.#isShutdown = true;
  }
}
