import type { MetricExporter, MetricSnapshot, ReadableSpan, SpanExporter } from "./contracts.js";

/**
 * In-memory span exporter for testing and diagnostics.
 */
export class InMemorySpanExporter implements SpanExporter {
  readonly #spans: ReadableSpan[] = [];
  #isShutdown = false;

  getFinishedSpans(): readonly ReadableSpan[] {
    return Object.freeze([...this.#spans]);
  }

  export(spans: readonly ReadableSpan[]): void {
    if (this.#isShutdown) {
      return;
    }
    for (const span of spans) {
      this.#spans.push(span);
    }
  }

  reset(): void {
    this.#spans.length = 0;
  }

  shutdown(): void {
    this.#isShutdown = true;
    this.reset();
  }

  forceFlush(): void {
    // Synchronous in-memory store is always flushed
  }
}

/**
 * Console span exporter for local development.
 */
export class ConsoleSpanExporter implements SpanExporter {
  #isShutdown = false;

  export(spans: readonly ReadableSpan[]): void {
    if (this.#isShutdown) {
      return;
    }
    for (const span of spans) {
      const output = {
        attributes: span.attributes,
        durationMs: span.durationMs,
        events: span.events,
        name: span.name,
        spanId: span.spanContext.spanId,
        status: span.status,
        traceId: span.spanContext.traceId,
      };
      process.stdout.write(`[TRACE] ${JSON.stringify(output)}\n`);
    }
  }

  shutdown(): void {
    this.#isShutdown = true;
  }

  forceFlush(): void {
    // No-op
  }
}

/**
 * In-memory metric exporter for testing.
 */
export class InMemoryMetricExporter implements MetricExporter {
  readonly #metrics: MetricSnapshot[] = [];
  #isShutdown = false;

  getExportedMetrics(): readonly MetricSnapshot[] {
    return Object.freeze([...this.#metrics]);
  }

  export(metrics: readonly MetricSnapshot[]): void {
    if (this.#isShutdown) {
      return;
    }
    for (const metric of metrics) {
      this.#metrics.push(metric);
    }
  }

  reset(): void {
    this.#metrics.length = 0;
  }

  shutdown(): void {
    this.#isShutdown = true;
    this.reset();
  }

  forceFlush(): void {
    // No-op
  }
}

/**
 * Console metric exporter for local development.
 */
export class ConsoleMetricExporter implements MetricExporter {
  #isShutdown = false;

  export(metrics: readonly MetricSnapshot[]): void {
    if (this.#isShutdown) {
      return;
    }
    for (const metric of metrics) {
      process.stdout.write(
        `[METRIC] ${metric.name} (${metric.type}): ${JSON.stringify(metric.values)}\n`,
      );
    }
  }

  shutdown(): void {
    this.#isShutdown = true;
  }

  forceFlush(): void {
    // No-op
  }
}
