import { performance } from "node:perf_hooks";

import { CacheConfigurationError } from "./errors.js";

import type {
  CacheHealthStatus,
  CacheStats,
  CacheStore,
  CacheStoreSetOptions,
} from "./contracts.js";

export interface MemoryCacheStoreOptions {
  readonly cleanupIntervalMs?: number | undefined;
  readonly clock?: (() => number) | undefined;
  readonly cloneValues?: boolean | undefined;
  readonly maxEntries?: number | undefined;
  readonly name?: string | undefined;
}

interface MemoryCacheRecord {
  readonly createdAtMs: number;
  readonly expiresAtMs: number | undefined;
  readonly tags: readonly string[] | undefined;
  readonly value: unknown;
}

/**
 * Bounded process-local LRU + TTL in-memory {@link CacheStore}.
 *
 * WARNING: State is isolated to a single Node.js process and is NOT shared across
 * multiple application instances or worker processes. Use a distributed store
 * (such as `RedisCacheStore`) for multi-instance production deployments.
 */
export class MemoryCacheStore implements CacheStore {
  readonly isDistributed = false;
  readonly name: string;

  readonly #entries = new Map<string, MemoryCacheRecord>();
  readonly #tagIndex = new Map<string, Set<string>>();
  readonly #clock: () => number;
  readonly #cloneValues: boolean;
  readonly #maxEntries: number;
  readonly #cleanupTimer: NodeJS.Timeout | undefined;

  #hits = 0;
  #misses = 0;
  #sets = 0;
  #deletes = 0;
  #invalidations = 0;
  #evictions = 0;
  #expirations = 0;

  constructor(options: MemoryCacheStoreOptions = {}) {
    this.name = options.name ?? "memory-cache";
    this.#clock = options.clock ?? Date.now;
    this.#cloneValues = options.cloneValues ?? true;

    const maxEntries = options.maxEntries ?? 10_000;
    if (!Number.isInteger(maxEntries) || maxEntries < 1) {
      throw new CacheConfigurationError(
        "ROVIX_CACHE_INVALID_MAX_ENTRIES",
        "MemoryCacheStore maxEntries must be a positive integer.",
      );
    }
    this.#maxEntries = maxEntries;

    const cleanupIntervalMs = options.cleanupIntervalMs ?? 60_000;
    if (cleanupIntervalMs > 0) {
      this.#cleanupTimer = setInterval(() => {
        this.sweep();
      }, cleanupIntervalMs);
      if (typeof this.#cleanupTimer.unref === "function") {
        this.#cleanupTimer.unref();
      }
    }
  }

  get(key: string): unknown {
    const entry = this.#entries.get(key);
    if (entry === undefined) {
      this.#misses += 1;
      return undefined;
    }

    const now = this.#clock();
    if (entry.expiresAtMs !== undefined && now >= entry.expiresAtMs) {
      this.#removeEntry(key, entry);
      this.#expirations += 1;
      this.#misses += 1;
      return undefined;
    }

    // Refresh LRU order on hit
    this.#entries.delete(key);
    this.#entries.set(key, entry);
    this.#hits += 1;
    return this.#maybeClone(entry.value);
  }

  has(key: string): boolean {
    const entry = this.#entries.get(key);
    if (entry === undefined) {
      return false;
    }
    if (entry.expiresAtMs !== undefined && this.#clock() >= entry.expiresAtMs) {
      this.#removeEntry(key, entry);
      this.#expirations += 1;
      return false;
    }
    return true;
  }

  set(key: string, value: unknown, options: CacheStoreSetOptions = {}): void {
    const now = this.#clock();
    let expiresAtMs: number | undefined;
    if (options.ttlMs !== undefined) {
      if (!Number.isFinite(options.ttlMs) || options.ttlMs <= 0) {
        // Non-positive TTL immediately expires/removes existing entry
        this.delete(key);
        return;
      }
      expiresAtMs = now + options.ttlMs;
    }

    const existing = this.#entries.get(key);
    if (existing !== undefined) {
      this.#removeEntry(key, existing);
    } else if (this.#entries.size >= this.#maxEntries) {
      this.sweep(now);
      while (this.#entries.size >= this.#maxEntries) {
        const lruKey = this.#entries.keys().next().value;
        if (lruKey === undefined) {
          break;
        }
        const lruEntry = this.#entries.get(lruKey);
        if (lruEntry !== undefined) {
          this.#removeEntry(lruKey, lruEntry);
          this.#evictions += 1;
        }
      }
    }

    const tags =
      options.tags !== undefined && options.tags.length > 0
        ? Object.freeze([...new Set(options.tags)])
        : undefined;

    const record: MemoryCacheRecord = {
      createdAtMs: now,
      expiresAtMs,
      tags,
      value: this.#maybeClone(value),
    };

    this.#entries.set(key, record);
    if (tags !== undefined) {
      for (const tag of tags) {
        let keys = this.#tagIndex.get(tag);
        if (keys === undefined) {
          keys = new Set();
          this.#tagIndex.set(tag, keys);
        }
        keys.add(key);
      }
    }
    this.#sets += 1;
  }

  delete(key: string): boolean {
    const existing = this.#entries.get(key);
    if (existing === undefined) {
      return false;
    }
    this.#removeEntry(key, existing);
    this.#deletes += 1;
    return true;
  }

  deleteByPrefix(prefix: string): number {
    let removed = 0;
    for (const [key, entry] of [...this.#entries.entries()]) {
      if (key.startsWith(prefix)) {
        this.#removeEntry(key, entry);
        removed += 1;
      }
    }
    this.#invalidations += removed;
    return removed;
  }

  deleteByTag(tag: string): number {
    const keys = this.#tagIndex.get(tag);
    if (keys === undefined) {
      return 0;
    }
    let removed = 0;
    for (const key of [...keys]) {
      const entry = this.#entries.get(key);
      if (entry !== undefined) {
        this.#removeEntry(key, entry);
        removed += 1;
      }
    }
    this.#tagIndex.delete(tag);
    this.#invalidations += removed;
    return removed;
  }

  clear(): void {
    const count = this.#entries.size;
    this.#entries.clear();
    this.#tagIndex.clear();
    this.#invalidations += count;
  }

  sweep(now: number = this.#clock()): number {
    let expired = 0;
    for (const [key, entry] of this.#entries.entries()) {
      if (entry.expiresAtMs !== undefined && now >= entry.expiresAtMs) {
        this.#removeEntry(key, entry);
        expired += 1;
      }
    }
    this.#expirations += expired;
    return expired;
  }

  getStats(): CacheStats {
    return Object.freeze({
      deletes: this.#deletes,
      errors: 0,
      evictions: this.#evictions,
      expirations: this.#expirations,
      hits: this.#hits,
      invalidations: this.#invalidations,
      misses: this.#misses,
      sets: this.#sets,
      size: this.#entries.size,
    });
  }

  ping(): Promise<CacheHealthStatus> {
    const start = performance.now();
    this.sweep();
    const latencyMs = Math.round((performance.now() - start) * 100) / 100;
    return Promise.resolve(
      Object.freeze({
        details: Object.freeze({
          entries: this.#entries.size,
          isDistributed: false,
          maxEntries: this.#maxEntries,
        }),
        latencyMs,
        message: "In-memory cache is operational (process-local only).",
        name: this.name,
        status: "healthy",
        timestamp: Date.now(),
      }),
    );
  }

  dispose(): void {
    if (this.#cleanupTimer !== undefined) {
      clearInterval(this.#cleanupTimer);
    }
    this.#entries.clear();
    this.#tagIndex.clear();
  }

  #removeEntry(key: string, entry: MemoryCacheRecord): void {
    this.#entries.delete(key);
    if (entry.tags !== undefined) {
      for (const tag of entry.tags) {
        const keys = this.#tagIndex.get(tag);
        if (keys !== undefined) {
          keys.delete(key);
          if (keys.size === 0) {
            this.#tagIndex.delete(tag);
          }
        }
      }
    }
  }

  #maybeClone<T>(value: T): T {
    if (!this.#cloneValues || value === null || typeof value !== "object") {
      return value;
    }
    try {
      return structuredClone(value);
    } catch {
      return value;
    }
  }
}
