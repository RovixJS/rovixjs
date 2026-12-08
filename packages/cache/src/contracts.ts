export type CacheFailurePolicy = "fail-closed" | "fail-open" | "throw";

export type CacheHealthStatusType = "healthy" | "degraded" | "unavailable" | "unhealthy";

export interface CacheHealthStatus {
  readonly details?: Readonly<Record<string, unknown>> | undefined;
  readonly error?: string | undefined;
  readonly latencyMs: number;
  readonly message?: string | undefined;
  readonly name: string;
  readonly status: CacheHealthStatusType;
  readonly timestamp: number;
}

export interface CacheStats {
  readonly deletes: number;
  readonly errors: number;
  readonly evictions: number;
  readonly expirations: number;
  readonly hits: number;
  readonly invalidations: number;
  readonly misses: number;
  readonly sets: number;
  readonly size?: number | undefined;
}

export interface CacheStoreSetOptions {
  readonly tags?: readonly string[] | undefined;
  readonly ttlMs?: number | undefined;
}

export interface CacheSetOptions {
  readonly tags?: readonly string[] | undefined;
  readonly ttlMs?: number | undefined;
  readonly ttlSeconds?: number | undefined;
}

export interface CacheGetOrSetOptions extends CacheSetOptions {
  readonly stampedeProtection?: boolean | undefined;
}

export interface CacheSerializer<T = unknown> {
  deserialize(raw: string): T;
  serialize(value: T): string;
}

export interface CacheStore {
  readonly isDistributed: boolean;
  readonly name: string;
  clear?(): Promise<void> | void;
  delete(key: string): Promise<boolean> | boolean;
  deleteByPrefix?(prefix: string): Promise<number> | number;
  deleteByTag?(tag: string): Promise<number> | number;
  dispose?(): Promise<void> | void;
  get(key: string): unknown;
  getStats?(): CacheStats;
  has?(key: string): Promise<boolean> | boolean;
  ping?(signal?: AbortSignal): Promise<CacheHealthStatus>;
  set(key: string, value: unknown, options?: CacheStoreSetOptions): Promise<void> | void;
}

export interface CacheTelemetryHooks {
  readonly onDelete?: ((key: string, deleted: boolean, durationMs: number) => void) | undefined;
  readonly onError?: ((operation: string, key: string, error: unknown) => void) | undefined;
  readonly onHit?: ((key: string, durationMs: number) => void) | undefined;
  readonly onInvalidate?: ((scope: string, count: number) => void) | undefined;
  readonly onMiss?: ((key: string, durationMs: number) => void) | undefined;
  readonly onSet?:
    ((key: string, ttlMs: number | undefined, durationMs: number) => void) | undefined;
}
