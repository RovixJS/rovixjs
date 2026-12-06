import type {
  Counter,
  CounterValueSnapshot,
  Gauge,
  Histogram,
  HistogramBucketSnapshot,
  HistogramOptions,
  HistogramValueSnapshot,
  MetricAttributes,
  MetricExporter,
  MetricOptions,
  MetricSnapshot,
  UpDownCounter,
} from "./contracts.js";

const DEFAULT_HISTOGRAM_BOUNDARIES = Object.freeze([
  0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10,
]);

const DEFAULT_MAX_CARDINALITY = 1000;

function serializeAttributes(attributes?: MetricAttributes): string {
  if (attributes === undefined) {
    return "";
  }
  const keys = Object.keys(attributes).sort();
  if (keys.length === 0) {
    return "";
  }
  return keys.map((k) => `${k}=${String(attributes[k])}`).join(",");
}

class CounterImpl implements Counter {
  readonly name: string;
  readonly description?: string | undefined;
  readonly unit?: string | undefined;
  readonly #maxCardinality: number;
  readonly #storage = new Map<string, { attributes: MetricAttributes; value: number }>();

  constructor(name: string, options?: MetricOptions, maxCardinality = DEFAULT_MAX_CARDINALITY) {
    this.name = name;
    this.description = options?.description;
    this.unit = options?.unit;
    this.#maxCardinality = maxCardinality;
  }

  add(value: number, attributes?: MetricAttributes): void {
    if (value < 0) {
      throw new Error(`Counter "${this.name}" add() value must be non-negative.`);
    }

    const key = serializeAttributes(attributes);
    const existing = this.#storage.get(key);

    if (existing !== undefined) {
      existing.value += value;
    } else {
      if (this.#storage.size >= this.#maxCardinality) {
        // High-cardinality protection: collapse into overflow bucket
        const overflowKey = "__overflow__=true";
        const overflow = this.#storage.get(overflowKey);
        if (overflow !== undefined) {
          overflow.value += value;
        } else {
          this.#storage.set(overflowKey, {
            attributes: Object.freeze({ overflow: "true" }),
            value,
          });
        }
        return;
      }

      this.#storage.set(key, {
        attributes: attributes !== undefined ? Object.freeze({ ...attributes }) : Object.freeze({}),
        value,
      });
    }
  }

  getSnapshot(): MetricSnapshot {
    const values: CounterValueSnapshot[] = [];
    for (const item of this.#storage.values()) {
      values.push({
        attributes: item.attributes,
        value: item.value,
      });
    }
    return Object.freeze({
      description: this.description,
      name: this.name,
      type: "counter",
      unit: this.unit,
      values: Object.freeze(values),
    });
  }

  reset(): void {
    this.#storage.clear();
  }
}

class UpDownCounterImpl implements UpDownCounter {
  readonly name: string;
  readonly description?: string | undefined;
  readonly unit?: string | undefined;
  readonly #maxCardinality: number;
  readonly #storage = new Map<string, { attributes: MetricAttributes; value: number }>();

  constructor(name: string, options?: MetricOptions, maxCardinality = DEFAULT_MAX_CARDINALITY) {
    this.name = name;
    this.description = options?.description;
    this.unit = options?.unit;
    this.#maxCardinality = maxCardinality;
  }

  add(value: number, attributes?: MetricAttributes): void {
    const key = serializeAttributes(attributes);
    const existing = this.#storage.get(key);

    if (existing !== undefined) {
      existing.value += value;
    } else {
      if (this.#storage.size >= this.#maxCardinality) {
        const overflowKey = "__overflow__=true";
        const overflow = this.#storage.get(overflowKey);
        if (overflow !== undefined) {
          overflow.value += value;
        } else {
          this.#storage.set(overflowKey, {
            attributes: Object.freeze({ overflow: "true" }),
            value,
          });
        }
        return;
      }

      this.#storage.set(key, {
        attributes: attributes !== undefined ? Object.freeze({ ...attributes }) : Object.freeze({}),
        value,
      });
    }
  }

  set(value: number, attributes?: MetricAttributes): void {
    const key = serializeAttributes(attributes);
    const existing = this.#storage.get(key);

    if (existing !== undefined) {
      existing.value = value;
    } else {
      if (this.#storage.size >= this.#maxCardinality) {
        const overflowKey = "__overflow__=true";
        const overflow = this.#storage.get(overflowKey);
        if (overflow !== undefined) {
          overflow.value = value;
        } else {
          this.#storage.set(overflowKey, {
            attributes: Object.freeze({ overflow: "true" }),
            value,
          });
        }
        return;
      }

      this.#storage.set(key, {
        attributes: attributes !== undefined ? Object.freeze({ ...attributes }) : Object.freeze({}),
        value,
      });
    }
  }

  getSnapshot(): MetricSnapshot {
    const values: CounterValueSnapshot[] = [];
    for (const item of this.#storage.values()) {
      values.push({
        attributes: item.attributes,
        value: item.value,
      });
    }
    return Object.freeze({
      description: this.description,
      name: this.name,
      type: "gauge",
      unit: this.unit,
      values: Object.freeze(values),
    });
  }

  reset(): void {
    this.#storage.clear();
  }
}

interface HistogramEntry {
  attributes: MetricAttributes;
  count: number;
  sum: number;
  min: number;
  max: number;
  bucketCounts: number[];
}

class HistogramImpl implements Histogram {
  readonly name: string;
  readonly description?: string | undefined;
  readonly unit?: string | undefined;
  readonly boundaries: readonly number[];
  readonly #maxCardinality: number;
  readonly #storage = new Map<string, HistogramEntry>();

  constructor(name: string, options?: HistogramOptions, maxCardinality = DEFAULT_MAX_CARDINALITY) {
    this.name = name;
    this.description = options?.description;
    this.unit = options?.unit;
    this.boundaries = Object.freeze(
      [...(options?.boundaries ?? DEFAULT_HISTOGRAM_BOUNDARIES)].sort((a, b) => a - b),
    );
    this.#maxCardinality = maxCardinality;
  }

  record(value: number, attributes?: MetricAttributes): void {
    const key = serializeAttributes(attributes);
    let entry = this.#storage.get(key);

    if (entry === undefined) {
      if (this.#storage.size >= this.#maxCardinality) {
        const overflowKey = "__overflow__=true";
        entry = this.#storage.get(overflowKey);
        if (entry === undefined) {
          entry = {
            attributes: Object.freeze({ overflow: "true" }),
            bucketCounts: new Array<number>(this.boundaries.length).fill(0),
            count: 0,
            max: value,
            min: value,
            sum: 0,
          };
          this.#storage.set(overflowKey, entry);
        }
      } else {
        entry = {
          attributes:
            attributes !== undefined ? Object.freeze({ ...attributes }) : Object.freeze({}),
          bucketCounts: new Array<number>(this.boundaries.length).fill(0),
          count: 0,
          max: value,
          min: value,
          sum: 0,
        };
        this.#storage.set(key, entry);
      }
    }

    entry.count += 1;
    entry.sum += value;
    if (value < entry.min) {
      entry.min = value;
    }
    if (value > entry.max) {
      entry.max = value;
    }

    for (let index = 0; index < this.boundaries.length; index += 1) {
      const boundary = this.boundaries[index];
      if (boundary !== undefined && value <= boundary) {
        entry.bucketCounts[index] = (entry.bucketCounts[index] ?? 0) + 1;
      }
    }
  }

  getSnapshot(): MetricSnapshot {
    const values: HistogramValueSnapshot[] = [];
    for (const entry of this.#storage.values()) {
      const buckets: HistogramBucketSnapshot[] = [];
      for (let index = 0; index < this.boundaries.length; index += 1) {
        const boundary = this.boundaries[index];
        if (boundary !== undefined) {
          buckets.push({
            boundary,
            count: entry.bucketCounts[index] ?? 0,
          });
        }
      }
      values.push({
        attributes: entry.attributes,
        buckets: Object.freeze(buckets),
        count: entry.count,
        max: entry.count === 0 ? 0 : entry.max,
        min: entry.count === 0 ? 0 : entry.min,
        sum: entry.sum,
      });
    }
    return Object.freeze({
      description: this.description,
      name: this.name,
      type: "histogram",
      unit: this.unit,
      values: Object.freeze(values),
    });
  }

  reset(): void {
    this.#storage.clear();
  }
}

export interface MetricsRegistryOptions {
  readonly maxCardinality?: number | undefined;
  readonly exporters?: readonly MetricExporter[] | undefined;
  readonly onExportError?: ((error: unknown) => void) | undefined;
}

export class MetricsRegistry {
  readonly #counters = new Map<string, CounterImpl>();
  readonly #gauges = new Map<string, UpDownCounterImpl>();
  readonly #histograms = new Map<string, HistogramImpl>();
  readonly #maxCardinality: number;
  readonly #exporters: readonly MetricExporter[];
  readonly #onExportError: ((error: unknown) => void) | undefined;

  constructor(options: MetricsRegistryOptions = {}) {
    this.#maxCardinality = options.maxCardinality ?? DEFAULT_MAX_CARDINALITY;
    this.#exporters = options.exporters ?? [];
    this.#onExportError = options.onExportError;
  }

  createCounter(name: string, options?: MetricOptions): Counter {
    const existing = this.#counters.get(name);
    if (existing !== undefined) {
      return existing;
    }
    const counter = new CounterImpl(name, options, this.#maxCardinality);
    this.#counters.set(name, counter);
    return counter;
  }

  createGauge(name: string, options?: MetricOptions): Gauge {
    const existing = this.#gauges.get(name);
    if (existing !== undefined) {
      return existing;
    }
    const gauge = new UpDownCounterImpl(name, options, this.#maxCardinality);
    this.#gauges.set(name, gauge);
    return gauge;
  }

  createHistogram(name: string, options?: HistogramOptions): Histogram {
    const existing = this.#histograms.get(name);
    if (existing !== undefined) {
      return existing;
    }
    const histogram = new HistogramImpl(name, options, this.#maxCardinality);
    this.#histograms.set(name, histogram);
    return histogram;
  }

  getMetrics(): readonly MetricSnapshot[] {
    const result: MetricSnapshot[] = [];
    for (const counter of this.#counters.values()) {
      result.push(counter.getSnapshot());
    }
    for (const gauge of this.#gauges.values()) {
      result.push(gauge.getSnapshot());
    }
    for (const histogram of this.#histograms.values()) {
      result.push(histogram.getSnapshot());
    }
    return Object.freeze(result);
  }

  async flush(): Promise<void> {
    const snapshots = this.getMetrics();
    for (const exporter of this.#exporters) {
      try {
        await exporter.export(snapshots);
        await exporter.forceFlush();
      } catch (error) {
        try {
          this.#onExportError?.(error);
        } catch {
          // Ignore error callback failures
        }
      }
    }
  }

  reset(): void {
    for (const counter of this.#counters.values()) {
      counter.reset();
    }
    for (const gauge of this.#gauges.values()) {
      gauge.reset();
    }
    for (const histogram of this.#histograms.values()) {
      histogram.reset();
    }
  }

  async shutdown(): Promise<void> {
    await this.flush();
    for (const exporter of this.#exporters) {
      try {
        await exporter.shutdown();
      } catch (error) {
        try {
          this.#onExportError?.(error);
        } catch {
          // Ignore error callback failures
        }
      }
    }
  }
}
