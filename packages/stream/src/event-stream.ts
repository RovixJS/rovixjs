import { randomUUID } from "node:crypto";

import { ServiceUnavailableError, TooManyRequestsError } from "@rovixjs/http";

import { safeStreamJsonStringify, sanitizeStreamData, sanitizeStreamField } from "./redact.js";

import type {
  BackpressurePolicy,
  EventStreamOptions,
  EventStreamReplayStore,
  PublishEventOptions,
  StreamEvent,
  StreamHealthStatus,
  StreamStats,
  StreamTelemetryHooks,
  SubscribeOptions,
} from "./contracts.js";

interface SubscriberSlot {
  readonly channel?: string | undefined;
  readonly clientKey?: string | undefined;
  readonly closeWhen?: ((event: StreamEvent) => boolean) | undefined;
  readonly filter?: ((event: StreamEvent) => boolean) | undefined;
  readonly queue: string[];
  closed: boolean;
  notify?: (() => void) | undefined;
}

export function formatSseComment(comment: string): string {
  const safe = comment.replace(/[\r\n]/g, " ");
  return `: ${safe}\n\n`;
}

export function formatSseFrame(event: StreamEvent, redactFields?: readonly string[]): string {
  const lines: string[] = [];
  if (event.id.length > 0) {
    lines.push(`id: ${sanitizeStreamField(event.id)}`);
  }
  if (event.event.length > 0 && event.event !== "message") {
    lines.push(`event: ${sanitizeStreamField(event.event)}`);
  }
  if (event.retryMs !== undefined && Number.isFinite(event.retryMs) && event.retryMs >= 0) {
    lines.push(`retry: ${String(Math.trunc(event.retryMs))}`);
  }

  let serialized: string;
  if (typeof event.data === "string") {
    serialized = sanitizeStreamData(event.data, redactFields);
  } else {
    serialized = safeStreamJsonStringify(event.data, redactFields);
  }

  for (const dataLine of serialized.split(/\r?\n/)) {
    lines.push(`data: ${dataLine}`);
  }

  return `${lines.join("\n")}\n\n`;
}

/**
 * Bounded, backpressure-aware Server-Sent Events broadcaster with keep-alive heartbeats,
 * optional replay store, connection limits, and deterministic disconnect/shutdown cleanup.
 */
export class EventStream {
  readonly name: string;

  readonly #backpressurePolicy: BackpressurePolicy;
  readonly #clock: () => number;
  readonly #connectionsByKey = new Map<string, number>();
  readonly #defaultRetryMs: number | undefined;
  readonly #heartbeatIntervalMs: number;
  readonly #maxBufferSize: number;
  readonly #maxConnections: number;
  readonly #maxConnectionsPerKey: number | undefined;
  readonly #redactFields: readonly string[];
  readonly #replayStore: EventStreamReplayStore | undefined;
  readonly #subscribers = new Set<SubscriberSlot>();
  readonly #telemetry: StreamTelemetryHooks | undefined;

  #closed = false;
  #closePromise: Promise<void> | undefined;
  #eventSeq = 0;
  #totalDeliveryFailures = 0;
  #totalDropped = 0;
  #totalPublished = 0;

  constructor(options: EventStreamOptions = {}) {
    this.name = options.name ?? "event-stream";
    this.#backpressurePolicy = options.backpressurePolicy ?? "drop-oldest";
    this.#clock = options.clock ?? Date.now;
    this.#defaultRetryMs = options.defaultRetryMs;
    this.#heartbeatIntervalMs = Math.max(0, options.heartbeatIntervalMs ?? 15_000);
    this.#maxBufferSize = Math.max(1, options.maxBufferSize ?? 256);
    this.#maxConnections = Math.max(1, options.maxConnections ?? 10_000);
    this.#maxConnectionsPerKey = options.maxConnectionsPerKey;
    this.#redactFields = options.redactFields ?? [];
    this.#replayStore = options.replayStore;
    this.#telemetry = options.telemetry;
  }

  get closed(): boolean {
    return this.#closed;
  }

  get activeConnections(): number {
    return this.#subscribers.size;
  }

  publish<TData = unknown>(
    event: string,
    data: TData,
    options: PublishEventOptions = {},
  ): StreamEvent<TData> {
    if (this.#closed) {
      throw new ServiceUnavailableError(`EventStream "${this.name}" is closed.`);
    }

    this.#eventSeq += 1;
    const nowMs = this.#clock();
    const id = options.id ?? `evt_${String(this.#eventSeq)}_${randomUUID().slice(0, 8)}`;
    const sanitizedData = sanitizeStreamData(data, this.#redactFields);
    const retryMs = options.retryMs ?? this.#defaultRetryMs;

    const record: StreamEvent<TData> = Object.freeze({
      ...(options.channel !== undefined ? { channel: options.channel } : {}),
      data: sanitizedData,
      event: sanitizeStreamField(event),
      id: sanitizeStreamField(id),
      ...(retryMs !== undefined ? { retryMs } : {}),
      timestampMs: nowMs,
    });

    this.#totalPublished += 1;
    this.#telemetry?.onEventPublished?.(record.event);

    if (this.#replayStore !== undefined) {
      try {
        const res = this.#replayStore.append(record);
        if (res instanceof Promise) {
          void res.catch(() => {
            this.#totalDeliveryFailures += 1;
            this.#telemetry?.onDeliveryFailure?.("serialization_error");
          });
        }
      } catch {
        this.#totalDeliveryFailures += 1;
        this.#telemetry?.onDeliveryFailure?.("serialization_error");
      }
    }

    let frame: string;
    try {
      frame = formatSseFrame(record, this.#redactFields);
    } catch {
      this.#totalDeliveryFailures += 1;
      this.#telemetry?.onDeliveryFailure?.("serialization_error");
      return record;
    }

    for (const slot of this.#subscribers) {
      if (slot.closed) {
        continue;
      }
      if (slot.channel !== undefined && record.channel !== slot.channel) {
        continue;
      }
      if (slot.filter !== undefined) {
        try {
          if (!slot.filter(record)) {
            continue;
          }
        } catch {
          continue;
        }
      }

      this.#pushFrameToSlot(slot, frame);

      if (slot.closeWhen !== undefined) {
        try {
          if (slot.closeWhen(record)) {
            slot.closed = true;
            slot.notify?.();
          }
        } catch {
          // Ignore predicate failures
        }
      }
    }

    return record;
  }

  #pushFrameToSlot(slot: SubscriberSlot, frame: string): void {
    if (slot.queue.length >= this.#maxBufferSize) {
      if (this.#backpressurePolicy === "close-slow") {
        slot.closed = true;
        this.#totalDeliveryFailures += 1;
        this.#telemetry?.onDeliveryFailure?.("slow_client_closed");
        slot.notify?.();
        return;
      }
      if (this.#backpressurePolicy === "drop-newest") {
        this.#totalDropped += 1;
        this.#totalDeliveryFailures += 1;
        this.#telemetry?.onDeliveryFailure?.("backpressure_drop");
        return;
      }
      // "drop-oldest"
      slot.queue.shift();
      this.#totalDropped += 1;
      this.#totalDeliveryFailures += 1;
      this.#telemetry?.onDeliveryFailure?.("backpressure_drop");
    }

    slot.queue.push(frame);
    slot.notify?.();
  }

  subscribe(options: SubscribeOptions = {}): AsyncIterable<string> {
    if (this.#closed) {
      throw new ServiceUnavailableError(`EventStream "${this.name}" is closed.`);
    }

    if (this.#subscribers.size >= this.#maxConnections) {
      throw new ServiceUnavailableError(
        `EventStream "${this.name}" reached maxConnections (${String(this.#maxConnections)}).`,
      );
    }

    const clientKey = options.clientKey;
    if (clientKey !== undefined && this.#maxConnectionsPerKey !== undefined) {
      const currentForKey = this.#connectionsByKey.get(clientKey) ?? 0;
      if (currentForKey >= this.#maxConnectionsPerKey) {
        throw new TooManyRequestsError(
          `Too many concurrent stream connections for client key "${clientKey}".`,
        );
      }
    }

    const slot: SubscriberSlot = {
      channel: options.channel,
      clientKey,
      closed: false,
      closeWhen: options.closeWhen,
      filter: options.filter,
      queue: [],
    };

    this.#subscribers.add(slot);
    if (clientKey !== undefined) {
      this.#connectionsByKey.set(clientKey, (this.#connectionsByKey.get(clientKey) ?? 0) + 1);
    }
    this.#telemetry?.onConnectionOpened?.(options.channel);

    const heartbeatMs = options.heartbeatIntervalMs ?? this.#heartbeatIntervalMs;
    let cleanedUp = false;
    let heartbeatTimer: NodeJS.Timeout | undefined;
    let onAbort: (() => void) | undefined;

    const cleanup = (): void => {
      if (cleanedUp) {
        return;
      }
      cleanedUp = true;
      slot.closed = true;
      if (heartbeatTimer !== undefined) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = undefined;
      }
      if (onAbort !== undefined && options.signal !== undefined) {
        options.signal.removeEventListener("abort", onAbort);
      }
      this.#subscribers.delete(slot);
      if (clientKey !== undefined) {
        const count = this.#connectionsByKey.get(clientKey) ?? 0;
        if (count <= 1) {
          this.#connectionsByKey.delete(clientKey);
        } else {
          this.#connectionsByKey.set(clientKey, count - 1);
        }
      }
      this.#telemetry?.onConnectionClosed?.(options.channel);
      slot.notify?.();
    };

    const isClosed = (): boolean => cleanedUp || slot.closed || this.#closed;

    if (options.signal !== undefined) {
      if (options.signal.aborted) {
        cleanup();
      } else {
        onAbort = (): void => {
          cleanup();
        };
        options.signal.addEventListener("abort", onAbort, { once: true });
      }
    }

    if (!isClosed() && heartbeatMs > 0) {
      heartbeatTimer = setInterval(() => {
        if (isClosed()) {
          cleanup();
          return;
        }
        if (slot.queue.length === 0) {
          slot.queue.push(formatSseComment("heartbeat"));
          slot.notify?.();
        }
      }, heartbeatMs);
      heartbeatTimer.unref();
    }

    const replayStore = this.#replayStore;
    const redactFields = this.#redactFields;
    const telemetry = this.#telemetry;
    const incrementDeliveryFailures = (): void => {
      this.#totalDeliveryFailures += 1;
    };

    return {
      [Symbol.asyncIterator](): AsyncIterator<string> {
        let replayed = false;

        return {
          async next(): Promise<IteratorResult<string>> {
            if (!replayed) {
              replayed = true;
              if (
                options.lastEventId !== undefined &&
                options.lastEventId.length > 0 &&
                replayStore !== undefined &&
                !slot.closed
              ) {
                try {
                  const missed = await replayStore.getSince(options.lastEventId, options.channel);
                  for (let i = missed.length - 1; i >= 0; i -= 1) {
                    const evt = missed[i];
                    if (evt === undefined) continue;
                    if (options.filter !== undefined && !options.filter(evt)) continue;
                    slot.queue.unshift(formatSseFrame(evt, redactFields));
                  }
                } catch {
                  incrementDeliveryFailures();
                  telemetry?.onDeliveryFailure?.("serialization_error");
                }
              }
            }

            while (slot.queue.length === 0) {
              if (isClosed() || options.signal?.aborted === true) {
                cleanup();
                return { done: true, value: undefined };
              }
              await new Promise<void>((resolve) => {
                slot.notify = () => {
                  slot.notify = undefined;
                  resolve();
                };
              });
            }

            const frame = slot.queue.shift();
            if (frame === undefined) {
              cleanup();
              return { done: true, value: undefined };
            }
            return { done: false, value: frame };
          },

          return(): Promise<IteratorResult<string>> {
            cleanup();
            return Promise.resolve({ done: true, value: undefined });
          },
        };
      },
    };
  }

  close(): Promise<void> {
    if (this.#closePromise !== undefined) {
      return this.#closePromise;
    }
    if (this.#closed) {
      return Promise.resolve();
    }
    this.#closed = true;
    this.#closePromise = (async () => {
      for (const slot of [...this.#subscribers]) {
        slot.closed = true;
        slot.notify?.();
      }
      this.#subscribers.clear();
      this.#connectionsByKey.clear();
      await this.#replayStore?.close?.();
    })();
    return this.#closePromise;
  }

  getStats(): StreamStats {
    return Object.freeze({
      activeConnections: this.#subscribers.size,
      closed: this.#closed,
      totalDeliveryFailures: this.#totalDeliveryFailures,
      totalDropped: this.#totalDropped,
      totalPublished: this.#totalPublished,
    });
  }

  asHealthCheck(): {
    readonly name: string;
    check: () => StreamHealthStatus;
  } {
    return {
      name: `stream:${this.name}`,
      check: (): StreamHealthStatus =>
        Object.freeze({
          details: Object.freeze({
            activeConnections: this.#subscribers.size,
            closed: this.#closed,
            totalDeliveryFailures: this.#totalDeliveryFailures,
            totalDropped: this.#totalDropped,
            totalPublished: this.#totalPublished,
          }),
          latencyMs: 0,
          message: this.#closed
            ? `EventStream "${this.name}" is closed.`
            : `EventStream "${this.name}" is active.`,
          name: `stream:${this.name}`,
          status: this.#closed ? "unavailable" : "healthy",
          timestamp: this.#clock(),
        }),
    };
  }
}

export function createEventStream(options: EventStreamOptions = {}): EventStream {
  return new EventStream(options);
}
