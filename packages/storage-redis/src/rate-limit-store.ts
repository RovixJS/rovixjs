import type { RedisManager } from "./client.js";
import type { StorageHealthStatus } from "./contracts.js";
import type { RateLimitResult, RateLimitStore } from "@rovixjs/security";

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

export interface RedisDistributedRateLimitStoreOptions {
  readonly keyPrefix?: string | undefined;
  readonly manager: RedisManager;
  readonly onRejected?: ((key: string, result: RateLimitResult) => void) | undefined;
}

/**
 * Distributed fixed-window Redis {@link RateLimitStore} backed by {@link RedisManager}
 * using atomic Lua `INCR` + `PEXPIRE` + `PTTL` for consistent multi-instance rate limiting.
 */
export class RedisDistributedRateLimitStore implements RateLimitStore {
  readonly #manager: RedisManager;
  readonly #namespacePrefix: string;
  readonly #onRejected: ((key: string, result: RateLimitResult) => void) | undefined;

  constructor(options: RedisDistributedRateLimitStoreOptions) {
    this.#manager = options.manager;
    this.#namespacePrefix = options.keyPrefix ?? "rl:";
    this.#onRejected = options.onRejected;
  }

  #qualify(key: string): string {
    return this.#manager.prefixKey(`${this.#namespacePrefix}${key}`);
  }

  async increment(key: string, windowMs: number, maxRequests: number): Promise<RateLimitResult> {
    const namespacedKey = this.#qualify(key);
    const safeWindow = Math.max(1, Math.trunc(windowMs));

    const rawResult = await this.#manager.exec("rate_limit.increment", (client) =>
      client.eval(ATOMIC_FIXED_WINDOW_LUA, 1, namespacedKey, safeWindow),
    );

    if (!Array.isArray(rawResult) || rawResult.length < 2) {
      throw new Error("Redis distributed rate limit script returned unexpected response format.");
    }

    const count = Number(rawResult[0]);
    const ttlMs = Number(rawResult[1]);

    if (!Number.isFinite(count) || count < 1) {
      throw new Error("Redis distributed rate limit counter returned an invalid count.");
    }

    const resetMs = Number.isFinite(ttlMs) && ttlMs >= 0 ? ttlMs : safeWindow;
    const remaining = Math.max(0, maxRequests - count);
    const isLimited = count > maxRequests;

    const result: RateLimitResult = {
      isLimited,
      limit: maxRequests,
      remaining,
      resetMs,
    };

    if (isLimited) {
      try {
        this.#onRejected?.(key, result);
      } catch {
        // Telemetry callback failure must never break rate limiting
      }
    }

    return result;
  }

  async reset(key: string): Promise<void> {
    const namespacedKey = this.#qualify(key);
    await this.#manager.exec("rate_limit.reset", (client) => client.del(namespacedKey));
  }

  ping(signal?: AbortSignal): Promise<StorageHealthStatus> {
    return this.#manager.ping(signal);
  }

  dispose(): Promise<void> {
    return this.#manager.close();
  }
}

export function createRedisRateLimitStore(
  options: RedisDistributedRateLimitStoreOptions,
): RedisDistributedRateLimitStore {
  return new RedisDistributedRateLimitStore(options);
}
