import {
  SamplingDecision,
  type Sampler,
  type SamplingResult,
  type SpanAttributeValue,
  type SpanKind,
  type TraceContext,
} from "./contracts.js";

const RESULT_RECORD_AND_SAMPLE: SamplingResult = Object.freeze({
  decision: SamplingDecision.RECORD_AND_SAMPLE,
});

const RESULT_NOT_RECORD: SamplingResult = Object.freeze({
  decision: SamplingDecision.NOT_RECORD,
});

/**
 * Sampler that always samples every trace and span.
 */
export class AlwaysOnSampler implements Sampler {
  shouldSample(): SamplingResult {
    return RESULT_RECORD_AND_SAMPLE;
  }
}

/**
 * Sampler that never samples any trace or span.
 */
export class AlwaysOffSampler implements Sampler {
  shouldSample(): SamplingResult {
    return RESULT_NOT_RECORD;
  }
}

/**
 * Sampler that honors the parent's sampling decision if present,
 * otherwise falls back to a root sampler (default: AlwaysOn).
 */
export class ParentBasedSampler implements Sampler {
  readonly #root: Sampler;

  constructor(options?: { root?: Sampler }) {
    this.#root = options?.root ?? new AlwaysOnSampler();
  }

  shouldSample(
    parentContext: TraceContext | undefined,
    traceId: string,
    spanName: string,
    spanKind: SpanKind,
    attributes?: Readonly<Record<string, SpanAttributeValue>>,
  ): SamplingResult {
    if (parentContext !== undefined) {
      const isSampled = (parentContext.traceFlags & 0x01) === 0x01;
      return isSampled ? RESULT_RECORD_AND_SAMPLE : RESULT_NOT_RECORD;
    }

    return this.#root.shouldSample(parentContext, traceId, spanName, spanKind, attributes);
  }
}

/**
 * Sampler that deterministically samples a fraction of traces based on traceId.
 */
export class TraceIdRatioBasedSampler implements Sampler {
  readonly #ratio: number;
  readonly #upperBound: bigint;

  constructor(ratio: number) {
    this.#ratio = Math.max(0, Math.min(1, ratio));
    // Use 64-bit precision for deterministic threshold
    const max64 = 0xffffffffffffffffn;
    this.#upperBound = BigInt(Math.floor(this.#ratio * Number(max64)));
  }

  get ratio(): number {
    return this.#ratio;
  }

  shouldSample(_parentContext: TraceContext | undefined, traceId: string): SamplingResult {
    if (this.#ratio <= 0) {
      return RESULT_NOT_RECORD;
    }
    if (this.#ratio >= 1) {
      return RESULT_RECORD_AND_SAMPLE;
    }

    // Take first 16 hex chars (64 bits) of traceId
    const first64Hex = traceId.slice(0, 16);
    try {
      const traceIdValue = BigInt(`0x${first64Hex}`);
      return traceIdValue < this.#upperBound ? RESULT_RECORD_AND_SAMPLE : RESULT_NOT_RECORD;
    } catch {
      return RESULT_RECORD_AND_SAMPLE;
    }
  }
}

export const ALWAYS_ON = Object.freeze(new AlwaysOnSampler());
export const ALWAYS_OFF = Object.freeze(new AlwaysOffSampler());
export const PARENT_BASED = Object.freeze(new ParentBasedSampler());
