import type { EventStreamReplayStore, StreamEvent } from "./contracts.js";

export interface MemoryEventReplayStoreOptions {
  readonly clock?: (() => number) | undefined;
  readonly maxEvents?: number | undefined;
  readonly ttlMs?: number | undefined;
}

/**
 * Bounded in-memory SSE replay buffer keyed by monotonic event ID.
 */
export class MemoryEventReplayStore implements EventStreamReplayStore {
  readonly #clock: () => number;
  readonly #events: StreamEvent[] = [];
  readonly #maxEvents: number;
  readonly #ttlMs: number;

  constructor(options: MemoryEventReplayStoreOptions = {}) {
    this.#clock = options.clock ?? Date.now;
    this.#maxEvents = Math.max(1, options.maxEvents ?? 1_000);
    this.#ttlMs = Math.max(0, options.ttlMs ?? 300_000);
  }

  #prune(nowMs: number): void {
    if (this.#ttlMs > 0) {
      while (this.#events.length > 0) {
        const oldest = this.#events[0];
        if (oldest !== undefined && nowMs - oldest.timestampMs >= this.#ttlMs) {
          this.#events.shift();
        } else {
          break;
        }
      }
    }
    while (this.#events.length > this.#maxEvents) {
      this.#events.shift();
    }
  }

  append(event: StreamEvent): void {
    this.#events.push(event);
    this.#prune(this.#clock());
  }

  getSince(lastEventId: string, channel?: string): readonly StreamEvent[] {
    this.#prune(this.#clock());
    const idx = this.#events.findIndex((e) => e.id === lastEventId);
    if (idx === -1) {
      return Object.freeze([]);
    }
    const after = this.#events.slice(idx + 1);
    const filtered = channel !== undefined ? after.filter((e) => e.channel === channel) : after;
    return Object.freeze(filtered);
  }

  close(): void {
    this.#events.length = 0;
  }
}
