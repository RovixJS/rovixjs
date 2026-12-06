import type { ReadableSpan, SpanExporter, SpanProcessor } from "./contracts.js";

export interface SpanProcessorStats {
  readonly droppedCount: number;
  readonly exportedCount: number;
  readonly failedExports: number;
  readonly pendingCount: number;
}

export interface SimpleSpanProcessorOptions {
  readonly onExportError?: ((error: unknown) => void) | undefined;
}

/**
 * Simple span processor that synchronously forwards completed spans to an exporter.
 */
export class SimpleSpanProcessor implements SpanProcessor {
  readonly #exporter: SpanExporter;
  readonly #onExportError: ((error: unknown) => void) | undefined;
  #isShutdown = false;

  constructor(exporter: SpanExporter, options: SimpleSpanProcessorOptions = {}) {
    this.#exporter = exporter;
    this.#onExportError = options.onExportError;
  }

  onStart(): void {
    // No-op for simple processor
  }

  onEnd(span: ReadableSpan): void {
    if (this.#isShutdown) {
      return;
    }
    try {
      const result = this.#exporter.export([span]);
      if (result instanceof Promise) {
        result.catch((error: unknown) => {
          this.#reportError(error);
        });
      }
    } catch (error) {
      this.#reportError(error);
    }
  }

  async shutdown(): Promise<void> {
    if (this.#isShutdown) {
      return;
    }
    this.#isShutdown = true;
    try {
      await this.#exporter.shutdown();
    } catch (error) {
      this.#reportError(error);
    }
  }

  async forceFlush(): Promise<void> {
    if (this.#isShutdown) {
      return;
    }
    try {
      await this.#exporter.forceFlush();
    } catch (error) {
      this.#reportError(error);
    }
  }

  #reportError(error: unknown): void {
    try {
      this.#onExportError?.(error);
    } catch {
      // Exporter error handlers must never disrupt request processing
    }
  }
}

export interface BatchSpanProcessorOptions {
  readonly maxQueueSize?: number | undefined;
  readonly scheduledDelayMillis?: number | undefined;
  readonly maxExportBatchSize?: number | undefined;
  readonly onExportError?: ((error: unknown) => void) | undefined;
}

/**
 * Batch span processor that buffers completed spans and flushes them in batches.
 */
export class BatchSpanProcessor implements SpanProcessor {
  readonly #exporter: SpanExporter;
  readonly #maxQueueSize: number;
  readonly #scheduledDelayMillis: number;
  readonly #maxExportBatchSize: number;
  readonly #onExportError: ((error: unknown) => void) | undefined;
  readonly #queue: ReadableSpan[] = [];
  #timer: NodeJS.Timeout | undefined;
  #isShutdown = false;
  #isExporting = false;
  #exportedCount = 0;
  #droppedCount = 0;
  #failedExports = 0;

  constructor(exporter: SpanExporter, options: BatchSpanProcessorOptions = {}) {
    this.#exporter = exporter;
    this.#maxQueueSize = Math.max(1, options.maxQueueSize ?? 2048);
    this.#scheduledDelayMillis = Math.max(10, options.scheduledDelayMillis ?? 5000);
    this.#maxExportBatchSize = Math.max(1, options.maxExportBatchSize ?? 512);
    this.#onExportError = options.onExportError;

    this.#startTimer();
  }

  getStats(): SpanProcessorStats {
    return Object.freeze({
      droppedCount: this.#droppedCount,
      exportedCount: this.#exportedCount,
      failedExports: this.#failedExports,
      pendingCount: this.#queue.length,
    });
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
    } else {
      this.#droppedCount += 1;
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
      this.#exportedCount += batch.length;
    } catch (error) {
      this.#failedExports += 1;
      this.#reportError(error);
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
    } catch (error) {
      this.#reportError(error);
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
    } catch (error) {
      this.#reportError(error);
    }
  }

  #reportError(error: unknown): void {
    try {
      this.#onExportError?.(error);
    } catch {
      // Telemetry exporter errors must not disrupt service
    }
  }
}
