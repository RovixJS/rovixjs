import {
  ForbiddenError,
  HttpResponseError,
  type HttpRequest,
  type HttpResponse,
  type HttpResponseHeaderValue,
} from "@rovixjs/http";

import { EventStream, formatSseFrame } from "./event-stream.js";
import { sanitizeStreamField } from "./redact.js";

import type { StreamEvent } from "./contracts.js";

export interface SseResponseOptions {
  readonly channel?: string | undefined;
  readonly clientKey?: string | undefined;
  readonly closeWhen?: ((event: StreamEvent) => boolean) | undefined;
  readonly filter?: ((event: StreamEvent) => boolean) | undefined;
  readonly headers?: Readonly<Record<string, HttpResponseHeaderValue>> | undefined;
  readonly heartbeatIntervalMs?: number | undefined;
  readonly lastEventId?: string | undefined;
  readonly retryMs?: number | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly statusCode?: number | undefined;
}

export interface SseEventInput<TData = unknown> {
  readonly data: TData;
  readonly event?: string | undefined;
  readonly id?: string | undefined;
  readonly retryMs?: number | undefined;
}

function isStreamEventLike(value: unknown): value is SseEventInput {
  return (
    typeof value === "object" && value !== null && !(value instanceof Uint8Array) && "data" in value
  );
}

function normalizeSseHeaders(
  customHeaders?: Readonly<Record<string, HttpResponseHeaderValue>>,
): Readonly<Record<string, HttpResponseHeaderValue>> {
  const result = Object.create(null) as Record<string, HttpResponseHeaderValue>;
  result["content-type"] = "text/event-stream; charset=utf-8";
  result["cache-control"] = "no-cache, no-transform";
  result["connection"] = "keep-alive";
  result["x-accel-buffering"] = "no";

  if (customHeaders !== undefined) {
    for (const [k, v] of Object.entries(customHeaders)) {
      if (typeof v === "string" && (v.includes("\r") || v.includes("\n"))) {
        throw new HttpResponseError(
          `SSE response header "${k}" must not contain CR or LF characters.`,
        );
      }
      result[k.toLowerCase()] = v;
    }
  }
  return Object.freeze(result);
}

/**
 * Create a transport-neutral Server-Sent Events {@link HttpResponse} from an {@link EventStream}
 * or any `AsyncIterable` of strings, bytes, or SSE event objects.
 */
export function sse(
  source: EventStream | AsyncIterable<string | Uint8Array | SseEventInput>,
  options: SseResponseOptions = {},
): HttpResponse {
  const headers = normalizeSseHeaders(options.headers);
  const statusCode = options.statusCode ?? 200;

  let stream: AsyncIterable<string | Uint8Array>;

  if (source instanceof EventStream) {
    stream = source.subscribe({
      channel: options.channel,
      clientKey: options.clientKey,
      closeWhen: options.closeWhen,
      filter: options.filter,
      heartbeatIntervalMs: options.heartbeatIntervalMs,
      lastEventId: options.lastEventId,
      signal: options.signal,
    });
  } else {
    stream = {
      [Symbol.asyncIterator](): AsyncIterator<string | Uint8Array> {
        const inner = source[Symbol.asyncIterator]();
        return {
          async next(): Promise<IteratorResult<string | Uint8Array>> {
            if (options.signal?.aborted === true) {
              await inner.return?.();
              return { done: true, value: undefined };
            }
            const res = await inner.next();
            if (res.done === true) {
              return { done: true, value: undefined };
            }
            const item = res.value;
            if (typeof item === "string" || item instanceof Uint8Array) {
              return { done: false, value: item };
            }
            if (isStreamEventLike(item)) {
              const formatted = formatSseFrame({
                data: item.data,
                event: item.event ?? "message",
                id: item.id ?? "",
                retryMs: item.retryMs ?? options.retryMs,
                timestampMs: Date.now(),
              });
              return { done: false, value: formatted };
            }
            return {
              done: false,
              value: formatSseFrame({
                data: item,
                event: "message",
                id: "",
                timestampMs: Date.now(),
              }),
            };
          },
          async return(): Promise<IteratorResult<string | Uint8Array>> {
            await inner.return?.();
            return { done: true, value: undefined };
          },
        };
      },
    };
  }

  return Object.freeze({
    headers,
    statusCode,
    stream,
  });
}

export interface CreateSseHandlerOptions<
  TContext extends { readonly request: HttpRequest; readonly signal: AbortSignal },
> {
  readonly authorize?: ((context: TContext) => Promise<boolean> | boolean) | undefined;
  readonly channel?: ((context: TContext) => string | undefined) | string | undefined;
  readonly clientKey?: ((context: TContext) => string | undefined) | undefined;
  readonly filter?: ((event: StreamEvent, context: TContext) => boolean) | undefined;
  readonly heartbeatIntervalMs?: number | undefined;
  readonly stream: EventStream;
}

/**
 * Create an authorized route handler serving SSE events with automatic `Last-Event-ID`,
 * disconnect cleanup, and per-client connection key extraction.
 */
export function createSseHandler<
  TContext extends { readonly request: HttpRequest; readonly signal: AbortSignal },
>(options: CreateSseHandlerOptions<TContext>): (context: TContext) => Promise<HttpResponse> {
  return async (context: TContext): Promise<HttpResponse> => {
    if (options.authorize !== undefined) {
      const allowed = await options.authorize(context);
      if (!allowed) {
        throw new ForbiddenError("Not authorized to subscribe to this event stream.");
      }
    }

    const rawLastEventId = context.request.headers["last-event-id"];
    const lastEventId =
      typeof rawLastEventId === "string"
        ? sanitizeStreamField(rawLastEventId.trim(), 256)
        : undefined;
    const channel =
      typeof options.channel === "function" ? options.channel(context) : options.channel;
    const clientKey = options.clientKey?.(context);

    return sse(options.stream, {
      channel,
      clientKey,
      ...(options.filter !== undefined
        ? { filter: (evt: StreamEvent) => options.filter?.(evt, context) ?? true }
        : {}),
      heartbeatIntervalMs: options.heartbeatIntervalMs,
      lastEventId,
      signal: context.signal,
    });
  };
}
