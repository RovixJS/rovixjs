export type OtelAttributeValue =
  | string
  | number
  | boolean
  | readonly (string | null | undefined)[]
  | readonly (number | null | undefined)[]
  | readonly (boolean | null | undefined)[];

export type OtelAttributes = Readonly<Record<string, OtelAttributeValue | undefined>>;

export interface OtelSpanContextLike {
  readonly isRemote?: boolean | undefined;
  readonly spanId: string;
  readonly traceFlags: number;
  readonly traceId: string;
}

export interface OtelSpanStatusLike {
  readonly code: number;
  readonly message?: string | undefined;
}

export interface OtelSpanLike {
  addEvent?(name: string, attributes?: OtelAttributes, startTime?: number): unknown;
  end(endTime?: number): void;
  isRecording?(): boolean;
  recordException(exception: unknown, time?: number): void;
  setAttribute(key: string, value: OtelAttributeValue): unknown;
  setAttributes?(attributes: OtelAttributes): unknown;
  setStatus(status: OtelSpanStatusLike): unknown;
  spanContext(): OtelSpanContextLike;
  updateName(name: string): unknown;
}

export interface OtelContextLike {
  deleteValue(key: symbol): OtelContextLike;
  getValue(key: symbol): unknown;
  setValue(key: symbol, value: unknown): OtelContextLike;
}

export interface OtelSpanOptionsLike {
  readonly attributes?: OtelAttributes | undefined;
  readonly kind?: number | undefined;
  readonly startTime?: number | undefined;
}

export interface OtelTracerLike {
  startActiveSpan<F extends (span: OtelSpanLike) => unknown>(
    name: string,
    options: OtelSpanOptionsLike,
    fn: F,
  ): ReturnType<F>;
  startSpan(name: string, options?: OtelSpanOptionsLike, context?: OtelContextLike): OtelSpanLike;
}

export interface OtelTracerProviderLike {
  getTracer(name: string, version?: string): OtelTracerLike;
}

export interface OtelCounterLike {
  add(value: number, attributes?: OtelAttributes): void;
}

export interface OtelUpDownCounterLike {
  add(value: number, attributes?: OtelAttributes): void;
}

export interface OtelHistogramLike {
  record(value: number, attributes?: OtelAttributes): void;
}

export interface OtelMeterLike {
  createCounter(
    name: string,
    options?: { readonly description?: string; readonly unit?: string },
  ): OtelCounterLike;
  createHistogram(
    name: string,
    options?: { readonly description?: string; readonly unit?: string },
  ): OtelHistogramLike;
  createUpDownCounter(
    name: string,
    options?: { readonly description?: string; readonly unit?: string },
  ): OtelUpDownCounterLike;
}

export interface OtelMeterProviderLike {
  getMeter(name: string, version?: string): OtelMeterLike;
}

export interface OtelApiModule {
  readonly context: {
    active(): OtelContextLike;
    with<A extends unknown[], F extends (...args: A) => ReturnType<F>>(
      context: OtelContextLike,
      fn: F,
      thisArg?: unknown,
      ...args: A
    ): ReturnType<F>;
  };
  readonly metrics: {
    getMeter(name: string, version?: string): OtelMeterLike;
  };
  readonly propagation: {
    extract(context: OtelContextLike, carrier: unknown): OtelContextLike;
  };
  readonly SpanKind: {
    readonly CLIENT: number;
    readonly CONSUMER: number;
    readonly INTERNAL: number;
    readonly PRODUCER: number;
    readonly SERVER: number;
  };
  readonly SpanStatusCode: {
    readonly ERROR: number;
    readonly OK: number;
    readonly UNSET: number;
  };
  readonly trace: {
    getSpan(context: OtelContextLike): OtelSpanLike | undefined;
    getSpanContext(context: OtelContextLike): OtelSpanContextLike | undefined;
    getTracer(name: string, version?: string): OtelTracerLike;
    setSpan(context: OtelContextLike, span: OtelSpanLike): OtelContextLike;
    setSpanContext(context: OtelContextLike, spanContext: OtelSpanContextLike): OtelContextLike;
  };
}

export interface OpenTelemetryOptions {
  /**
   * If an active OpenTelemetry span already exists in `context.active()` (for example from
   * `@opentelemetry/instrumentation-http`), enrich it instead of creating a duplicate root span.
   */
  readonly avoidDuplicateHttpSpans?: boolean | undefined;
  readonly enabled?: boolean | undefined;
  readonly meter?: OtelMeterLike | undefined;
  readonly meterProvider?: OtelMeterProviderLike | undefined;
  readonly metrics?: boolean | undefined;
  readonly onError?: ((error: unknown) => void) | undefined;
  readonly optional?: boolean | undefined;
  readonly propagateResponseHeaders?: boolean | undefined;
  readonly redactHeaders?: readonly string[] | undefined;
  readonly redactQueryKeys?: readonly string[] | undefined;
  readonly serviceName?: string | undefined;
  readonly serviceVersion?: string | undefined;
  readonly tracer?: OtelTracerLike | undefined;
  readonly tracerProvider?: OtelTracerProviderLike | undefined;
  readonly tracing?: boolean | undefined;
}

export interface OtelHttpInstruments {
  readonly activeRequests: OtelUpDownCounterLike;
  readonly errorCount: OtelCounterLike;
  readonly requestCount: OtelCounterLike;
  readonly requestDuration: OtelHistogramLike;
}

export interface OtelActiveSpanHandle {
  readonly span: OtelSpanLike;
  readonly spanContext: OtelSpanContextLike;
}
