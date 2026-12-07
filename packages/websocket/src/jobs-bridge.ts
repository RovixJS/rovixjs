import { sanitizeWebSocketData } from "./redact.js";

import type { WebSocketGateway } from "./gateway.js";
import type { JobEvent, JobEventPublisher } from "@rovixjs/jobs";

export interface JobWebSocketBridgeOptions {
  readonly includeResult?: boolean | undefined;
  readonly publishToBroker?: boolean | undefined;
  readonly redactFields?: readonly string[] | undefined;
  readonly roomPrefix?: string | undefined;
}

/**
 * Bridges `@rovixjs/jobs` lifecycle and progress events onto {@link WebSocketGateway}
 * rooms (`job:{jobId}`) and optional distributed {@link WebSocketBroker}.
 *
 * Delivery semantics follow the underlying WebSocket transport and optional Redis Pub/Sub
 * broker (best-effort, non-durable). Clients should fetch initial job state via HTTP or on
 * connect when exact state reconciliation is required.
 */
export class JobWebSocketBridge implements JobEventPublisher {
  readonly #gateway: WebSocketGateway;
  readonly #includeResult: boolean;
  readonly #publishToBroker: boolean;
  readonly #redactFields: readonly string[];
  readonly #roomPrefix: string;

  constructor(gateway: WebSocketGateway, options: JobWebSocketBridgeOptions = {}) {
    this.#gateway = gateway;
    this.#roomPrefix = options.roomPrefix ?? "job:";
    this.#includeResult = options.includeResult ?? true;
    this.#publishToBroker = options.publishToBroker ?? gateway.broker !== undefined;
    this.#redactFields = options.redactFields ?? [];
  }

  publish(event: JobEvent): void {
    if (this.#gateway.closed) {
      return;
    }

    const payload = sanitizeWebSocketData(
      {
        attempt: event.attempt,
        ...(event.correlationId !== undefined ? { correlationId: event.correlationId } : {}),
        ...(event.error !== undefined
          ? {
              error: {
                code: event.error.code,
                message: event.error.message,
                name: event.error.name,
                retryable: event.error.retryable,
              },
            }
          : {}),
        jobId: event.jobId,
        jobName: event.jobName,
        maxAttempts: event.maxAttempts,
        ...(event.progress !== undefined ? { progress: event.progress } : {}),
        queue: event.queue,
        ...(this.#includeResult && event.result !== undefined ? { result: event.result } : {}),
        status: event.status,
        timestampMs: event.timestampMs,
        type: event.type,
      },
      this.#redactFields,
    );

    const room = `${this.#roomPrefix}${event.jobId}`;
    const encoded = JSON.stringify(payload);
    void this.#gateway.broadcast(room, encoded, {
      publishToBroker: this.#publishToBroker,
    });
  }
}

export function createJobWebSocketBridge(
  gateway: WebSocketGateway,
  options?: JobWebSocketBridgeOptions,
): JobWebSocketBridge {
  return new JobWebSocketBridge(gateway, options);
}
