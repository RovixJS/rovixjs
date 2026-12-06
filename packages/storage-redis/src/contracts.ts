export type StorageHealthStatusType = "healthy" | "degraded" | "unavailable" | "unhealthy";

export interface StorageHealthStatus {
  readonly details?: Readonly<Record<string, unknown>> | undefined;
  readonly error?: string | undefined;
  readonly latencyMs: number;
  readonly message?: string | undefined;
  readonly name: string;
  readonly status: StorageHealthStatusType;
  readonly timestamp: number;
}

export interface StorageHealthCheck {
  readonly name: string;
  check(signal?: AbortSignal): Promise<StorageHealthStatus>;
}

export interface DistributedKeyValueSetOptions {
  readonly nx?: boolean | undefined;
  readonly ttlMs?: number | undefined;
  readonly xx?: boolean | undefined;
}

/**
 * Reusable, database-independent contract for TTL-aware distributed key-value storage
 * with explicit compare-and-set atomicity guarantees.
 */
export interface DistributedKeyValueStore {
  readonly isDistributed: boolean;
  readonly name: string;
  compareAndSet<T = unknown>(
    key: string,
    expectedValue: T | undefined,
    nextValue: T,
    options?: { readonly ttlMs?: number | undefined },
  ): Promise<boolean>;
  delete(key: string): Promise<boolean>;
  deleteIfEquals(key: string, expectedValue: unknown): Promise<boolean>;
  dispose?(): Promise<void>;
  exists(key: string): Promise<boolean>;
  get<T = unknown>(key: string): Promise<T | undefined>;
  pExpire(key: string, ttlMs: number): Promise<boolean>;
  pTtl(key: string): Promise<number>;
  ping(signal?: AbortSignal): Promise<StorageHealthStatus>;
  set(key: string, value: unknown, options?: DistributedKeyValueSetOptions): Promise<boolean>;
}

export interface DistributedLockHandle {
  readonly key: string;
  readonly token: string;
  readonly ttlMs: number;
  extend(ttlMs?: number): Promise<boolean>;
  release(): Promise<boolean>;
}

export interface AcquireLockOptions {
  readonly retryCount?: number | undefined;
  readonly retryDelayMs?: number | undefined;
  readonly signal?: AbortSignal | undefined;
}

export interface DistributedLockManager {
  acquire(
    key: string,
    ttlMs: number,
    options?: AcquireLockOptions,
  ): Promise<DistributedLockHandle | undefined>;
  withLock<T>(
    key: string,
    ttlMs: number,
    fn: (handle: DistributedLockHandle) => Promise<T> | T,
    options?: AcquireLockOptions,
  ): Promise<T>;
}

/**
 * Minimal structural Redis client contract aligned with `ioredis` (and adaptable from `node-redis`).
 */
export interface RedisCommandClient {
  readonly status?: string | undefined;
  connect?(): Promise<void>;
  del(...keys: string[]): Promise<number>;
  disconnect?(reconnect?: boolean): void;
  eval(script: string, numKeys: number, ...args: (string | number)[]): Promise<unknown>;
  exists(...keys: string[]): Promise<number>;
  get(key: string): Promise<string | null>;
  incr(key: string): Promise<number>;
  off?(event: string, listener: (...args: unknown[]) => void): unknown;
  on?(event: string, listener: (...args: unknown[]) => void): unknown;
  pexpire(key: string, ttlMs: number): Promise<number>;
  ping(message?: string): Promise<string>;
  pttl(key: string): Promise<number>;
  quit(): Promise<unknown>;
  sadd(key: string, ...members: string[]): Promise<number>;
  scan(cursor: string | number, ...args: (string | number)[]): Promise<[string, string[]]>;
  set(key: string, value: string, ...args: (string | number)[]): Promise<string | null>;
  smembers(key: string): Promise<string[]>;
  srem(key: string, ...members: string[]): Promise<number>;
}

export interface RedisTelemetryHooks {
  readonly recordConnectionState?:
    ((connectionName: string, stateCode: 0 | 1 | 2) => void) | undefined;
  readonly recordOperation?:
    ((operation: string, durationMs: number, status: "error" | "ok") => void) | undefined;
}
