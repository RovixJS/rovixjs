import { safeRedisJsonParse, safeRedisJsonStringify, type RedisManager } from "./client.js";
import { validateRedisKeySegment } from "./client.js";

import type {
  CacheHealthStatus,
  CacheStats,
  CacheStore,
  CacheStoreSetOptions,
} from "@rovixjs/cache";

export interface RedisCacheStoreOptions {
  readonly manager: RedisManager;
  readonly name?: string | undefined;
  readonly namespace?: string | undefined;
  readonly scanBatchSize?: number | undefined;
  readonly tagIndexTtlMs?: number | undefined;
}

const DEFAULT_TAG_INDEX_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Shared Redis-backed {@link CacheStore} supporting TTL expiration, safe JSON serialization,
 * tag-based invalidation, and non-blocking `SCAN` prefix invalidation.
 */
export class RedisCacheStore implements CacheStore {
  readonly isDistributed = true;
  readonly name: string;

  readonly #manager: RedisManager;
  readonly #namespacePrefix: string;
  readonly #tagPrefix: string;
  readonly #scanBatchSize: number;
  readonly #tagIndexTtlMs: number;

  #hits = 0;
  #misses = 0;
  #sets = 0;
  #deletes = 0;
  #invalidations = 0;
  #errors = 0;

  constructor(options: RedisCacheStoreOptions) {
    this.#manager = options.manager;
    this.name = options.name ?? `redis-cache:${options.manager.name}`;
    const ns = options.namespace ?? "cache";
    validateRedisKeySegment("namespace", ns);
    this.#namespacePrefix = `${ns}:`;
    this.#tagPrefix = `${ns}:_tag:`;
    this.#scanBatchSize = Math.max(10, Math.trunc(options.scanBatchSize ?? 100));
    this.#tagIndexTtlMs = Math.max(
      1000,
      Math.trunc(options.tagIndexTtlMs ?? DEFAULT_TAG_INDEX_TTL_MS),
    );
  }

  #dataKey(key: string): string {
    return this.#manager.prefixKey(`${this.#namespacePrefix}${key}`);
  }

  #tagKey(tag: string): string {
    return this.#manager.prefixKey(`${this.#tagPrefix}${tag}`);
  }

  async get<T = unknown>(key: string): Promise<T | undefined> {
    const qualified = this.#dataKey(key);
    try {
      const raw = await this.#manager.exec("cache.get", (client) => client.get(qualified));
      if (raw === null) {
        this.#misses += 1;
        return undefined;
      }
      this.#hits += 1;
      return safeRedisJsonParse(raw) as T;
    } catch (error) {
      this.#errors += 1;
      throw error;
    }
  }

  async has(key: string): Promise<boolean> {
    const qualified = this.#dataKey(key);
    try {
      const count = await this.#manager.exec("cache.has", (client) => client.exists(qualified));
      return count > 0;
    } catch (error) {
      this.#errors += 1;
      throw error;
    }
  }

  async set(key: string, value: unknown, options: CacheStoreSetOptions = {}): Promise<void> {
    const qualified = this.#dataKey(key);
    if (options.ttlMs !== undefined && (!Number.isFinite(options.ttlMs) || options.ttlMs <= 0)) {
      await this.delete(key);
      return;
    }

    const encoded = safeRedisJsonStringify(value);
    const ttlMs = options.ttlMs !== undefined ? Math.max(1, Math.trunc(options.ttlMs)) : undefined;

    try {
      await this.#manager.exec("cache.set", async (client) => {
        if (ttlMs !== undefined) {
          await client.set(qualified, encoded, "PX", ttlMs);
        } else {
          await client.set(qualified, encoded);
        }

        if (options.tags !== undefined && options.tags.length > 0) {
          const tagTtl =
            ttlMs !== undefined ? Math.max(ttlMs, this.#tagIndexTtlMs) : this.#tagIndexTtlMs;
          for (const tag of options.tags) {
            const tKey = this.#tagKey(tag);
            await client.sadd(tKey, qualified);
            await client.pexpire(tKey, tagTtl);
          }
        }
      });
      this.#sets += 1;
    } catch (error) {
      this.#errors += 1;
      throw error;
    }
  }

  async delete(key: string): Promise<boolean> {
    const qualified = this.#dataKey(key);
    try {
      const removed = await this.#manager.exec("cache.del", (client) => client.del(qualified));
      if (removed > 0) {
        this.#deletes += 1;
        return true;
      }
      return false;
    } catch (error) {
      this.#errors += 1;
      throw error;
    }
  }

  async deleteByPrefix(prefix: string): Promise<number> {
    const pattern = `${this.#dataKey(prefix)}*`;
    return this.#scanAndDelete(pattern);
  }

  async deleteByTag(tag: string): Promise<number> {
    const tKey = this.#tagKey(tag);
    try {
      const count = await this.#manager.exec("cache.delete_tag", async (client) => {
        const members = await client.smembers(tKey);
        let removed = 0;
        if (members.length > 0) {
          removed = await client.del(...members);
        }
        await client.del(tKey);
        return removed;
      });
      this.#invalidations += count;
      return count;
    } catch (error) {
      this.#errors += 1;
      throw error;
    }
  }

  async clear(): Promise<void> {
    const pattern = `${this.#manager.prefixKey(this.#namespacePrefix)}*`;
    await this.#scanAndDelete(pattern);
  }

  getStats(): CacheStats {
    return Object.freeze({
      deletes: this.#deletes,
      errors: this.#errors,
      evictions: 0,
      expirations: 0,
      hits: this.#hits,
      invalidations: this.#invalidations,
      misses: this.#misses,
      sets: this.#sets,
    });
  }

  ping(signal?: AbortSignal): Promise<CacheHealthStatus> {
    return this.#manager.ping(signal);
  }

  dispose(): Promise<void> {
    return this.#manager.close();
  }

  async #scanAndDelete(pattern: string): Promise<number> {
    try {
      const total = await this.#manager.exec("cache.scan_delete", async (client) => {
        let cursor = "0";
        let deleted = 0;
        do {
          const [nextCursor, keys] = await client.scan(
            cursor,
            "MATCH",
            pattern,
            "COUNT",
            this.#scanBatchSize,
          );
          cursor = nextCursor;
          if (keys.length > 0) {
            deleted += await client.del(...keys);
          }
        } while (cursor !== "0");
        return deleted;
      });
      this.#invalidations += total;
      return total;
    } catch (error) {
      this.#errors += 1;
      throw error;
    }
  }
}
