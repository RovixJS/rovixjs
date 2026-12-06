import { randomBytes } from "node:crypto";

import { safeRedisJsonParse, safeRedisJsonStringify, type RedisManager } from "./client.js";
import { RedisConfigurationError, RedisLockError } from "./errors.js";

import type {
  AcquireLockOptions,
  DistributedKeyValueSetOptions,
  DistributedKeyValueStore,
  DistributedLockHandle,
  DistributedLockManager,
  StorageHealthStatus,
} from "./contracts.js";

const COMPARE_AND_SET_LUA = `
local current = redis.call("GET", KEYS[1])
if ARGV[1] == "__ROVIX_ABSENT__" then
  if current ~= false then
    return 0
  end
elseif current ~= ARGV[1] then
  return 0
end
if tonumber(ARGV[3]) > 0 then
  redis.call("SET", KEYS[1], ARGV[2], "PX", tonumber(ARGV[3]))
else
  local remTtl = redis.call("PTTL", KEYS[1])
  if remTtl > 0 then
    redis.call("SET", KEYS[1], ARGV[2], "PX", remTtl)
  else
    redis.call("SET", KEYS[1], ARGV[2])
  end
end
return 1
`.trim();

const DELETE_IF_EQUALS_LUA = `
local current = redis.call("GET", KEYS[1])
if current == ARGV[1] then
  return redis.call("DEL", KEYS[1])
end
return 0
`.trim();

const LOCK_RELEASE_LUA = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("DEL", KEYS[1])
end
return 0
`.trim();

const LOCK_EXTEND_LUA = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("PEXPIRE", KEYS[1], tonumber(ARGV[2]))
end
return 0
`.trim();

export interface RedisKeyValueStoreOptions {
  readonly manager: RedisManager;
  readonly name?: string | undefined;
  readonly namespace?: string | undefined;
}

/**
 * Redis-backed {@link DistributedKeyValueStore} with key namespace isolation,
 * TTL support, prototype-safe JSON serialization, and atomic Lua CAS operations.
 */
export class RedisKeyValueStore implements DistributedKeyValueStore {
  readonly isDistributed = true;
  readonly name: string;

  readonly #manager: RedisManager;
  readonly #namespacePrefix: string;

  constructor(options: RedisKeyValueStoreOptions) {
    this.#manager = options.manager;
    this.name = options.name ?? `redis-kv:${options.manager.name}`;
    this.#namespacePrefix = options.namespace !== undefined ? `${options.namespace}:` : "kv:";
  }

  #qualify(key: string): string {
    return this.#manager.prefixKey(`${this.#namespacePrefix}${key}`);
  }

  async get<T = unknown>(key: string): Promise<T | undefined> {
    const qualified = this.#qualify(key);
    const raw = await this.#manager.exec("kv.get", (client) => client.get(qualified));
    if (raw === null) {
      return undefined;
    }
    return safeRedisJsonParse(raw) as T;
  }

  async set(
    key: string,
    value: unknown,
    options: DistributedKeyValueSetOptions = {},
  ): Promise<boolean> {
    const qualified = this.#qualify(key);
    const encoded = safeRedisJsonStringify(value);
    const args: (string | number)[] = [];

    if (options.ttlMs !== undefined) {
      if (!Number.isFinite(options.ttlMs) || options.ttlMs <= 0) {
        return !(await this.delete(key));
      }
      args.push("PX", Math.max(1, Math.trunc(options.ttlMs)));
    }
    if (options.nx === true) {
      args.push("NX");
    } else if (options.xx === true) {
      args.push("XX");
    }

    const res = await this.#manager.exec("kv.set", (client) =>
      client.set(qualified, encoded, ...args),
    );
    return res === "OK";
  }

  async compareAndSet<T = unknown>(
    key: string,
    expectedValue: T | undefined,
    nextValue: T,
    options: { readonly ttlMs?: number | undefined } = {},
  ): Promise<boolean> {
    const qualified = this.#qualify(key);
    const expectedEncoded =
      expectedValue === undefined ? "__ROVIX_ABSENT__" : safeRedisJsonStringify(expectedValue);
    const nextEncoded = safeRedisJsonStringify(nextValue);
    const ttlMs =
      options.ttlMs !== undefined && Number.isFinite(options.ttlMs) && options.ttlMs > 0
        ? Math.trunc(options.ttlMs)
        : 0;

    const result = await this.#manager.exec("kv.cas", (client) =>
      client.eval(COMPARE_AND_SET_LUA, 1, qualified, expectedEncoded, nextEncoded, ttlMs),
    );
    return Number(result) === 1;
  }

  async deleteIfEquals(key: string, expectedValue: unknown): Promise<boolean> {
    const qualified = this.#qualify(key);
    const expectedEncoded = safeRedisJsonStringify(expectedValue);
    const result = await this.#manager.exec("kv.delete_if_eq", (client) =>
      client.eval(DELETE_IF_EQUALS_LUA, 1, qualified, expectedEncoded),
    );
    return Number(result) > 0;
  }

  async delete(key: string): Promise<boolean> {
    const qualified = this.#qualify(key);
    const deleted = await this.#manager.exec("kv.del", (client) => client.del(qualified));
    return deleted > 0;
  }

  async exists(key: string): Promise<boolean> {
    const qualified = this.#qualify(key);
    const count = await this.#manager.exec("kv.exists", (client) => client.exists(qualified));
    return count > 0;
  }

  async pExpire(key: string, ttlMs: number): Promise<boolean> {
    const qualified = this.#qualify(key);
    const res = await this.#manager.exec("kv.pexpire", (client) =>
      client.pexpire(qualified, Math.max(1, Math.trunc(ttlMs))),
    );
    return res === 1;
  }

  async pTtl(key: string): Promise<number> {
    const qualified = this.#qualify(key);
    return this.#manager.exec("kv.pttl", (client) => client.pttl(qualified));
  }

  ping(signal?: AbortSignal): Promise<StorageHealthStatus> {
    return this.#manager.ping(signal);
  }

  dispose(): Promise<void> {
    return this.#manager.close();
  }
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted === true) {
    return Promise.reject(
      signal.reason instanceof Error ? signal.reason : new Error("Lock wait aborted."),
    );
  }
  return new Promise<void>((resolve, reject) => {
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(signal?.reason instanceof Error ? signal.reason : new Error("Lock wait aborted."));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    if (typeof timer.unref === "function") {
      timer.unref();
    }
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export interface RedisDistributedLockOptions {
  readonly manager: RedisManager;
  readonly namespace?: string | undefined;
}

/**
 * Single-node / primary Redis distributed lock (`SET key token PX ttl NX` + token-verified
 * Lua release & extend). Note: this provides mutual exclusion against a single Redis
 * primary/cluster shard, not Redlock multi-datacenter quorum fencing.
 */
export class RedisDistributedLock implements DistributedLockManager {
  readonly #manager: RedisManager;
  readonly #namespacePrefix: string;

  constructor(options: RedisDistributedLockOptions) {
    this.#manager = options.manager;
    this.#namespacePrefix = options.namespace !== undefined ? `${options.namespace}:` : "lock:";
  }

  async acquire(
    key: string,
    ttlMs: number,
    options: AcquireLockOptions = {},
  ): Promise<DistributedLockHandle | undefined> {
    if (!Number.isFinite(ttlMs) || ttlMs <= 0) {
      throw new RedisConfigurationError(
        "ROVIX_REDIS_LOCK_INVALID_TTL",
        "Distributed lock ttlMs must be a positive finite number.",
      );
    }

    const safeTtlMs = Math.max(10, Math.trunc(ttlMs));
    const qualifiedKey = this.#manager.prefixKey(`${this.#namespacePrefix}${key}`);
    const ownerToken = randomBytes(16).toString("hex");
    const retries = Math.max(0, Math.trunc(options.retryCount ?? 0));
    const retryDelayMs = Math.max(10, Math.trunc(options.retryDelayMs ?? 50));

    for (let attempt = 0; attempt <= retries; attempt += 1) {
      if (options.signal?.aborted === true) {
        return undefined;
      }

      const acquired = await this.#manager.exec("lock.acquire", (client) =>
        client.set(qualifiedKey, ownerToken, "PX", safeTtlMs, "NX"),
      );

      if (acquired === "OK") {
        return Object.freeze({
          extend: async (nextTtlMs = safeTtlMs): Promise<boolean> => {
            const safeExtend = Math.max(10, Math.trunc(nextTtlMs));
            const res = await this.#manager.exec("lock.extend", (client) =>
              client.eval(LOCK_EXTEND_LUA, 1, qualifiedKey, ownerToken, safeExtend),
            );
            return Number(res) === 1;
          },
          key,
          release: async (): Promise<boolean> => {
            const res = await this.#manager.exec("lock.release", (client) =>
              client.eval(LOCK_RELEASE_LUA, 1, qualifiedKey, ownerToken),
            );
            return Number(res) === 1;
          },
          token: ownerToken,
          ttlMs: safeTtlMs,
        });
      }

      if (attempt < retries) {
        await delay(retryDelayMs, options.signal);
      }
    }

    return undefined;
  }

  async withLock<T>(
    key: string,
    ttlMs: number,
    fn: (handle: DistributedLockHandle) => Promise<T> | T,
    options: AcquireLockOptions = {},
  ): Promise<T> {
    const handle = await this.acquire(key, ttlMs, options);
    if (handle === undefined) {
      throw new RedisLockError(
        "ROVIX_REDIS_LOCK_NOT_ACQUIRED",
        `Could not acquire distributed lock "${key}".`,
        { connectionName: this.#manager.name },
      );
    }

    try {
      return await fn(handle);
    } finally {
      try {
        await handle.release();
      } catch {
        // Lock will expire via TTL if Redis is temporarily unreachable during release
      }
    }
  }
}
