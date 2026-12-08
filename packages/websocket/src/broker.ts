import { randomUUID } from "node:crypto";

import { safeWebSocketJsonParse, sanitizeWebSocketData } from "./redact.js";

import type { WebSocketBroker, WebSocketBrokerMessage } from "./contracts.js";
import type { CoreLogger } from "@rovixjs/core";

/**
 * In-process {@link WebSocketBroker} for single-instance room/channel fan-out
 * and deterministic unit/integration testing.
 */
export class MemoryWebSocketBroker implements WebSocketBroker {
  readonly instanceId: string;
  readonly isDistributed = false;
  readonly name: string;

  readonly #channels = new Map<string, Set<(msg: WebSocketBrokerMessage) => void>>();
  readonly #clock: () => number;
  #closed = false;

  constructor(options: { readonly clock?: () => number; readonly name?: string } = {}) {
    this.name = options.name ?? "memory-websocket-broker";
    this.#clock = options.clock ?? Date.now;
    this.instanceId = `inst_${randomUUID().slice(0, 8)}`;
  }

  publish(channel: string, event: string, data: unknown): Promise<void> {
    if (this.#closed) {
      return Promise.resolve();
    }
    const listeners = this.#channels.get(channel);
    if (listeners === undefined || listeners.size === 0) {
      return Promise.resolve();
    }
    const message: WebSocketBrokerMessage = Object.freeze({
      channel,
      data: sanitizeWebSocketData(data),
      event,
      originInstanceId: this.instanceId,
      timestampMs: this.#clock(),
    });
    for (const listener of [...listeners]) {
      try {
        listener(message);
      } catch {
        // Isolate subscriber callback errors
      }
    }
    return Promise.resolve();
  }

  subscribe(
    channel: string,
    listener: (message: WebSocketBrokerMessage) => void,
  ): Promise<() => void> {
    if (this.#closed) {
      return Promise.resolve(() => {});
    }
    let set = this.#channels.get(channel);
    if (set === undefined) {
      set = new Set();
      this.#channels.set(channel, set);
    }
    set.add(listener);
    return Promise.resolve(() => {
      const current = this.#channels.get(channel);
      if (current === undefined) {
        return;
      }
      current.delete(listener);
      if (current.size === 0) {
        this.#channels.delete(channel);
      }
    });
  }

  close(): Promise<void> {
    this.#closed = true;
    this.#channels.clear();
    return Promise.resolve();
  }
}

export interface RedisPubSubPublisherLike {
  publish(channel: string, message: string): Promise<number>;
}

export interface RedisPubSubSubscriberLike {
  off?(event: string, listener: (...args: unknown[]) => void): unknown;
  on(event: string, listener: (...args: unknown[]) => void): unknown;
  subscribe(...channels: string[]): Promise<unknown>;
  unsubscribe(...channels: string[]): Promise<unknown>;
}

export interface RedisWebSocketBrokerOptions {
  readonly channelPrefix?: string | undefined;
  readonly clock?: (() => number) | undefined;
  readonly instanceId?: string | undefined;
  readonly logger?: CoreLogger | undefined;
  readonly name?: string | undefined;
  readonly publisher: RedisPubSubPublisherLike;
  readonly subscriber: RedisPubSubSubscriberLike;
}

/**
 * Redis Pub/Sub-backed distributed {@link WebSocketBroker} for cross-instance
 * real-time message fan-out.
 *
 * Delivery semantics: **at-most-once, best-effort, non-durable**.
 * Redis Pub/Sub does not persist messages or replay missed events after disconnect.
 * Use `@rovixjs/jobs` with `@rovixjs/storage-redis` when durability is required.
 */
export class RedisWebSocketBroker implements WebSocketBroker {
  readonly instanceId: string;
  readonly isDistributed = true;
  readonly name: string;

  readonly #channelPrefix: string;
  readonly #channels = new Map<string, Set<(msg: WebSocketBrokerMessage) => void>>();
  readonly #clock: () => number;
  readonly #logger: CoreLogger | undefined;
  readonly #onMessageBound: (rawChannel: unknown, rawPayload: unknown) => void;
  readonly #publisher: RedisPubSubPublisherLike;
  readonly #subscriber: RedisPubSubSubscriberLike;
  #closed = false;

  constructor(options: RedisWebSocketBrokerOptions) {
    this.name = options.name ?? "redis-websocket-broker";
    this.instanceId = options.instanceId ?? `ws_inst_${randomUUID().slice(0, 8)}`;
    this.#channelPrefix = options.channelPrefix ?? "rovix:ws:";
    this.#clock = options.clock ?? Date.now;
    this.#logger = options.logger;
    this.#publisher = options.publisher;
    this.#subscriber = options.subscriber;

    this.#onMessageBound = (rawChannel: unknown, rawPayload: unknown): void => {
      if (typeof rawChannel !== "string" || typeof rawPayload !== "string") {
        return;
      }
      if (!rawChannel.startsWith(this.#channelPrefix)) {
        return;
      }
      const channel = rawChannel.slice(this.#channelPrefix.length);
      const listeners = this.#channels.get(channel);
      if (listeners === undefined || listeners.size === 0) {
        return;
      }
      try {
        const parsed = safeWebSocketJsonParse(rawPayload) as Partial<WebSocketBrokerMessage>;
        if (typeof parsed.event !== "string") {
          return;
        }
        const message: WebSocketBrokerMessage = Object.freeze({
          channel,
          data: parsed.data,
          event: parsed.event,
          ...(typeof parsed.originInstanceId === "string"
            ? { originInstanceId: parsed.originInstanceId }
            : {}),
          timestampMs: typeof parsed.timestampMs === "number" ? parsed.timestampMs : this.#clock(),
        });
        for (const listener of [...listeners]) {
          try {
            listener(message);
          } catch {
            // Isolate subscriber callback errors
          }
        }
      } catch (cause) {
        this.#logger?.warn?.({
          event: "websocket.broker.decode_failed",
          resource: channel,
          state: cause instanceof Error ? cause.message : "invalid_json",
        });
      }
    };

    this.#subscriber.on("message", this.#onMessageBound);
  }

  #qualify(channel: string): string {
    return `${this.#channelPrefix}${channel}`;
  }

  async publish(channel: string, event: string, data: unknown): Promise<void> {
    if (this.#closed) {
      return;
    }
    const payload = JSON.stringify({
      channel,
      data: sanitizeWebSocketData(data),
      event,
      originInstanceId: this.instanceId,
      timestampMs: this.#clock(),
    });
    await this.#publisher.publish(this.#qualify(channel), payload);
  }

  async subscribe(
    channel: string,
    listener: (message: WebSocketBrokerMessage) => void,
  ): Promise<() => Promise<void>> {
    if (this.#closed) {
      return async () => {};
    }
    let set = this.#channels.get(channel);
    const isFirst = set === undefined;
    if (set === undefined) {
      set = new Set();
      this.#channels.set(channel, set);
    }
    set.add(listener);

    if (isFirst) {
      await this.#subscriber.subscribe(this.#qualify(channel));
    }

    return async () => {
      const current = this.#channels.get(channel);
      if (current === undefined) {
        return;
      }
      current.delete(listener);
      if (current.size === 0) {
        this.#channels.delete(channel);
        if (!this.#closed) {
          try {
            await this.#subscriber.unsubscribe(this.#qualify(channel));
          } catch {
            // Ignore unsubscribe error during teardown
          }
        }
      }
    };
  }

  async close(): Promise<void> {
    if (this.#closed) {
      return;
    }
    this.#closed = true;
    const channels = [...this.#channels.keys()].map((c) => this.#qualify(c));
    this.#channels.clear();
    this.#subscriber.off?.("message", this.#onMessageBound);
    if (channels.length > 0) {
      try {
        await this.#subscriber.unsubscribe(...channels);
      } catch {
        // Ignore unsubscribe error during close
      }
    }
  }
}

export function createRedisWebSocketBroker(
  options: RedisWebSocketBrokerOptions,
): RedisWebSocketBroker {
  return new RedisWebSocketBroker(options);
}
