import { performance } from "node:perf_hooks";

import { CacheConfigurationError, CacheError } from "./errors.js";
import { MemoryCacheStore } from "./memory-store.js";
import { CACHE_STORE_TOKEN } from "./tokens.js";

import type {
  CacheFailurePolicy,
  CacheGetOrSetOptions,
  CacheHealthStatus,
  CacheSetOptions,
  CacheStats,
  CacheStore,
  CacheTelemetryHooks,
} from "./contracts.js";

export interface CacheOptions {
  readonly defaultTtl?: number | undefined;
  readonly defaultTtlMs?: number | undefined;
  readonly keyPrefix?: string | undefined;
  readonly name?: string | undefined;
  readonly namespace?: string | undefined;
  readonly onError?: ((operation: string, key: string, error: unknown) => void) | undefined;
  readonly readFailurePolicy?: CacheFailurePolicy | undefined;
  readonly stampedeProtection?: boolean | undefined;
  readonly store?: CacheStore | undefined;
  readonly telemetry?: CacheTelemetryHooks | undefined;
  readonly writeFailurePolicy?: CacheFailurePolicy | undefined;
}

const MAX_CACHE_KEY_LENGTH = 512;

function validateCacheKeySegment(label: string, value: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new CacheConfigurationError(
      "ROVIX_CACHE_INVALID_KEY",
      `${label} must be a non-empty string.`,
    );
  }
  if (value.length > MAX_CACHE_KEY_LENGTH) {
    throw new CacheConfigurationError(
      "ROVIX_CACHE_INVALID_KEY",
      `${label} exceeds maximum length (${String(MAX_CACHE_KEY_LENGTH)}).`,
    );
  }
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f || code === 0x20) {
      throw new CacheConfigurationError(
        "ROVIX_CACHE_INVALID_KEY",
        `${label} must not contain whitespace or control characters.`,
      );
    }
  }
  return value;
}

function resolveTtlMs(
  options:
    { readonly ttlMs?: number | undefined; readonly ttlSeconds?: number | undefined } | undefined,
  fallbackTtlMs: number | undefined,
): number | undefined {
  if (options?.ttlMs !== undefined) {
    if (!Number.isFinite(options.ttlMs)) {
      throw new CacheConfigurationError(
        "ROVIX_CACHE_INVALID_TTL",
        "Cache ttlMs must be a finite number.",
      );
    }
    return Math.trunc(options.ttlMs);
  }
  if (options?.ttlSeconds !== undefined) {
    if (!Number.isFinite(options.ttlSeconds)) {
      throw new CacheConfigurationError(
        "ROVIX_CACHE_INVALID_TTL",
        "Cache ttlSeconds must be a finite number.",
      );
    }
    return Math.trunc(options.ttlSeconds * 1000);
  }
  return fallbackTtlMs;
}

function isCacheStore(value: unknown): value is CacheStore {
  return (
    typeof value === "object" &&
    value !== null &&
    "get" in value &&
    typeof value.get === "function" &&
    "set" in value &&
    typeof value.set === "function" &&
    "delete" in value &&
    typeof value.delete === "function"
  );
}

/**
 * Typed cache coordinator with namespace isolation, TTL management,
 * single-flight cache stampede protection, explicit failure policies,
 * and telemetry hooks.
 */
export class CacheManager {
  static readonly inject = [CACHE_STORE_TOKEN] as const;

  readonly name: string;
  readonly #store: CacheStore;
  readonly #prefix: string;
  readonly #defaultTtlMs: number | undefined;
  readonly #readFailurePolicy: CacheFailurePolicy;
  readonly #writeFailurePolicy: CacheFailurePolicy;
  readonly #stampedeProtection: boolean;
  readonly #telemetry: CacheTelemetryHooks | undefined;
  readonly #onError: ((operation: string, key: string, error: unknown) => void) | undefined;
  readonly #inFlight = new Map<string, Promise<unknown>>();

  #errors = 0;
  #hits = 0;
  #misses = 0;
  #sets = 0;
  #deletes = 0;
  #invalidations = 0;

  constructor(storeOrOptions: CacheStore | CacheOptions = {}) {
    const options: CacheOptions = isCacheStore(storeOrOptions)
      ? { store: storeOrOptions }
      : storeOrOptions;

    this.#store = options.store ?? new MemoryCacheStore();
    this.name = options.name ?? this.#store.name;

    const keyPrefix = options.keyPrefix ?? "";
    const namespace = options.namespace ?? "";
    if (keyPrefix.length > 0) {
      validateCacheKeySegment("keyPrefix", keyPrefix);
    }
    if (namespace.length > 0) {
      validateCacheKeySegment("namespace", namespace);
    }

    this.#prefix =
      keyPrefix.length > 0 && namespace.length > 0
        ? `${keyPrefix}${keyPrefix.endsWith(":") ? "" : ":"}${namespace}:`
        : keyPrefix.length > 0
          ? `${keyPrefix}${keyPrefix.endsWith(":") ? "" : ":"}`
          : namespace.length > 0
            ? `${namespace}:`
            : "";

    if (options.defaultTtlMs !== undefined) {
      if (!Number.isFinite(options.defaultTtlMs) || options.defaultTtlMs <= 0) {
        throw new CacheConfigurationError(
          "ROVIX_CACHE_INVALID_TTL",
          "Cache defaultTtlMs must be a positive finite number.",
        );
      }
      this.#defaultTtlMs = Math.trunc(options.defaultTtlMs);
    } else if (options.defaultTtl !== undefined) {
      if (!Number.isFinite(options.defaultTtl) || options.defaultTtl <= 0) {
        throw new CacheConfigurationError(
          "ROVIX_CACHE_INVALID_TTL",
          "Cache defaultTtl (seconds) must be a positive finite number.",
        );
      }
      this.#defaultTtlMs = Math.trunc(options.defaultTtl * 1000);
    }

    this.#readFailurePolicy = options.readFailurePolicy ?? "fail-open";
    this.#writeFailurePolicy = options.writeFailurePolicy ?? "fail-open";
    this.#stampedeProtection = options.stampedeProtection ?? true;
    this.#telemetry = options.telemetry;
    this.#onError = options.onError;
  }

  get isDistributed(): boolean {
    return this.#store.isDistributed;
  }

  get store(): CacheStore {
    return this.#store;
  }

  namespaced(namespace: string): CacheManager {
    validateCacheKeySegment("namespace", namespace);
    return new CacheManager({
      ...(this.#defaultTtlMs !== undefined ? { defaultTtlMs: this.#defaultTtlMs } : {}),
      keyPrefix: `${this.#prefix}${namespace}:`,
      name: `${this.name}:${namespace}`,
      onError: this.#onError,
      readFailurePolicy: this.#readFailurePolicy,
      stampedeProtection: this.#stampedeProtection,
      store: this.#store,
      telemetry: this.#telemetry,
      writeFailurePolicy: this.#writeFailurePolicy,
    });
  }

  async get<T = unknown>(key: string): Promise<T | undefined> {
    const qualified = this.#qualifyKey(key);
    const start = performance.now();

    try {
      const value = (await this.#store.get(qualified)) as T | undefined;
      const durationMs = performance.now() - start;
      if (value === undefined) {
        this.#misses += 1;
        this.#telemetry?.onMiss?.(qualified, durationMs);
      } else {
        this.#hits += 1;
        this.#telemetry?.onHit?.(qualified, durationMs);
      }
      return value;
    } catch (error) {
      this.#reportError("get", qualified, error);
      if (this.#readFailurePolicy === "fail-open") {
        this.#misses += 1;
        return undefined;
      }
      throw error instanceof CacheError
        ? error
        : new CacheError(
            "ROVIX_CACHE_READ_FAILED",
            `Cache read failed for key "${qualified}".`,
            error,
          );
    }
  }

  async set(key: string, value: unknown, options?: CacheSetOptions): Promise<void> {
    const qualified = this.#qualifyKey(key);
    const ttlMs = resolveTtlMs(options, this.#defaultTtlMs);
    const tags = options?.tags?.map(
      (tag) => `${this.#prefix}${validateCacheKeySegment("tag", tag)}`,
    );
    const start = performance.now();

    try {
      await this.#store.set(qualified, value, {
        ...(tags !== undefined ? { tags } : {}),
        ...(ttlMs !== undefined ? { ttlMs } : {}),
      });
      this.#sets += 1;
      this.#telemetry?.onSet?.(qualified, ttlMs, performance.now() - start);
    } catch (error) {
      this.#reportError("set", qualified, error);
      if (this.#writeFailurePolicy === "fail-open") {
        return;
      }
      throw error instanceof CacheError
        ? error
        : new CacheError(
            "ROVIX_CACHE_WRITE_FAILED",
            `Cache write failed for key "${qualified}".`,
            error,
          );
    }
  }

  async delete(key: string): Promise<boolean> {
    const qualified = this.#qualifyKey(key);
    const start = performance.now();

    try {
      const deleted = await this.#store.delete(qualified);
      if (deleted) {
        this.#deletes += 1;
      }
      this.#telemetry?.onDelete?.(qualified, deleted, performance.now() - start);
      return deleted;
    } catch (error) {
      this.#reportError("delete", qualified, error);
      if (this.#writeFailurePolicy === "fail-open") {
        return false;
      }
      throw error instanceof CacheError
        ? error
        : new CacheError(
            "ROVIX_CACHE_DELETE_FAILED",
            `Cache delete failed for key "${qualified}".`,
            error,
          );
    }
  }

  async has(key: string): Promise<boolean> {
    const qualified = this.#qualifyKey(key);
    try {
      if (this.#store.has !== undefined) {
        return await this.#store.has(qualified);
      }
      return (await this.#store.get(qualified)) !== undefined;
    } catch (error) {
      this.#reportError("has", qualified, error);
      if (this.#readFailurePolicy === "fail-open") {
        return false;
      }
      throw error instanceof CacheError
        ? error
        : new CacheError(
            "ROVIX_CACHE_READ_FAILED",
            `Cache exists check failed for key "${qualified}".`,
            error,
          );
    }
  }

  /**
   * Reads from cache or computes via `factory` and stores the result.
   * With `stampedeProtection` enabled (default), concurrent callers missing the same key
   * coalesce onto a single in-flight computation in this Node.js process.
   */
  async getOrSet<T = unknown>(
    key: string,
    factory: () => Promise<T> | T,
    options?: CacheGetOrSetOptions,
  ): Promise<T> {
    const cached = await this.get<T>(key);
    if (cached !== undefined) {
      return cached;
    }

    const qualified = this.#qualifyKey(key);
    const useStampede = options?.stampedeProtection ?? this.#stampedeProtection;

    if (useStampede) {
      const active = this.#inFlight.get(qualified);
      if (active !== undefined) {
        return (await active) as T;
      }
    }

    const computePromise = (async (): Promise<T> => {
      const value = await factory();
      if (value !== undefined) {
        await this.set(key, value, options);
      }
      return value;
    })();

    if (useStampede) {
      this.#inFlight.set(qualified, computePromise);
    }

    try {
      return await computePromise;
    } finally {
      if (useStampede) {
        this.#inFlight.delete(qualified);
      }
    }
  }

  async invalidateByPrefix(prefix: string): Promise<number> {
    validateCacheKeySegment("prefix", prefix);
    const qualifiedPrefix = `${this.#prefix}${prefix}`;

    try {
      let count = 0;
      if (this.#store.deleteByPrefix !== undefined) {
        count = await this.#store.deleteByPrefix(qualifiedPrefix);
      }
      this.#invalidations += count;
      this.#telemetry?.onInvalidate?.(`prefix:${qualifiedPrefix}`, count);
      return count;
    } catch (error) {
      this.#reportError("invalidateByPrefix", qualifiedPrefix, error);
      if (this.#writeFailurePolicy === "fail-open") {
        return 0;
      }
      throw error instanceof CacheError
        ? error
        : new CacheError(
            "ROVIX_CACHE_INVALIDATE_FAILED",
            `Cache prefix invalidation failed for "${qualifiedPrefix}".`,
            error,
          );
    }
  }

  async invalidateByTag(tag: string): Promise<number> {
    validateCacheKeySegment("tag", tag);
    const qualifiedTag = `${this.#prefix}${tag}`;

    try {
      let count = 0;
      if (this.#store.deleteByTag !== undefined) {
        count = await this.#store.deleteByTag(qualifiedTag);
      }
      this.#invalidations += count;
      this.#telemetry?.onInvalidate?.(`tag:${qualifiedTag}`, count);
      return count;
    } catch (error) {
      this.#reportError("invalidateByTag", qualifiedTag, error);
      if (this.#writeFailurePolicy === "fail-open") {
        return 0;
      }
      throw error instanceof CacheError
        ? error
        : new CacheError(
            "ROVIX_CACHE_INVALIDATE_FAILED",
            `Cache tag invalidation failed for "${qualifiedTag}".`,
            error,
          );
    }
  }

  async clear(): Promise<void> {
    try {
      if (this.#prefix.length > 0 && this.#store.deleteByPrefix !== undefined) {
        const count = await this.#store.deleteByPrefix(this.#prefix);
        this.#invalidations += count;
        return;
      }
      if (this.#store.clear !== undefined) {
        await this.#store.clear();
      }
    } catch (error) {
      this.#reportError("clear", this.#prefix || "*", error);
      if (this.#writeFailurePolicy === "fail-open") {
        return;
      }
      throw error instanceof CacheError
        ? error
        : new CacheError("ROVIX_CACHE_CLEAR_FAILED", "Cache clear failed.", error);
    }
  }

  getStats(): CacheStats {
    const storeStats = this.#store.getStats?.();
    return Object.freeze({
      deletes: this.#deletes,
      errors: this.#errors,
      evictions: storeStats?.evictions ?? 0,
      expirations: storeStats?.expirations ?? 0,
      hits: this.#hits,
      invalidations: this.#invalidations,
      misses: this.#misses,
      sets: this.#sets,
      ...(storeStats?.size !== undefined ? { size: storeStats.size } : {}),
    });
  }

  async ping(signal?: AbortSignal): Promise<CacheHealthStatus> {
    if (this.#store.ping !== undefined) {
      return this.#store.ping(signal);
    }
    const start = performance.now();
    try {
      await this.#store.get(`${this.#prefix}__rovix_health_ping__`);
      return Object.freeze({
        details: Object.freeze({ isDistributed: this.#store.isDistributed }),
        latencyMs: Math.round((performance.now() - start) * 100) / 100,
        name: this.name,
        status: "healthy",
        timestamp: Date.now(),
      });
    } catch (error) {
      return Object.freeze({
        error: error instanceof Error ? error.message : "Cache ping failed",
        latencyMs: Math.round((performance.now() - start) * 100) / 100,
        name: this.name,
        status: "unavailable",
        timestamp: Date.now(),
      });
    }
  }

  async dispose(): Promise<void> {
    this.#inFlight.clear();
    if (this.#store.dispose !== undefined) {
      await this.#store.dispose();
    }
  }

  #qualifyKey(key: string): string {
    validateCacheKeySegment("key", key);
    return `${this.#prefix}${key}`;
  }

  #reportError(operation: string, key: string, error: unknown): void {
    this.#errors += 1;
    try {
      this.#onError?.(operation, key, error);
    } catch {
      // Never throw from error hook
    }
    try {
      this.#telemetry?.onError?.(operation, key, error);
    } catch {
      // Never throw from telemetry hook
    }
  }
}

export function createCache(options: CacheOptions = {}): CacheManager {
  return new CacheManager(options);
}
