import { sanitizeSpanAttributes } from "./redact.js";

import type {
  CounterValueSnapshot,
  HistogramValueSnapshot,
  MetricAttributeValue,
  MetricExporter,
  MetricSnapshot,
  ReadableSpan,
  SpanAttributeValue,
  SpanExporter,
} from "./contracts.js";
import type { MetricsRegistry } from "./metrics.js";

export interface OtlpHttpExporterOptions {
  readonly endpoint: string;
  readonly headers?: Readonly<Record<string, string>> | undefined;
  readonly onError?: ((error: unknown) => void) | undefined;
  readonly resourceAttributes?: Readonly<Record<string, SpanAttributeValue>> | undefined;
  readonly serviceName?: string | undefined;
  readonly serviceVersion?: string | undefined;
  readonly timeoutMs?: number | undefined;
}

interface OtlpKeyValue {
  readonly key: string;
  readonly value:
    | { readonly stringValue: string }
    | { readonly intValue: string }
    | { readonly doubleValue: number }
    | { readonly boolValue: boolean }
    | { readonly arrayValue: { readonly values: readonly OtlpPrimitiveValue[] } };
}

type OtlpPrimitiveValue =
  | { readonly stringValue: string }
  | { readonly intValue: string }
  | { readonly doubleValue: number }
  | { readonly boolValue: boolean };

function toOtlpPrimitive(value: string | number | boolean): OtlpPrimitiveValue {
  if (typeof value === "boolean") {
    return { boolValue: value };
  }
  if (typeof value === "number") {
    return Number.isInteger(value) ? { intValue: String(value) } : { doubleValue: value };
  }
  return { stringValue: value };
}

function toOtlpAttributes(
  attributes: Readonly<Record<string, SpanAttributeValue | MetricAttributeValue>>,
): readonly OtlpKeyValue[] {
  const result: OtlpKeyValue[] = [];
  for (const [key, value] of Object.entries(attributes)) {
    if (Array.isArray(value)) {
      const items = value as readonly (string | number | boolean)[];
      result.push({
        key,
        value: {
          arrayValue: {
            values: items.map((item) => toOtlpPrimitive(item)),
          },
        },
      });
    } else {
      result.push({
        key,
        value: toOtlpPrimitive(value as string | number | boolean),
      });
    }
  }
  return result;
}

function buildResourceAttributes(options: OtlpHttpExporterOptions): readonly OtlpKeyValue[] {
  const attrs: Record<string, SpanAttributeValue> = {
    ...(options.resourceAttributes ?? {}),
  };
  if (options.serviceName !== undefined) {
    attrs["service.name"] = options.serviceName;
  }
  if (options.serviceVersion !== undefined) {
    attrs["service.version"] = options.serviceVersion;
  }
  return toOtlpAttributes(sanitizeSpanAttributes(attrs));
}

function toUnixNanoString(msSinceOrigin: number): string {
  const safeMs = Number.isFinite(msSinceOrigin) && msSinceOrigin >= 0 ? msSinceOrigin : 0;
  return String(Math.round(safeMs * 1_000_000));
}

function validateEndpoint(endpoint: string): string {
  let parsed: URL;
  try {
    parsed = new URL(endpoint);
  } catch {
    throw new TypeError(`Invalid OTLP HTTP endpoint URL: "${endpoint}".`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new TypeError(`OTLP HTTP endpoint must use http: or https: scheme.`);
  }
  return parsed.toString();
}

/**
 * Zero-dependency OTLP/HTTP JSON SpanExporter (`application/json`).
 * Sanitizes span attributes before serialization and bounds outbound requests with `timeoutMs`.
 */
export class OtlpHttpSpanExporter implements SpanExporter {
  readonly #endpoint: string;
  readonly #headers: Readonly<Record<string, string>>;
  readonly #onError: ((error: unknown) => void) | undefined;
  readonly #resourceAttributes: readonly OtlpKeyValue[];
  readonly #serviceName: string;
  readonly #timeoutMs: number;
  readonly #inFlight = new Set<Promise<void>>();
  #isShutdown = false;

  constructor(options: OtlpHttpExporterOptions) {
    this.#endpoint = validateEndpoint(options.endpoint);
    this.#headers = Object.freeze({ ...(options.headers ?? {}) });
    this.#onError = options.onError;
    this.#serviceName = options.serviceName ?? "rovix-service";
    this.#timeoutMs = Math.max(100, Math.trunc(options.timeoutMs ?? 5000));
    this.#resourceAttributes = buildResourceAttributes({
      ...options,
      serviceName: this.#serviceName,
    });
  }

  async export(spans: readonly ReadableSpan[]): Promise<void> {
    if (this.#isShutdown || spans.length === 0) {
      return;
    }

    const originEpochMs = Date.now() - performance.now();
    const payload = {
      resourceSpans: [
        {
          resource: {
            attributes: this.#resourceAttributes,
          },
          scopeSpans: [
            {
              scope: {
                name: "@rovixjs/observability",
              },
              spans: spans.map((span) => {
                const startMs = originEpochMs + span.startTime;
                const endMs = originEpochMs + (span.endTime ?? span.startTime);
                const sanitized = sanitizeSpanAttributes(span.attributes);
                return {
                  attributes: toOtlpAttributes(sanitized),
                  endTimeUnixNano: toUnixNanoString(endMs),
                  events: span.events.map((evt) => ({
                    attributes:
                      evt.attributes !== undefined
                        ? toOtlpAttributes(
                            sanitizeSpanAttributes(
                              evt.attributes as Readonly<Record<string, SpanAttributeValue>>,
                            ),
                          )
                        : [],
                    name: evt.name,
                    timeUnixNano: toUnixNanoString(originEpochMs + evt.time),
                  })),
                  kind: span.kind + 1,
                  name: span.name,
                  ...(span.parentSpanId !== undefined ? { parentSpanId: span.parentSpanId } : {}),
                  spanId: span.spanContext.spanId,
                  startTimeUnixNano: toUnixNanoString(startMs),
                  status: {
                    code: span.status.code,
                    ...(span.status.message !== undefined ? { message: span.status.message } : {}),
                  },
                  traceId: span.spanContext.traceId,
                };
              }),
            },
          ],
        },
      ],
    };

    const requestTask = this.#postJson(payload);
    this.#inFlight.add(requestTask);
    try {
      await requestTask;
    } finally {
      this.#inFlight.delete(requestTask);
    }
  }

  async forceFlush(): Promise<void> {
    if (this.#inFlight.size > 0) {
      await Promise.allSettled([...this.#inFlight]);
    }
  }

  async shutdown(): Promise<void> {
    this.#isShutdown = true;
    await this.forceFlush();
  }

  async #postJson(body: unknown): Promise<void> {
    try {
      const response = await fetch(this.#endpoint, {
        body: JSON.stringify(body),
        headers: {
          "content-type": "application/json",
          ...this.#headers,
        },
        method: "POST",
        signal: AbortSignal.timeout(this.#timeoutMs),
      });
      if (!response.ok) {
        throw new Error(`OTLP span export failed with HTTP ${String(response.status)}.`);
      }
    } catch (error) {
      this.#reportError(error);
    }
  }

  #reportError(error: unknown): void {
    try {
      this.#onError?.(error);
    } catch {
      // Exporter error handlers must never crash callers
    }
  }
}

/**
 * Zero-dependency OTLP/HTTP JSON MetricExporter (`application/json`).
 */
export class OtlpHttpMetricExporter implements MetricExporter {
  readonly #endpoint: string;
  readonly #headers: Readonly<Record<string, string>>;
  readonly #onError: ((error: unknown) => void) | undefined;
  readonly #resourceAttributes: readonly OtlpKeyValue[];
  readonly #timeoutMs: number;
  readonly #inFlight = new Set<Promise<void>>();
  #isShutdown = false;

  constructor(options: OtlpHttpExporterOptions) {
    this.#endpoint = validateEndpoint(options.endpoint);
    this.#headers = Object.freeze({ ...(options.headers ?? {}) });
    this.#onError = options.onError;
    this.#timeoutMs = Math.max(100, Math.trunc(options.timeoutMs ?? 5000));
    this.#resourceAttributes = buildResourceAttributes({
      ...options,
      serviceName: options.serviceName ?? "rovix-service",
    });
  }

  async export(metrics: readonly MetricSnapshot[]): Promise<void> {
    if (this.#isShutdown || metrics.length === 0) {
      return;
    }

    const nowUnixNano = String(Date.now() * 1_000_000);
    const otlpMetrics = metrics.map((metric) => {
      if (metric.type === "histogram") {
        return {
          ...(metric.description !== undefined ? { description: metric.description } : {}),
          histogram: {
            aggregationTemporality: 2,
            dataPoints: (metric.values as readonly HistogramValueSnapshot[]).map((point) => ({
              attributes: toOtlpAttributes(point.attributes),
              bucketCounts: [...point.buckets.map((b) => String(b.count)), String(point.count)],
              count: String(point.count),
              explicitBounds: point.buckets.map((b) => b.boundary),
              max: point.max,
              min: point.min,
              sum: point.sum,
              timeUnixNano: nowUnixNano,
            })),
          },
          name: metric.name,
          ...(metric.unit !== undefined ? { unit: metric.unit } : {}),
        };
      }

      const dataPoints = (metric.values as readonly CounterValueSnapshot[]).map((point) => ({
        asDouble: point.value,
        attributes: toOtlpAttributes(point.attributes),
        timeUnixNano: nowUnixNano,
      }));

      if (metric.type === "counter") {
        return {
          ...(metric.description !== undefined ? { description: metric.description } : {}),
          name: metric.name,
          sum: {
            aggregationTemporality: 2,
            dataPoints,
            isMonotonic: true,
          },
          ...(metric.unit !== undefined ? { unit: metric.unit } : {}),
        };
      }

      return {
        ...(metric.description !== undefined ? { description: metric.description } : {}),
        gauge: { dataPoints },
        name: metric.name,
        ...(metric.unit !== undefined ? { unit: metric.unit } : {}),
      };
    });

    const payload = {
      resourceMetrics: [
        {
          resource: { attributes: this.#resourceAttributes },
          scopeMetrics: [
            {
              metrics: otlpMetrics,
              scope: { name: "@rovixjs/observability" },
            },
          ],
        },
      ],
    };

    const requestTask = this.#postJson(payload);
    this.#inFlight.add(requestTask);
    try {
      await requestTask;
    } finally {
      this.#inFlight.delete(requestTask);
    }
  }

  async forceFlush(): Promise<void> {
    if (this.#inFlight.size > 0) {
      await Promise.allSettled([...this.#inFlight]);
    }
  }

  async shutdown(): Promise<void> {
    this.#isShutdown = true;
    await this.forceFlush();
  }

  async #postJson(body: unknown): Promise<void> {
    try {
      const response = await fetch(this.#endpoint, {
        body: JSON.stringify(body),
        headers: {
          "content-type": "application/json",
          ...this.#headers,
        },
        method: "POST",
        signal: AbortSignal.timeout(this.#timeoutMs),
      });
      if (!response.ok) {
        throw new Error(`OTLP metric export failed with HTTP ${String(response.status)}.`);
      }
    } catch (error) {
      this.#reportError(error);
    }
  }

  #reportError(error: unknown): void {
    try {
      this.#onError?.(error);
    } catch {
      // Exporter error handlers must never crash callers
    }
  }
}

export interface PeriodicMetricReaderOptions {
  readonly exporter: MetricExporter;
  readonly exportIntervalMs?: number | undefined;
  readonly exportTimeoutMs?: number | undefined;
  readonly onError?: ((error: unknown) => void) | undefined;
  readonly registry: MetricsRegistry;
}

export interface PeriodicMetricReaderStats {
  readonly collectionsCompleted: number;
  readonly failedExports: number;
  readonly isShutdown: boolean;
}

/**
 * Periodically collects metrics from a {@link MetricsRegistry} and pushes them to a {@link MetricExporter}.
 */
export class PeriodicMetricReader {
  readonly #exporter: MetricExporter;
  readonly #registry: MetricsRegistry;
  readonly #intervalMs: number;
  readonly #timeoutMs: number;
  readonly #onError: ((error: unknown) => void) | undefined;
  #timer: NodeJS.Timeout | undefined;
  #isCollecting = false;
  #isShutdown = false;
  #collectionsCompleted = 0;
  #failedExports = 0;

  constructor(options: PeriodicMetricReaderOptions) {
    this.#exporter = options.exporter;
    this.#registry = options.registry;
    this.#intervalMs = Math.max(100, Math.trunc(options.exportIntervalMs ?? 15_000));
    this.#timeoutMs = Math.max(50, Math.trunc(options.exportTimeoutMs ?? 5_000));
    this.#onError = options.onError;

    this.#timer = setInterval(() => {
      void this.collect();
    }, this.#intervalMs);
    if (typeof this.#timer.unref === "function") {
      this.#timer.unref();
    }
  }

  getStats(): PeriodicMetricReaderStats {
    return Object.freeze({
      collectionsCompleted: this.#collectionsCompleted,
      failedExports: this.#failedExports,
      isShutdown: this.#isShutdown,
    });
  }

  async collect(): Promise<void> {
    if (this.#isShutdown || this.#isCollecting) {
      return;
    }

    this.#isCollecting = true;
    try {
      const snapshots = this.#registry.getMetrics();
      if (snapshots.length === 0) {
        return;
      }

      let timeoutHandle: NodeJS.Timeout | undefined;
      try {
        await Promise.race([
          Promise.resolve(this.#exporter.export(snapshots)),
          new Promise<never>((_resolve, reject) => {
            timeoutHandle = setTimeout(() => {
              reject(new Error(`Metric export timed out after ${String(this.#timeoutMs)}ms.`));
            }, this.#timeoutMs);
            if (typeof timeoutHandle.unref === "function") {
              timeoutHandle.unref();
            }
          }),
        ]);
        this.#collectionsCompleted += 1;
      } finally {
        if (timeoutHandle !== undefined) {
          clearTimeout(timeoutHandle);
        }
      }
    } catch (error) {
      this.#failedExports += 1;
      try {
        this.#onError?.(error);
      } catch {
        // Ignore callback failure
      }
    } finally {
      this.#isCollecting = false;
    }
  }

  async forceFlush(): Promise<void> {
    await this.collect();
    try {
      await this.#exporter.forceFlush();
    } catch (error) {
      try {
        this.#onError?.(error);
      } catch {
        // Ignore
      }
    }
  }

  async shutdown(): Promise<void> {
    if (this.#isShutdown) {
      return;
    }
    if (this.#timer !== undefined) {
      clearInterval(this.#timer);
      this.#timer = undefined;
    }
    await this.forceFlush();
    this.#isShutdown = true;
    try {
      await this.#exporter.shutdown();
    } catch (error) {
      try {
        this.#onError?.(error);
      } catch {
        // Ignore
      }
    }
  }
}
