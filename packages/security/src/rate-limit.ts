import {
  TooManyRequestsError,
  type HttpMiddleware,
  type HttpRequest,
  type HttpResponseHeaderValue,
} from "@rovixjs-internal/http";

import { type ProxyTrustConfig, resolveClientIp } from "./proxy.js";

export interface RateLimitResult {
  readonly isLimited: boolean;
  readonly limit: number;
  readonly remaining: number;
  readonly resetMs: number;
}

export interface RateLimitStore {
  dispose?(): Promise<void> | void;
  increment(
    key: string,
    windowMs: number,
    maxRequests: number,
  ): Promise<RateLimitResult> | RateLimitResult;
  reset?(key: string): Promise<void> | void;
}

interface MemoryBucket {
  count: number;
  resetTime: number;
}

export class MemoryRateLimitStore implements RateLimitStore {
  readonly #buckets = new Map<string, MemoryBucket>();
  readonly #cleanupTimer: NodeJS.Timeout | undefined;

  constructor(cleanupIntervalMs = 60_000) {
    this.#cleanupTimer = setInterval(() => {
      this.#sweep();
    }, cleanupIntervalMs);
    if (typeof this.#cleanupTimer.unref === "function") {
      this.#cleanupTimer.unref();
    }
  }

  increment(key: string, windowMs: number, maxRequests: number): RateLimitResult {
    const now = Date.now();
    let bucket = this.#buckets.get(key);

    if (bucket === undefined || now >= bucket.resetTime) {
      bucket = {
        count: 1,
        resetTime: now + windowMs,
      };
      this.#buckets.set(key, bucket);
    } else {
      bucket.count += 1;
    }

    const remaining = Math.max(0, maxRequests - bucket.count);
    const resetMs = Math.max(0, bucket.resetTime - now);
    const isLimited = bucket.count > maxRequests;

    return {
      isLimited,
      limit: maxRequests,
      remaining,
      resetMs,
    };
  }

  reset(key: string): void {
    this.#buckets.delete(key);
  }

  dispose(): void {
    if (this.#cleanupTimer !== undefined) {
      clearInterval(this.#cleanupTimer);
    }
    this.#buckets.clear();
  }

  #sweep(): void {
    const now = Date.now();
    for (const [key, bucket] of this.#buckets.entries()) {
      if (now >= bucket.resetTime) {
        this.#buckets.delete(key);
      }
    }
  }
}

export interface RateLimitOptions<TContext = unknown> {
  readonly keyGenerator?: ((context: TContext) => Promise<string> | string) | undefined;
  readonly maxRequests?: number | undefined;
  readonly message?: string | undefined;
  readonly skip?: ((context: TContext) => boolean | Promise<boolean>) | undefined;
  readonly store?: RateLimitStore | undefined;
  readonly trustProxy?: ProxyTrustConfig | undefined;
  readonly windowMs?: number | undefined;
}

function extractRequest(context: unknown): HttpRequest | undefined {
  if (typeof context === "object" && context !== null) {
    if ("request" in context && typeof context.request === "object") {
      return (context as { request: HttpRequest }).request;
    }
    if ("method" in context && "headers" in context && "url" in context) {
      return context as HttpRequest;
    }
  }
  return undefined;
}

export function rateLimit<TContext>(
  options: RateLimitOptions<TContext> = {},
): HttpMiddleware<TContext> {
  const windowMs = options.windowMs ?? 60_000;
  const maxRequests = options.maxRequests ?? 100;
  const store = options.store ?? new MemoryRateLimitStore();
  const message = options.message ?? "Too many requests, please try again later.";
  const trustProxy = options.trustProxy ?? false;

  return async (context, next) => {
    if (options.skip !== undefined && (await options.skip(context))) {
      return next();
    }

    let key: string;
    if (options.keyGenerator !== undefined) {
      key = await options.keyGenerator(context);
    } else {
      const request = extractRequest(context);
      key = request !== undefined ? resolveClientIp(request, trustProxy) : "127.0.0.1";
    }

    const result = await store.increment(key, windowMs, maxRequests);
    const resetSeconds = Math.ceil(result.resetMs / 1000);

    const rateHeaders: Record<string, HttpResponseHeaderValue> = {
      "ratelimit-limit": String(result.limit),
      "ratelimit-remaining": String(result.remaining),
      "ratelimit-reset": String(resetSeconds),
    };

    if (result.isLimited) {
      rateHeaders["retry-after"] = String(Math.max(1, resetSeconds));
      throw new TooManyRequestsError(message, {
        code: "ROVIX_RATE_LIMITED",
        headers: rateHeaders,
      });
    }

    const response = await next();
    return Object.freeze({
      ...response,
      headers: Object.freeze({
        ...(response.headers ?? {}),
        ...rateHeaders,
      }),
    });
  };
}
