import type { ReadableSpan, SpanExporter, SpanProcessor } from "./contracts.js";

/**
 * Simple span processor that synchronously forwards completed spans to an exporter.
 */
export class SimpleSpanProcessor implements SpanProcessor {
  readonly #exporter: SpanExporter;
  #isShutdown = false;

  constructor(exporter: SpanExporter) {
    this.#exporter = exporter;
  }

  onStart(): void {
    // No-op for simple processor
  }

  onEnd(span: ReadableSpan): void {
    if (this.#isShutdown) {
      return;
    }
    try {
      void this.#exporter.export([span]);
    } catch {
      // Exporter errors must never break request processing
    }
  }

  async shutdown(): Promise<void> {
    if (this.#isShutdown) {
      return;
    }
    this.#isShutdown = true;
    try {
      await this.#exporter.shutdown();
    } catch {
      // Ignore cleanup error
    }
  }

  async forceFlush(): Promise<void> {
    if (this.#isShutdown) {
      return;
    }
    try {
      await this.#exporter.forceFlush();
    } catch {
      // Ignore
    }
  }
}

export interface BatchSpanProcessorOptions {
  readonly maxQueueSize?: number | undefined;
  readonly scheduledDelayMillis?: number | undefined;
  readonly maxExportBatchSize?: number | undefined;
}

/**
 * Batch span processor that buffers completed spans and flushes them in batches.
 */
export class BatchSpanProcessor implements SpanProcessor {
  readonly #exporter: SpanExporter;
  readonly #maxQueueSize: number;
  readonly #scheduledDelayMillis: number;
  readonly #maxExportBatchSize: number;
  readonly #queue: ReadableSpan[] = [];
  #timer: NodeJS.Timeout | undefined;
  #isShutdown = false;
  #isExporting = false;

  constructor(exporter: SpanExporter, options: BatchSpanProcessorOptions = {}) {
    this.#exporter = exporter;
    this.#maxQueueSize = options.maxQueueSize ?? 2048;
    this.#scheduledDelayMillis = options.scheduledDelayMillis ?? 5000;
    this.#maxExportBatchSize = options.maxExportBatchSize ?? 512;

    this.#startTimer();
  }

  #startTimer(): void {
    if (this.#timer !== undefined || this.#isShutdown) {
      return;
    }
    this.#timer = setInterval(() => {
      void this.#flushBatch();
    }, this.#scheduledDelayMillis);
    this.#timer.unref();
  }

  #stopTimer(): void {
    if (this.#timer !== undefined) {
      clearInterval(this.#timer);
      this.#timer = undefined;
    }
  }

  onStart(): void {
    // No-op
  }

  onEnd(span: ReadableSpan): void {
    if (this.#isShutdown) {
      return;
    }

    if (this.#queue.length < this.#maxQueueSize) {
      this.#queue.push(span);
    }

    if (this.#queue.length >= this.#maxExportBatchSize) {
      void this.#flushBatch();
    }
  }

  async #flushBatch(): Promise<void> {
    if (this.#isExporting || this.#queue.length === 0) {
      return;
    }

    this.#isExporting = true;
    const batch = this.#queue.splice(0, this.#maxExportBatchSize);

    try {
      await this.#exporter.export(batch);
    } catch {
      // Telemetry exporter errors must not disrupt service
    } finally {
      this.#isExporting = false;
      if (this.#queue.length >= this.#maxExportBatchSize) {
        void this.#flushBatch();
      }
    }
  }

  async forceFlush(): Promise<void> {
    while (this.#queue.length > 0) {
      await this.#flushBatch();
    }
    try {
      await this.#exporter.forceFlush();
    } catch {
      // Ignore
    }
  }

  async shutdown(): Promise<void> {
    if (this.#isShutdown) {
      return;
    }
    this.#isShutdown = true;
    this.#stopTimer();
    await this.forceFlush();
    try {
      await this.#exporter.shutdown();
    } catch {
      // Ignore
    }
  }
}
