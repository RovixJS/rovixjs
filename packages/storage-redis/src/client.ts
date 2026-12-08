import { performance } from "node:perf_hooks";

import {
  RedisCommandError,
  RedisConfigurationError,
  RedisConnectionError,
  RedisSerializationError,
} from "./errors.js";
import { redactRedisError, redactRedisSecrets } from "./redact.js";

import type {
  RedisCommandClient,
  RedisTelemetryHooks,
  StorageHealthCheck,
  StorageHealthStatus,
} from "./contracts.js";
import type { CoreLogger } from "@rovixjs/core";

export interface RedisTlsOptions {
  readonly ca?: string | Buffer | undefined;
  readonly cert?: string | Buffer | undefined;
  readonly key?: string | Buffer | undefined;
  readonly rejectUnauthorized?: boolean | undefined;
  readonly servername?: string | undefined;
}

export interface RedisConnectionOptions {
  readonly client?: RedisCommandClient | undefined;
  readonly commandTimeoutMs?: number | undefined;
  readonly connectTimeoutMs?: number | undefined;
  readonly db?: number | undefined;
  readonly host?: string | undefined;
  readonly keyPrefix?: string | undefined;
  readonly lazyConnect?: boolean | undefined;
  readonly logger?: CoreLogger | undefined;
  readonly manageClient?: boolean | undefined;
  readonly maxReconnectAttempts?: number | undefined;
  readonly maxRetriesPerRequest?: number | null | undefined;
  readonly name?: string | undefined;
  readonly password?: string | undefined;
  readonly pingDegradedLatencyMs?: number | undefined;
  readonly port?: number | undefined;
  readonly retryBaseDelayMs?: number | undefined;
  readonly retryMaxDelayMs?: number | undefined;
  readonly shutdownTimeoutMs?: number | undefined;
  readonly telemetry?: RedisTelemetryHooks | undefined;
  readonly tls?: boolean | RedisTlsOptions | undefined;
  readonly url?: string | undefined;
  readonly username?: string | undefined;
}

const MAX_KEY_LENGTH = 512;
const FORBIDDEN_JSON_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function validateRedisKeySegment(label: string, value: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new RedisConfigurationError(
      "ROVIX_REDIS_INVALID_KEY",
      `${label} must be a non-empty string.`,
    );
  }
  if (value.length > MAX_KEY_LENGTH) {
    throw new RedisConfigurationError(
      "ROVIX_REDIS_INVALID_KEY",
      `${label} exceeds maximum length (${String(MAX_KEY_LENGTH)}).`,
    );
  }
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f || code === 0x20) {
      throw new RedisConfigurationError(
        "ROVIX_REDIS_INVALID_KEY",
        `${label} must not contain whitespace or control characters.`,
      );
    }
  }
  return value;
}

export function sanitizeRedisJsonValue<T>(value: T): T {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item: unknown) => sanitizeRedisJsonValue(item)) as unknown as T;
  }
  const clean = Object.create(null) as Record<string, unknown>;
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_JSON_KEYS.has(k)) {
      continue;
    }
    clean[k] = sanitizeRedisJsonValue(v);
  }
  return clean as T;
}

export function safeRedisJsonStringify(value: unknown): string {
  try {
    const encoded = JSON.stringify(value);
    if (typeof encoded !== "string") {
      throw new RedisSerializationError("Value could not be serialized to JSON.");
    }
    return encoded;
  } catch (cause) {
    if (cause instanceof RedisSerializationError) {
      throw cause;
    }
    throw new RedisSerializationError(
      `Failed to serialize Redis payload: ${redactRedisError(cause)}`,
      { cause },
    );
  }
}

export function safeRedisJsonParse(raw: string): unknown {
  try {
    const parsed: unknown = JSON.parse(raw);
    return sanitizeRedisJsonValue(parsed);
  } catch (cause) {
    throw new RedisSerializationError(
      `Failed to parse Redis JSON payload: ${redactRedisError(cause)}`,
      { cause },
    );
  }
}

export interface NodeRedisClientLike {
  readonly isOpen?: boolean;
  readonly isReady?: boolean;
  connect?(): Promise<unknown>;
  del(keys: string | string[]): Promise<number>;
  disconnect?(): Promise<void> | void;
  eval(
    script: string,
    options: { readonly arguments?: string[]; readonly keys?: string[] },
  ): Promise<unknown>;
  exists(keys: string | string[]): Promise<number>;
  get(key: string): Promise<string | null>;
  incr(key: string): Promise<number>;
  pExpire(key: string, ttlMs: number): Promise<number | boolean>;
  pTTL(key: string): Promise<number>;
  ping(): Promise<string>;
  quit(): Promise<unknown>;
  sAdd(key: string, members: string | string[]): Promise<number>;
  sMembers(key: string): Promise<string[]>;
  sRem(key: string, members: string | string[]): Promise<number>;
  scan(
    cursor: number | string,
    options?: { readonly COUNT?: number; readonly MATCH?: string },
  ): Promise<{ readonly cursor: number | string; readonly keys: string[] }>;
  set(
    key: string,
    value: string,
    options?: { readonly NX?: boolean; readonly PX?: number; readonly XX?: boolean },
  ): Promise<string | null>;
}

/**
 * Adapts a `node-redis` (`redis` v4/v5) client to the structural {@link RedisCommandClient}
 * interface so callers can reuse an existing `node-redis` connection pool if desired.
 */
export function adaptNodeRedisClient(client: NodeRedisClientLike): RedisCommandClient {
  return Object.freeze({
    get status(): string {
      if (client.isReady === true) {
        return "ready";
      }
      if (client.isOpen === true) {
        return "connecting";
      }
      return "end";
    },
    async connect(): Promise<void> {
      if (client.connect !== undefined) {
        await client.connect();
      }
    },
    del(...keys: string[]): Promise<number> {
      return client.del(keys);
    },
    disconnect(): void {
      void client.disconnect?.();
    },
    eval(script: string, numKeys: number, ...args: (string | number)[]): Promise<unknown> {
      const keys = args.slice(0, numKeys).map((k) => String(k));
      const argumentsList = args.slice(numKeys).map((a) => String(a));
      return client.eval(script, { arguments: argumentsList, keys });
    },
    exists(...keys: string[]): Promise<number> {
      return client.exists(keys);
    },
    get(key: string): Promise<string | null> {
      return client.get(key);
    },
    incr(key: string): Promise<number> {
      return client.incr(key);
    },
    async pexpire(key: string, ttlMs: number): Promise<number> {
      const res = await client.pExpire(key, ttlMs);
      return typeof res === "boolean" ? (res ? 1 : 0) : res;
    },
    ping(): Promise<string> {
      return client.ping();
    },
    pttl(key: string): Promise<number> {
      return client.pTTL(key);
    },
    quit(): Promise<unknown> {
      return client.quit();
    },
    sadd(key: string, ...members: string[]): Promise<number> {
      return client.sAdd(key, members);
    },
    async scan(cursor: string | number, ...args: (string | number)[]): Promise<[string, string[]]> {
      let match: string | undefined;
      let count: number | undefined;
      for (let i = 0; i < args.length; i += 2) {
        const flag = String(args[i]).toUpperCase();
        const val = args[i + 1];
        if (flag === "MATCH" && val !== undefined) {
          match = String(val);
        } else if (flag === "COUNT" && val !== undefined) {
          count = Number(val);
        }
      }
      const res = await client.scan(cursor, {
        ...(count !== undefined ? { COUNT: count } : {}),
        ...(match !== undefined ? { MATCH: match } : {}),
      });
      return [String(res.cursor), res.keys];
    },
    set(key: string, value: string, ...args: (string | number)[]): Promise<string | null> {
      let px: number | undefined;
      let nx = false;
      let xx = false;
      for (let i = 0; i < args.length; i += 1) {
        const token = String(args[i]).toUpperCase();
        if (token === "PX") {
          px = Number(args[i + 1]);
          i += 1;
        } else if (token === "EX") {
          px = Number(args[i + 1]) * 1000;
          i += 1;
        } else if (token === "NX") {
          nx = true;
        } else if (token === "XX") {
          xx = true;
        }
      }
      return client.set(key, value, {
        ...(nx ? { NX: true } : {}),
        ...(px !== undefined ? { PX: px } : {}),
        ...(xx ? { XX: true } : {}),
      });
    },
    smembers(key: string): Promise<string[]> {
      return client.sMembers(key);
    },
    srem(key: string, ...members: string[]): Promise<number> {
      return client.sRem(key, members);
    },
  });
}

function raceWithTimeoutAndSignal<T>(
  promise: Promise<T>,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<T> {
  if (signal?.aborted === true) {
    return Promise.reject(
      signal.reason instanceof Error ? signal.reason : new Error("Redis operation aborted."),
    );
  }

  return new Promise<T>((resolve, reject) => {
    let settled = false;

    const timeoutHandle = setTimeout(() => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      reject(new Error(`Redis operation timed out after ${String(timeoutMs)}ms.`));
    }, timeoutMs);
    if (typeof timeoutHandle.unref === "function") {
      timeoutHandle.unref();
    }

    const cleanup = (): void => {
      clearTimeout(timeoutHandle);
      if (signal !== undefined) {
        signal.removeEventListener("abort", onAbort);
      }
    };

    const onAbort = (): void => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      reject(
        signal?.reason instanceof Error ? signal.reason : new Error("Redis operation aborted."),
      );
    };

    if (signal !== undefined) {
      signal.addEventListener("abort", onAbort, { once: true });
    }

    promise.then(
      (value) => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        resolve(value);
      },
      (error: unknown) => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

function validateConnectionUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new RedisConfigurationError(
      "ROVIX_REDIS_INVALID_URL",
      `Invalid Redis connection URL: "${redactRedisSecrets(rawUrl)}".`,
    );
  }
  if (parsed.protocol !== "redis:" && parsed.protocol !== "rediss:") {
    throw new RedisConfigurationError(
      "ROVIX_REDIS_INVALID_URL",
      `Redis connection URL must use "redis:" or "rediss:" scheme.`,
    );
  }
  return parsed;
}

/**
 * Managed Redis connection coordinator wrapping `ioredis` (or a structural
 * {@link RedisCommandClient}) with bounded retries, timeouts, TLS, key-prefix isolation,
 * secret redaction, telemetry hooks, health checks, and graceful shutdown.
 */
export class RedisManager {
  readonly name: string;
  readonly keyPrefix: string;
  readonly commandTimeoutMs: number;
  readonly connectTimeoutMs: number;
  readonly shutdownTimeoutMs: number;
  readonly pingDegradedLatencyMs: number;

  readonly #options: RedisConnectionOptions;
  readonly #logger: CoreLogger | undefined;
  readonly #telemetry: RedisTelemetryHooks | undefined;
  readonly #manageClient: boolean;

  #client: RedisCommandClient | undefined;
  #closePromise: Promise<void> | undefined;
  #connectPromise: Promise<void> | undefined;
  #initPromise: Promise<RedisCommandClient> | undefined;
  #closed = false;
  #attachedListeners:
    | {
        readonly client: RedisCommandClient;
        readonly onEnd: () => void;
        readonly onError: (err: unknown) => void;
        readonly onReady: () => void;
        readonly onReconnecting: () => void;
      }
    | undefined;

  constructor(options: RedisConnectionOptions = {}) {
    this.name = options.name ?? "default";
    const rawPrefix = options.keyPrefix ?? "rovix:";
    if (rawPrefix.length > 0) {
      validateRedisKeySegment("keyPrefix", rawPrefix);
    }
    this.keyPrefix = rawPrefix;
    this.commandTimeoutMs = Math.max(50, Math.trunc(options.commandTimeoutMs ?? 3_000));
    this.connectTimeoutMs = Math.max(50, Math.trunc(options.connectTimeoutMs ?? 5_000));
    this.shutdownTimeoutMs = Math.max(50, Math.trunc(options.shutdownTimeoutMs ?? 5_000));
    this.pingDegradedLatencyMs = Math.max(10, Math.trunc(options.pingDegradedLatencyMs ?? 250));

    this.#options = options;
    this.#logger = options.logger;
    this.#telemetry = options.telemetry;
    this.#manageClient = options.manageClient ?? options.client === undefined;

    if (options.url !== undefined) {
      validateConnectionUrl(options.url);
    }

    if (options.client !== undefined) {
      this.#client = options.client;
      this.#attachListeners(options.client);
    }
  }

  get isClosed(): boolean {
    return this.#closed;
  }

  prefixKey(key: string): string {
    validateRedisKeySegment("key", key);
    return `${this.keyPrefix}${key}`;
  }

  async getClient(): Promise<RedisCommandClient> {
    if (this.#closed) {
      throw new RedisConnectionError(`Redis connection "${this.name}" is closed.`, {
        connectionName: this.name,
      });
    }
    if (this.#client !== undefined) {
      return this.#client;
    }
    if (this.#initPromise !== undefined) {
      return this.#initPromise;
    }

    this.#initPromise = this.#createDriverClient();
    try {
      const client = await this.#initPromise;
      if (this.isClosed) {
        if (this.#manageClient) {
          try {
            await client.quit();
          } catch {
            try {
              client.disconnect?.(false);
            } catch {
              // Ignore emergency disconnect failure during close-during-init
            }
          }
        }
        throw new RedisConnectionError(`Redis connection "${this.name}" is closed.`, {
          connectionName: this.name,
        });
      }
      this.#client = client;
      return client;
    } finally {
      this.#initPromise = undefined;
    }
  }

  async connect(): Promise<void> {
    if (this.#connectPromise !== undefined) {
      return this.#connectPromise;
    }
    const runConnect = async (): Promise<void> => {
      const client = await this.getClient();
      const status = client.status;
      if (status === "ready") {
        return;
      }
      if (status === "connect" || status === "connecting") {
        if (typeof client.on === "function") {
          await this.#waitForReady(client);
        }
        return;
      }
      if (typeof client.connect === "function") {
        try {
          await raceWithTimeoutAndSignal(client.connect(), this.connectTimeoutMs);
          this.#telemetry?.recordConnectionState?.(this.name, 2);
          this.#logger?.info?.({
            event: "redis.connected",
            resource: this.name,
            state: "ready",
          });
        } catch (cause) {
          this.#telemetry?.recordConnectionState?.(this.name, 0);
          throw new RedisConnectionError(
            `Failed to connect Redis "${this.name}": ${redactRedisError(cause)}`,
            { cause, connectionName: this.name },
          );
        }
      }
    };
    this.#connectPromise = runConnect();
    try {
      await this.#connectPromise;
    } finally {
      this.#connectPromise = undefined;
    }
  }

  #waitForReady(client: RedisCommandClient): Promise<void> {
    if (client.status === "ready") {
      return Promise.resolve();
    }
    const waitPromise = new Promise<void>((resolve, reject) => {
      const cleanup = (): void => {
        client.off?.("ready", onReady);
        client.off?.("error", onError);
        client.off?.("end", onEnd);
      };
      const onReady = (): void => {
        cleanup();
        resolve();
      };
      const onError = (err: unknown): void => {
        cleanup();
        reject(err instanceof Error ? err : new Error(redactRedisError(err)));
      };
      const onEnd = (): void => {
        cleanup();
        reject(new Error(`Redis connection "${this.name}" ended before becoming ready.`));
      };
      client.on?.("ready", onReady);
      client.on?.("error", onError);
      client.on?.("end", onEnd);
    });
    return raceWithTimeoutAndSignal(waitPromise, this.connectTimeoutMs).catch((cause: unknown) => {
      this.#telemetry?.recordConnectionState?.(this.name, 0);
      throw new RedisConnectionError(
        `Failed to connect Redis "${this.name}": ${redactRedisError(cause)}`,
        { cause, connectionName: this.name },
      );
    });
  }

  async exec<T>(operation: string, fn: (client: RedisCommandClient) => Promise<T>): Promise<T> {
    const start = performance.now();
    try {
      const client = await this.getClient();
      const result = await raceWithTimeoutAndSignal(fn(client), this.commandTimeoutMs);
      this.#telemetry?.recordOperation?.(operation, performance.now() - start, "ok");
      return result;
    } catch (cause) {
      this.#telemetry?.recordOperation?.(operation, performance.now() - start, "error");
      if (cause instanceof RedisConnectionError || cause instanceof RedisConfigurationError) {
        throw cause;
      }
      throw new RedisCommandError(
        `Redis command "${operation}" failed on "${this.name}": ${redactRedisError(cause)}`,
        { cause, connectionName: this.name },
      );
    }
  }

  async ping(signal?: AbortSignal): Promise<StorageHealthStatus> {
    const start = performance.now();
    if (this.#closed) {
      return Object.freeze({
        details: Object.freeze({ connection: this.name, state: "closed" }),
        latencyMs: 0,
        message: `Redis connection "${this.name}" is closed.`,
        name: `redis:${this.name}`,
        status: "unavailable",
        timestamp: Date.now(),
      });
    }

    let client: RedisCommandClient;
    try {
      client = await this.getClient();
    } catch (cause) {
      this.#telemetry?.recordConnectionState?.(this.name, 0);
      return Object.freeze({
        error: redactRedisError(cause),
        latencyMs: Math.round((performance.now() - start) * 100) / 100,
        message: `Redis client initialization failed for "${this.name}".`,
        name: `redis:${this.name}`,
        status: "unavailable",
        timestamp: Date.now(),
      });
    }

    const status = client.status;
    if (status === "end" || status === "close") {
      this.#telemetry?.recordConnectionState?.(this.name, 0);
      return Object.freeze({
        details: Object.freeze({ connection: this.name, state: status }),
        latencyMs: Math.round((performance.now() - start) * 100) / 100,
        message: `Redis connection "${this.name}" is ${status}.`,
        name: `redis:${this.name}`,
        status: "unavailable",
        timestamp: Date.now(),
      });
    }

    try {
      const pong = await raceWithTimeoutAndSignal(client.ping(), this.commandTimeoutMs, signal);
      const latencyMs = Math.round((performance.now() - start) * 100) / 100;

      if (typeof pong !== "string" || pong.toUpperCase() !== "PONG") {
        this.#telemetry?.recordConnectionState?.(this.name, 1);
        return Object.freeze({
          details: Object.freeze({ connection: this.name }),
          latencyMs,
          message: `Unexpected Redis PING response on "${this.name}".`,
          name: `redis:${this.name}`,
          status: "degraded",
          timestamp: Date.now(),
        });
      }

      const isDegraded =
        status === "reconnecting" ||
        status === "connecting" ||
        latencyMs > this.pingDegradedLatencyMs;

      const healthState = isDegraded ? "degraded" : "healthy";
      this.#telemetry?.recordConnectionState?.(this.name, isDegraded ? 1 : 2);

      return Object.freeze({
        details: Object.freeze({
          connection: this.name,
          ...(status !== undefined ? { clientStatus: status } : {}),
        }),
        latencyMs,
        message: isDegraded
          ? `Redis "${this.name}" responded with elevated latency or reconnecting state.`
          : `Redis "${this.name}" is healthy.`,
        name: `redis:${this.name}`,
        status: healthState,
        timestamp: Date.now(),
      });
    } catch (cause) {
      this.#telemetry?.recordConnectionState?.(this.name, 0);
      return Object.freeze({
        error: redactRedisError(cause),
        latencyMs: Math.round((performance.now() - start) * 100) / 100,
        message: `Redis health check failed for "${this.name}".`,
        name: `redis:${this.name}`,
        status: "unavailable",
        timestamp: Date.now(),
      });
    }
  }

  asHealthCheck(): StorageHealthCheck {
    return Object.freeze({
      check: (signal?: AbortSignal) => this.ping(signal),
      name: `redis:${this.name}`,
    });
  }

  close(signal?: AbortSignal): Promise<void> {
    if (this.#closePromise !== undefined) {
      return this.#closePromise;
    }
    if (this.#closed) {
      return Promise.resolve();
    }
    this.#closed = true;
    this.#closePromise = this.#runClose(signal);
    return this.#closePromise;
  }

  async #runClose(signal?: AbortSignal): Promise<void> {
    this.#telemetry?.recordConnectionState?.(this.name, 0);

    if (this.#initPromise !== undefined) {
      try {
        await this.#initPromise;
      } catch {
        // Ignore in-flight initialization failures during close
      }
    }

    const client = this.#client;
    this.#detachListeners();
    if (client === undefined || !this.#manageClient) {
      return;
    }

    try {
      await raceWithTimeoutAndSignal(client.quit(), this.shutdownTimeoutMs, signal);
    } catch {
      try {
        client.disconnect?.(false);
      } catch {
        // Ignore emergency disconnect failure
      }
    }

    this.#logger?.info?.({
      event: "redis.closed",
      resource: this.name,
      state: "stopped",
    });
  }

  async #createDriverClient(): Promise<RedisCommandClient> {
    let IoRedisCtor: new (...args: unknown[]) => RedisCommandClient;
    try {
      const moduleName: string = "ioredis";
      const mod = (await import(moduleName)) as {
        default?: new (...args: unknown[]) => RedisCommandClient;
        Redis?: new (...args: unknown[]) => RedisCommandClient;
      };
      const resolved = mod.default ?? mod.Redis;
      if (typeof resolved !== "function") {
        throw new Error("ioredis constructor not found.");
      }
      IoRedisCtor = resolved;
    } catch (cause) {
      throw new RedisConfigurationError(
        "ROVIX_REDIS_DRIVER_MISSING",
        'Optional peer dependency "ioredis" is not installed. Run "pnpm add ioredis" or provide an explicit RedisCommandClient instance.',
        { cause, connectionName: this.name },
      );
    }

    const maxAttempts = Math.max(0, Math.trunc(this.#options.maxReconnectAttempts ?? 10));
    const baseDelay = Math.max(10, Math.trunc(this.#options.retryBaseDelayMs ?? 100));
    const maxDelay = Math.max(baseDelay, Math.trunc(this.#options.retryMaxDelayMs ?? 3_000));

    const driverConfig: Record<string, unknown> = {
      commandTimeout: this.commandTimeoutMs,
      connectTimeout: this.connectTimeoutMs,
      enableReadyCheck: true,
      lazyConnect: this.#options.lazyConnect ?? true,
      maxRetriesPerRequest:
        this.#options.maxRetriesPerRequest !== undefined ? this.#options.maxRetriesPerRequest : 2,
      retryStrategy: (times: number): number | null => {
        if (this.#closed || times > maxAttempts) {
          return null;
        }
        return Math.min(baseDelay * Math.pow(2, times - 1), maxDelay);
      },
    };

    if (this.#options.host !== undefined) {
      driverConfig["host"] = this.#options.host;
    }
    if (this.#options.port !== undefined) {
      driverConfig["port"] = this.#options.port;
    }
    if (this.#options.username !== undefined) {
      driverConfig["username"] = this.#options.username;
    }
    if (this.#options.password !== undefined) {
      driverConfig["password"] = this.#options.password;
    }
    if (this.#options.db !== undefined) {
      driverConfig["db"] = this.#options.db;
    }
    if (this.#options.tls !== undefined) {
      driverConfig["tls"] = this.#options.tls === true ? {} : this.#options.tls;
    }

    const instance =
      this.#options.url !== undefined
        ? new IoRedisCtor(this.#options.url, driverConfig)
        : new IoRedisCtor(driverConfig);

    this.#attachListeners(instance);
    return instance;
  }

  #attachListeners(client: RedisCommandClient): void {
    if (typeof client.on !== "function") {
      return;
    }
    this.#detachListeners();
    const onReady = (): void => {
      this.#telemetry?.recordConnectionState?.(this.name, 2);
      this.#logger?.info?.({
        event: "redis.ready",
        resource: this.name,
        state: "ready",
      });
    };
    const onReconnecting = (): void => {
      this.#telemetry?.recordConnectionState?.(this.name, 1);
      this.#logger?.warn?.({
        event: "redis.reconnecting",
        resource: this.name,
        state: "reconnecting",
      });
    };
    const onError = (err: unknown): void => {
      this.#telemetry?.recordConnectionState?.(this.name, 0);
      this.#logger?.error?.({
        event: "redis.error",
        resource: this.name,
        state: redactRedisError(err),
      });
    };
    const onEnd = (): void => {
      this.#telemetry?.recordConnectionState?.(this.name, 0);
      this.#logger?.info?.({
        event: "redis.end",
        resource: this.name,
        state: "end",
      });
    };
    client.on("ready", onReady);
    client.on("reconnecting", onReconnecting);
    client.on("error", onError);
    client.on("end", onEnd);
    this.#attachedListeners = {
      client,
      onEnd,
      onError,
      onReady,
      onReconnecting,
    };
  }

  #detachListeners(): void {
    const attached = this.#attachedListeners;
    if (attached === undefined) {
      return;
    }
    this.#attachedListeners = undefined;
    attached.client.off?.("ready", attached.onReady);
    attached.client.off?.("reconnecting", attached.onReconnecting);
    attached.client.off?.("error", attached.onError);
    attached.client.off?.("end", attached.onEnd);
  }
}

export function createRedisClient(options: RedisConnectionOptions = {}): RedisManager {
  return new RedisManager(options);
}
