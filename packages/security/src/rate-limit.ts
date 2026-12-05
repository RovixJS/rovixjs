import {
  HttpError,
  TooManyRequestsError,
  type HttpMiddleware,
  type HttpRequest,
  type HttpResponseHeaderValue,
} from "@rovixjs/http";

import { type ProxyTrustConfig, resolveClientIp } from "./proxy.js";

export type RateLimitFailureMode = "fail-closed" | "fail-open";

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

export interface MemoryRateLimitStoreOptions {
  readonly cleanupIntervalMs?: number | undefined;
  readonly maxKeys?: number | undefined;
}

export class MemoryRateLimitStore implements RateLimitStore {
  readonly #buckets = new Map<string, MemoryBucket>();
  readonly #cleanupTimer: NodeJS.Timeout | undefined;
  readonly #maxKeys: number;

  constructor(optionsOrInterval: number | MemoryRateLimitStoreOptions = 60_000) {
    const cleanupIntervalMs =
      typeof optionsOrInterval === "number"
        ? optionsOrInterval
        : (optionsOrInterval.cleanupIntervalMs ?? 60_000);
    const requestedMaxKeys =
      typeof optionsOrInterval === "number" ? 10_000 : (optionsOrInterval.maxKeys ?? 10_000);
    this.#maxKeys = Math.max(1, Math.trunc(requestedMaxKeys));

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
      if (bucket === undefined && this.#buckets.size >= this.#maxKeys) {
        this.#sweep(now);
        if (this.#buckets.size >= this.#maxKeys) {
          const oldestKey = this.#buckets.keys().next().value;
          if (oldestKey !== undefined) {
            this.#buckets.delete(oldestKey);
          }
        }
      }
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

  #sweep(now: number = Date.now()): void {
    for (const [key, bucket] of this.#buckets.entries()) {
      if (now >= bucket.resetTime) {
        this.#buckets.delete(key);
      }
    }
  }
}

/**
 * Minimal structural Redis client contract compatible with `ioredis` and `node-redis` v4
 * without adding any runtime dependency to `@rovixjs/security`.
 */
export interface RedisClientLike {
  readonly del?: (key: string) => Promise<unknown>;
  readonly disconnect?: () => void;
  readonly eval?: (
    script: string,
    numKeysOrOptions: number | { keys: string[]; arguments: string[] },
    ...args: (string | number)[]
  ) => Promise<unknown>;
  readonly incr?: (key: string) => Promise<number>;
  readonly pExpire?: (key: string, ttlMs: number) => Promise<unknown>;
  readonly pTTL?: (key: string) => Promise<number>;
  readonly pexpire?: (key: string, ttlMs: number) => Promise<unknown>;
  readonly pttl?: (key: string) => Promise<number>;
  readonly quit?: () => Promise<unknown>;
}

export interface RedisRateLimitStoreOptions {
  readonly client: RedisClientLike;
  /** Whether `dispose()` should quit/disconnect the underlying client (default: false). */
  readonly disposeClient?: boolean | undefined;
  readonly keyPrefix?: string | undefined;
  readonly onDispose?: (() => Promise<void> | void) | undefined;
}

const ATOMIC_FIXED_WINDOW_LUA = `
local current = redis.call("INCR", KEYS[1])
if current == 1 then
  redis.call("PEXPIRE", KEYS[1], tonumber(ARGV[1]))
end
local ttl = redis.call("PTTL", KEYS[1])
if ttl < 0 then
  redis.call("PEXPIRE", KEYS[1], tonumber(ARGV[1]))
  ttl = tonumber(ARGV[1])
end
return { current, ttl }
`.trim();

/**
 * Distributed fixed-window Redis rate-limit store supporting multi-instance workers
 * via atomic Lua `INCR` + `PEXPIRE` + `PTTL` (with command fallback).
 */
export class RedisRateLimitStore implements RateLimitStore {
  readonly #client: RedisClientLike;
  readonly #disposeClient: boolean;
  readonly #keyPrefix: string;
  readonly #onDispose: (() => Promise<void> | void) | undefined;

  constructor(options: RedisRateLimitStoreOptions) {
    if (options.client.eval === undefined && options.client.incr === undefined) {
      throw new TypeError(
        "RedisRateLimitStore requires a Redis client implementing eval(...) or incr(...).",
      );
    }
    this.#client = options.client;
    this.#keyPrefix = options.keyPrefix ?? "rovix:rl:";
    this.#disposeClient = options.disposeClient ?? false;
    this.#onDispose = options.onDispose;
  }

  async increment(key: string, windowMs: number, maxRequests: number): Promise<RateLimitResult> {
    const namespacedKey = `${this.#keyPrefix}${key}`;
    const safeWindow = Math.max(1, Math.trunc(windowMs));

    let count: number;
    let ttlMs: number;

    if (typeof this.#client.eval === "function") {
      // Support both ioredis signature (script, numKeys, ...args) and node-redis ({ keys, arguments })
      const rawResult =
        this.#client.eval.length === 2
          ? await this.#client.eval(ATOMIC_FIXED_WINDOW_LUA, {
              arguments: [String(safeWindow)],
              keys: [namespacedKey],
            })
          : await this.#client.eval(ATOMIC_FIXED_WINDOW_LUA, 1, namespacedKey, safeWindow);

      if (!Array.isArray(rawResult) || rawResult.length < 2) {
        throw new Error("Redis rate limit script returned unexpected response format.");
      }
      count = Number(rawResult[0]);
      ttlMs = Number(rawResult[1]);
    } else if (typeof this.#client.incr === "function") {
      count = await this.#client.incr(namespacedKey);
      if (count === 1) {
        await this.#setExpire(namespacedKey, safeWindow);
      }
      ttlMs = await this.#readTtl(namespacedKey);
      if (ttlMs < 0) {
        await this.#setExpire(namespacedKey, safeWindow);
        ttlMs = safeWindow;
      }
    } else {
      throw new Error("Redis client does not implement eval or incr.");
    }

    if (!Number.isFinite(count) || count < 1) {
      throw new Error("Redis rate limit counter returned an invalid count.");
    }

    const resetMs = Number.isFinite(ttlMs) && ttlMs >= 0 ? ttlMs : safeWindow;
    const remaining = Math.max(0, maxRequests - count);
    const isLimited = count > maxRequests;

    return {
      isLimited,
      limit: maxRequests,
      remaining,
      resetMs,
    };
  }

  async reset(key: string): Promise<void> {
    if (typeof this.#client.del === "function") {
      await this.#client.del(`${this.#keyPrefix}${key}`);
    }
  }

  async dispose(): Promise<void> {
    if (this.#onDispose !== undefined) {
      await this.#onDispose();
    }
    if (this.#disposeClient) {
      if (typeof this.#client.quit === "function") {
        await this.#client.quit();
      } else if (typeof this.#client.disconnect === "function") {
        this.#client.disconnect();
      }
    }
  }

  async #setExpire(key: string, ttlMs: number): Promise<void> {
    if (typeof this.#client.pexpire === "function") {
      await this.#client.pexpire(key, ttlMs);
    } else if (typeof this.#client.pExpire === "function") {
      await this.#client.pExpire(key, ttlMs);
    }
  }

  async #readTtl(key: string): Promise<number> {
    if (typeof this.#client.pttl === "function") {
      return await this.#client.pttl(key);
    }
    if (typeof this.#client.pTTL === "function") {
      return await this.#client.pTTL(key);
    }
    return -1;
  }
}

export interface RateLimitOptions<TContext = unknown> {
  readonly failureMode?: RateLimitFailureMode | undefined;
  readonly keyGenerator?: ((context: TContext) => Promise<string> | string) | undefined;
  readonly maxRequests?: number | undefined;
  readonly message?: string | undefined;
  readonly onStoreError?: ((error: unknown, key: string) => void) | undefined;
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
  const failureMode: RateLimitFailureMode = options.failureMode ?? "fail-closed";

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

    let result: RateLimitResult;
    try {
      result = await store.increment(key, windowMs, maxRequests);
    } catch (cause) {
      try {
        options.onStoreError?.(cause, key);
      } catch {
        // Ignore telemetry errors in failure hook
      }
      if (failureMode === "fail-open") {
        return next();
      }
      throw new HttpError(503, "Rate limiting service is temporarily unavailable.", {
        cause,
        code: "ROVIX_RATE_LIMIT_UNAVAILABLE",
      });
    }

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
