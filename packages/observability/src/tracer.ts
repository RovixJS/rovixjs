import { performance } from "node:perf_hooks";

import { runWithSpan } from "./context.js";
import {
  SamplingDecision,
  SpanKind,
  SpanStatusCode,
  type ReadableSpan,
  type Sampler,
  type Span,
  type SpanAttributes,
  type SpanAttributeValue,
  type SpanEvent,
  type SpanOptions,
  type SpanProcessor,
  type SpanStatus,
  type TraceContext,
} from "./contracts.js";
import { DEFAULT_REDACT_ATTRIBUTE_KEYS, redactSecretsInString } from "./redact.js";
import { PARENT_BASED } from "./sampler.js";
import { generateSpanId, generateTraceId } from "./w3c.js";

const DEFAULT_STATUS: SpanStatus = Object.freeze({ code: SpanStatusCode.UNSET });
const REDACTED_ATTRIBUTE_KEY_SET = new Set<string>(DEFAULT_REDACT_ATTRIBUTE_KEYS);

function sanitizeSingleAttribute(key: string, value: SpanAttributeValue): SpanAttributeValue {
  const lowerKey = key.toLowerCase();
  if (
    REDACTED_ATTRIBUTE_KEY_SET.has(lowerKey) ||
    lowerKey.endsWith(".password") ||
    lowerKey.endsWith(".secret") ||
    lowerKey.endsWith(".token") ||
    lowerKey.endsWith(".authorization") ||
    lowerKey.endsWith(".cookie") ||
    lowerKey.endsWith(".session_id") ||
    lowerKey.endsWith(".sessionid")
  ) {
    return "[REDACTED]";
  }
  if (typeof value === "string") {
    return redactSecretsInString(value);
  }
  return value;
}

export class SpanImpl implements Span {
  readonly #spanContext: TraceContext;
  readonly #parentSpanId?: string | undefined;
  readonly #kind: SpanKind;
  readonly #startTime: number;
  readonly #recording: boolean;
  readonly #onEnd: (span: ReadableSpan) => void;
  readonly #attributes: Record<string, SpanAttributeValue>;
  readonly #events: SpanEvent[] = [];
  #name: string;
  #status: SpanStatus = DEFAULT_STATUS;
  #endTime?: number | undefined;
  #durationMs?: number | undefined;
  #ended = false;

  constructor(
    name: string,
    spanContext: TraceContext,
    options: {
      parentSpanId?: string | undefined;
      kind?: SpanKind | undefined;
      startTime?: number | undefined;
      recording?: boolean | undefined;
      attributes?: Record<string, SpanAttributeValue> | undefined;
      onEnd: (span: ReadableSpan) => void;
    },
  ) {
    this.#name = name;
    this.#spanContext = spanContext;
    this.#parentSpanId = options.parentSpanId;
    this.#kind = options.kind ?? SpanKind.INTERNAL;
    this.#startTime = options.startTime ?? performance.now();
    this.#recording = options.recording ?? true;
    this.#onEnd = options.onEnd;
    this.#attributes = Object.create(null) as Record<string, SpanAttributeValue>;

    if (options.attributes !== undefined) {
      for (const [key, val] of Object.entries(options.attributes)) {
        this.#attributes[key] = sanitizeSingleAttribute(key, val);
      }
    }
  }

  get name(): string {
    return this.#name;
  }

  updateName(value: string): this {
    if (!this.#ended) {
      this.#name = value;
    }
    return this;
  }

  get kind(): SpanKind {
    return this.#kind;
  }

  get spanContext(): TraceContext {
    return this.#spanContext;
  }

  get parentSpanId(): string | undefined {
    return this.#parentSpanId;
  }

  get startTime(): number {
    return this.#startTime;
  }

  get endTime(): number | undefined {
    return this.#endTime;
  }

  get durationMs(): number | undefined {
    return this.#durationMs;
  }

  get status(): SpanStatus {
    return this.#status;
  }

  get attributes(): SpanAttributes {
    return Object.freeze({ ...this.#attributes });
  }

  get events(): readonly SpanEvent[] {
    return Object.freeze([...this.#events]);
  }

  get ended(): boolean {
    return this.#ended;
  }

  isRecording(): boolean {
    return this.#recording && !this.#ended;
  }

  setAttribute(key: string, value: SpanAttributeValue): this {
    if (this.#ended || !this.#recording) {
      return this;
    }
    this.#attributes[key] = sanitizeSingleAttribute(key, value);
    return this;
  }

  setAttributes(attributes: Record<string, SpanAttributeValue>): this {
    if (this.#ended || !this.#recording) {
      return this;
    }
    for (const [key, value] of Object.entries(attributes)) {
      this.#attributes[key] = sanitizeSingleAttribute(key, value);
    }
    return this;
  }

  setStatus(status: SpanStatus): this {
    if (this.#ended || !this.#recording) {
      return this;
    }
    // Cannot override OK with UNSET or ERROR with OK if already set to ERROR
    if (this.#status.code === SpanStatusCode.ERROR && status.code !== SpanStatusCode.ERROR) {
      return this;
    }
    this.#status = status;
    return this;
  }

  recordException(exception: unknown, time?: number): this {
    if (this.#ended || !this.#recording) {
      return this;
    }

    let type = "Error";
    let message = "Unknown error";
    let stack: string | undefined;

    if (exception instanceof Error) {
      type = exception.name || "Error";
      message = exception.message || "Error";
      stack = exception.stack;
    } else if (typeof exception === "string") {
      message = exception;
    } else if (exception !== null && typeof exception === "object") {
      try {
        message = JSON.stringify(exception);
      } catch {
        message = Object.prototype.toString.call(exception);
      }
    }

    const redactedMessage = redactSecretsInString(message);
    const eventAttributes: Record<string, unknown> = {
      "exception.escaped": false,
      "exception.message": redactedMessage,
      "exception.type": type,
    };

    if (stack !== undefined) {
      eventAttributes["exception.stacktrace"] = redactSecretsInString(stack);
    }

    this.addEvent("exception", eventAttributes, time);
    this.setStatus({ code: SpanStatusCode.ERROR, message: redactedMessage });
    return this;
  }

  addEvent(name: string, attributes?: Record<string, unknown>, time?: number): this {
    if (this.#ended || !this.#recording) {
      return this;
    }
    this.#events.push({
      attributes: attributes !== undefined ? Object.freeze({ ...attributes }) : undefined,
      name,
      time: time ?? performance.now(),
    });
    return this;
  }

  end(endTime?: number): void {
    if (this.#ended) {
      return;
    }
    this.#ended = true;
    this.#endTime = endTime ?? performance.now();
    this.#durationMs = Math.round((this.#endTime - this.#startTime) * 100) / 100;
    this.#onEnd(this);
  }
}

export interface TracerOptions {
  readonly sampler?: Sampler | undefined;
  readonly processors?: readonly SpanProcessor[] | undefined;
}

export class Tracer {
  readonly #name: string;
  readonly #version: string | undefined;
  readonly #sampler: Sampler;
  readonly #processors: readonly SpanProcessor[];

  constructor(name: string, version?: string, options: TracerOptions = {}) {
    this.#name = name;
    this.#version = version;
    this.#sampler = options.sampler ?? PARENT_BASED;
    this.#processors = options.processors ?? [];
  }

  get name(): string {
    return this.#name;
  }

  get version(): string | undefined {
    return this.#version;
  }

  startSpan(name: string, options: SpanOptions = {}, parentContext?: TraceContext): Span {
    const parent = options.parent ?? parentContext;
    const traceId = parent?.traceId ?? generateTraceId();
    const spanId = generateSpanId();
    const spanKind = options.kind ?? SpanKind.INTERNAL;

    const sampleResult = this.#sampler.shouldSample(
      parent,
      traceId,
      name,
      spanKind,
      options.attributes !== undefined ? Object.freeze({ ...options.attributes }) : undefined,
    );

    const isSampled = sampleResult.decision === SamplingDecision.RECORD_AND_SAMPLE;
    const isRecording = sampleResult.decision !== SamplingDecision.NOT_RECORD;

    const traceFlags = isSampled ? 0x01 : 0x00;
    const spanContext: TraceContext = Object.freeze({
      isRemote: false,
      spanId,
      traceFlags,
      ...(parent?.traceState !== undefined ? { traceState: parent.traceState } : {}),
      traceId,
    });

    const span = new SpanImpl(name, spanContext, {
      attributes: {
        ...(options.attributes ?? {}),
        ...(sampleResult.attributes ?? {}),
      },
      kind: spanKind,
      onEnd: (endedSpan) => {
        for (const processor of this.#processors) {
          processor.onEnd(endedSpan);
        }
      },
      parentSpanId: parent?.spanId,
      recording: isRecording,
      startTime: options.startTime,
    });

    for (const processor of this.#processors) {
      processor.onStart(span, parent);
    }

    return span;
  }

  async startActiveSpan<T>(
    name: string,
    fn: (span: Span) => Promise<T> | T,
    options: SpanOptions = {},
    parentContext?: TraceContext,
  ): Promise<T> {
    const span = this.startSpan(name, options, parentContext);
    try {
      const result = await runWithSpan(span, () => fn(span));
      if (!span.ended) {
        if (span.status.code === SpanStatusCode.UNSET) {
          span.setStatus({ code: SpanStatusCode.OK });
        }
        span.end();
      }
      return result;
    } catch (cause) {
      if (!span.ended) {
        span.recordException(cause);
        span.end();
      }
      throw cause;
    }
  }
}
