/**
 * OpenTelemetry and W3C Trace Context compatible contracts and types.
 */

export const TRACE_FLAGS_SAMPLED = 0x01;
export const TRACE_FLAGS_NONE = 0x00;

export interface TraceContext {
  readonly traceId: string;
  readonly spanId: string;
  readonly traceFlags: number;
  readonly traceState?: string | undefined;
  readonly isRemote?: boolean | undefined;
}

export const SpanKind = {
  INTERNAL: 0,
  SERVER: 1,
  CLIENT: 2,
  PRODUCER: 3,
  CONSUMER: 4,
} as const;

export type SpanKind = (typeof SpanKind)[keyof typeof SpanKind];

export const SpanStatusCode = {
  UNSET: 0,
  OK: 1,
  ERROR: 2,
} as const;

export type SpanStatusCode = (typeof SpanStatusCode)[keyof typeof SpanStatusCode];

export interface SpanStatus {
  readonly code: SpanStatusCode;
  readonly message?: string | undefined;
}

export type SpanAttributeValue =
  string | number | boolean | readonly string[] | readonly number[] | readonly boolean[];

export type SpanAttributes = Readonly<Record<string, SpanAttributeValue>>;

export interface SpanEvent {
  readonly name: string;
  readonly time: number;
  readonly attributes?: Readonly<Record<string, unknown>> | undefined;
}

export interface ReadableSpan {
  readonly name: string;
  readonly kind: SpanKind;
  readonly spanContext: TraceContext;
  readonly parentSpanId?: string | undefined;
  readonly startTime: number;
  readonly endTime?: number | undefined;
  readonly durationMs?: number | undefined;
  readonly status: SpanStatus;
  readonly attributes: SpanAttributes;
  readonly events: readonly SpanEvent[];
  readonly ended: boolean;
}

export interface Span extends ReadableSpan {
  updateName(name: string): this;
  setAttribute(key: string, value: SpanAttributeValue): this;
  setAttributes(attributes: Record<string, SpanAttributeValue>): this;
  setStatus(status: SpanStatus): this;
  recordException(exception: unknown, time?: number): this;
  addEvent(name: string, attributes?: Record<string, unknown>, time?: number): this;
  end(endTime?: number): void;
  isRecording(): boolean;
}

export interface SpanOptions {
  readonly kind?: SpanKind | undefined;
  readonly attributes?: Record<string, SpanAttributeValue> | undefined;
  readonly startTime?: number | undefined;
  readonly parent?: TraceContext | undefined;
}

export const SamplingDecision = {
  NOT_RECORD: 0,
  RECORD_ONLY: 1,
  RECORD_AND_SAMPLE: 2,
} as const;

export type SamplingDecision = (typeof SamplingDecision)[keyof typeof SamplingDecision];

export interface SamplingResult {
  readonly decision: SamplingDecision;
  readonly attributes?: Readonly<Record<string, SpanAttributeValue>> | undefined;
}

export interface Sampler {
  shouldSample(
    parentContext: TraceContext | undefined,
    traceId: string,
    spanName: string,
    spanKind: SpanKind,
    attributes?: Readonly<Record<string, SpanAttributeValue>>,
  ): SamplingResult;
}

export interface SpanProcessor {
  onStart(span: Span, parentContext?: TraceContext): void;
  onEnd(span: ReadableSpan): void;
  shutdown(): Promise<void>;
  forceFlush(): Promise<void>;
}

export interface SpanExporter {
  export(spans: readonly ReadableSpan[]): Promise<void> | void;
  shutdown(): Promise<void> | void;
  forceFlush(): Promise<void> | void;
}

export type MetricAttributeValue = string | number | boolean;
export type MetricAttributes = Readonly<Record<string, MetricAttributeValue>>;

export interface MetricOptions {
  readonly description?: string | undefined;
  readonly unit?: string | undefined;
}

export interface HistogramOptions extends MetricOptions {
  readonly boundaries?: readonly number[] | undefined;
}

export interface Counter {
  readonly name: string;
  readonly description?: string | undefined;
  readonly unit?: string | undefined;
  add(value: number, attributes?: MetricAttributes): void;
}

export interface UpDownCounter {
  readonly name: string;
  readonly description?: string | undefined;
  readonly unit?: string | undefined;
  add(value: number, attributes?: MetricAttributes): void;
  set(value: number, attributes?: MetricAttributes): void;
}

export type Gauge = UpDownCounter;

export interface Histogram {
  readonly name: string;
  readonly description?: string | undefined;
  readonly unit?: string | undefined;
  readonly boundaries: readonly number[];
  record(value: number, attributes?: MetricAttributes): void;
}

export type MetricType = "counter" | "gauge" | "histogram";

export interface CounterValueSnapshot {
  readonly attributes: MetricAttributes;
  readonly value: number;
}

export interface HistogramBucketSnapshot {
  readonly boundary: number;
  readonly count: number;
}

export interface HistogramValueSnapshot {
  readonly attributes: MetricAttributes;
  readonly count: number;
  readonly sum: number;
  readonly min: number;
  readonly max: number;
  readonly buckets: readonly HistogramBucketSnapshot[];
}

export interface MetricSnapshot {
  readonly name: string;
  readonly type: MetricType;
  readonly description?: string | undefined;
  readonly unit?: string | undefined;
  readonly values: readonly (CounterValueSnapshot | HistogramValueSnapshot)[];
}

export interface MetricExporter {
  export(metrics: readonly MetricSnapshot[]): Promise<void> | void;
  shutdown(): Promise<void> | void;
  forceFlush(): Promise<void> | void;
}

export interface ObservabilityOptions {
  readonly serviceName?: string | undefined;
  readonly sampler?: Sampler | undefined;
  readonly spanProcessors?: readonly SpanProcessor[] | undefined;
  readonly spanExporters?: readonly SpanExporter[] | undefined;
  readonly metricExporters?: readonly MetricExporter[] | undefined;
  readonly onExportError?: ((error: unknown) => void) | undefined;
  readonly propagateResponseHeaders?: boolean | undefined;
  readonly redactHeaders?: readonly string[] | undefined;
  readonly redactQueryKeys?: readonly string[] | undefined;
  readonly recordRequestSize?: boolean | undefined;
  readonly recordResponseSize?: boolean | undefined;
  readonly maxMetricCardinality?: number | undefined;
  readonly asyncLocalStorage?: boolean | undefined;
}
