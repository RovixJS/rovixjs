import { performance } from "node:perf_hooks";

import { redactDatabaseError, redactDatabaseUrl } from "@rovixjs/database";

import { PostgresConfigurationError, PostgresQueryError } from "./errors.js";
import { getPostgresAuthSchemaSql, validateTablePrefix } from "./schema.js";

import type {
  PostgresHealthCheck,
  PostgresHealthStatus,
  PostgresPoolClientLike,
  PostgresPoolLike,
  PostgresQueryResult,
  PostgresStorageOptions,
} from "./contracts.js";

function raceWithTimeoutAndSignal<T>(
  promise: Promise<T>,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<T> {
  if (signal?.aborted === true) {
    return Promise.reject(
      signal.reason instanceof Error ? signal.reason : new Error("PostgreSQL operation aborted."),
    );
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const cleanup = (): void => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    };
    const onAbort = (): void => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      reject(
        signal?.reason instanceof Error
          ? signal.reason
          : new Error("PostgreSQL operation aborted."),
      );
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    const timer = setTimeout(() => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      reject(new Error(`PostgreSQL operation timed out after ${String(timeoutMs)}ms.`));
    }, timeoutMs);
    if (typeof timer.unref === "function") {
      timer.unref();
    }

    promise.then(
      (value) => {
        if (!settled) {
          settled = true;
          cleanup();
          resolve(value);
        }
      },
      (err: unknown) => {
        if (!settled) {
          settled = true;
          cleanup();
          reject(err instanceof Error ? err : new Error(String(err)));
        }
      },
    );
  });
}

/**
 * Managed PostgreSQL pool coordinator supporting `pg.Pool` (optional peer) or any
 * structural {@link PostgresPoolLike}, with parameterized query helpers, explicit
 * transactions, schema initialization, health checks, and secret redaction.
 */
export class PostgresStorageManager {
  readonly name: string;
  readonly tablePrefix: string;
  readonly queryTimeoutMs: number;
  readonly connectTimeoutMs: number;

  readonly #options: PostgresStorageOptions;
  readonly #managePool: boolean;
  #pool: PostgresPoolLike | undefined;
  #closePromise: Promise<void> | undefined;
  #initPromise: Promise<PostgresPoolLike> | undefined;
  #closed = false;
  #poolErrorHandler: ((err: unknown) => void) | undefined;

  constructor(options: PostgresStorageOptions = {}) {
    this.name = options.name ?? "default";
    this.tablePrefix = validateTablePrefix(options.tablePrefix ?? "rovix_");
    this.queryTimeoutMs = Math.max(50, Math.trunc(options.queryTimeoutMs ?? 5_000));
    this.connectTimeoutMs = Math.max(50, Math.trunc(options.connectTimeoutMs ?? 5_000));
    this.#options = options;
    this.#managePool = options.managePool ?? options.pool === undefined;

    if (options.connectionString !== undefined) {
      let parsed: URL;
      try {
        parsed = new URL(options.connectionString);
      } catch {
        throw new PostgresConfigurationError(
          "ROVIX_POSTGRES_INVALID_URL",
          `Invalid PostgreSQL connection string "${redactDatabaseUrl(options.connectionString) ?? ""}".`,
          { connectionName: this.name },
        );
      }
      if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
        throw new PostgresConfigurationError(
          "ROVIX_POSTGRES_INVALID_URL",
          'PostgreSQL connection string must use "postgres:" or "postgresql:" scheme.',
          { connectionName: this.name },
        );
      }
    }

    if (options.pool !== undefined) {
      this.#pool = options.pool;
    }
  }

  get isClosed(): boolean {
    return this.#closed;
  }

  async getPool(): Promise<PostgresPoolLike> {
    if (this.#closed) {
      throw new PostgresQueryError(`PostgreSQL pool "${this.name}" is closed.`, {
        connectionName: this.name,
      });
    }
    if (this.#pool !== undefined) {
      return this.#pool;
    }
    if (this.#initPromise !== undefined) {
      return this.#initPromise;
    }
    this.#initPromise = this.#createPgPool();
    try {
      const pool = await this.#initPromise;
      if (this.isClosed) {
        this.#detachPoolErrorListener(pool);
        if (this.#managePool && pool.end !== undefined) {
          await pool.end().catch(() => {});
        }
        throw new PostgresQueryError(`PostgreSQL pool "${this.name}" is closed.`, {
          connectionName: this.name,
        });
      }
      this.#pool = pool;
      return pool;
    } finally {
      this.#initPromise = undefined;
    }
  }

  async query<TRow extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    values?: readonly unknown[],
  ): Promise<PostgresQueryResult<TRow>> {
    try {
      const pool = await this.getPool();
      return await raceWithTimeoutAndSignal(pool.query<TRow>(text, values), this.queryTimeoutMs);
    } catch (cause) {
      if (cause instanceof PostgresConfigurationError) {
        throw cause;
      }
      throw new PostgresQueryError(
        `PostgreSQL query failed on "${this.name}": ${redactDatabaseError(cause)}`,
        { cause, connectionName: this.name },
      );
    }
  }

  async transaction<T>(fn: (client: PostgresPoolClientLike) => Promise<T>): Promise<T> {
    let pool: PostgresPoolLike;
    let client: PostgresPoolClientLike;
    try {
      pool = await this.getPool();
      client = await raceWithTimeoutAndSignal(pool.connect(), this.connectTimeoutMs);
    } catch (cause) {
      if (cause instanceof PostgresConfigurationError) {
        throw cause;
      }
      throw new PostgresQueryError(
        `Failed to acquire PostgreSQL transaction client on "${this.name}": ${redactDatabaseError(cause)}`,
        { cause, connectionName: this.name },
      );
    }

    let rollbackFailed = false;
    try {
      await raceWithTimeoutAndSignal(client.query("BEGIN"), this.queryTimeoutMs);
      const result = await fn(client);
      await raceWithTimeoutAndSignal(client.query("COMMIT"), this.queryTimeoutMs);
      return result;
    } catch (cause) {
      try {
        await raceWithTimeoutAndSignal(client.query("ROLLBACK"), this.queryTimeoutMs);
      } catch {
        rollbackFailed = true;
      }
      if (cause instanceof PostgresConfigurationError) {
        throw cause;
      }
      throw new PostgresQueryError(
        `PostgreSQL transaction failed on "${this.name}": ${redactDatabaseError(cause)}`,
        { cause, connectionName: this.name },
      );
    } finally {
      client.release(rollbackFailed);
    }
  }

  async ensureSchema(): Promise<void> {
    const ddl = getPostgresAuthSchemaSql(this.tablePrefix);
    await this.query(ddl);
  }

  async ping(signal?: AbortSignal): Promise<PostgresHealthStatus> {
    const start = performance.now();
    if (this.#closed) {
      return Object.freeze({
        details: Object.freeze({ connection: this.name, state: "closed" }),
        latencyMs: 0,
        message: `PostgreSQL pool "${this.name}" is closed.`,
        name: `postgres:${this.name}`,
        status: "unavailable",
        timestamp: Date.now(),
      });
    }

    try {
      const pool = await this.getPool();
      await raceWithTimeoutAndSignal(pool.query("SELECT 1 AS ok"), this.queryTimeoutMs, signal);
      const latencyMs = Math.round((performance.now() - start) * 100) / 100;
      return Object.freeze({
        details: Object.freeze({ connection: this.name }),
        latencyMs,
        message: `PostgreSQL "${this.name}" is healthy.`,
        name: `postgres:${this.name}`,
        status: "healthy",
        timestamp: Date.now(),
      });
    } catch (cause) {
      return Object.freeze({
        error: redactDatabaseError(cause),
        latencyMs: Math.round((performance.now() - start) * 100) / 100,
        message: `PostgreSQL health check failed for "${this.name}".`,
        name: `postgres:${this.name}`,
        status: "unavailable",
        timestamp: Date.now(),
      });
    }
  }

  asHealthCheck(): PostgresHealthCheck {
    return Object.freeze({
      check: (signal?: AbortSignal) => this.ping(signal),
      name: `postgres:${this.name}`,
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
    if (this.#initPromise !== undefined) {
      try {
        await this.#initPromise;
      } catch {
        // Ignore in-flight initialization failure during close
      }
    }
    if (this.#pool !== undefined) {
      this.#detachPoolErrorListener(this.#pool);
    }
    if (!this.#managePool || this.#pool?.end === undefined) {
      return;
    }
    try {
      await raceWithTimeoutAndSignal(this.#pool.end(), this.queryTimeoutMs, signal);
    } catch {
      // Bounded shutdown must not hang indefinitely
    }
  }

  #detachPoolErrorListener(targetPool: PostgresPoolLike): void {
    const pool = targetPool as PostgresPoolLike & {
      off?: (event: string, listener: (err: unknown) => void) => void;
      removeListener?: (event: string, listener: (err: unknown) => void) => void;
    };
    if (this.#poolErrorHandler !== undefined) {
      pool.off?.("error", this.#poolErrorHandler);
      pool.removeListener?.("error", this.#poolErrorHandler);
      this.#poolErrorHandler = undefined;
    }
  }

  async #createPgPool(): Promise<PostgresPoolLike> {
    let PoolCtor: new (config?: Record<string, unknown>) => PostgresPoolLike;
    try {
      const moduleName: string = "pg";
      const mod = (await import(moduleName)) as {
        Pool?: new (config?: Record<string, unknown>) => PostgresPoolLike;
        default?: { Pool?: new (config?: Record<string, unknown>) => PostgresPoolLike };
      };
      const resolved = mod.Pool ?? mod.default?.Pool;
      if (typeof resolved !== "function") {
        throw new Error("pg.Pool constructor not found.");
      }
      PoolCtor = resolved;
    } catch (cause) {
      throw new PostgresConfigurationError(
        "ROVIX_POSTGRES_DRIVER_MISSING",
        'Optional peer dependency "pg" is not installed. Run "pnpm add pg" or provide an explicit PostgresPoolLike instance.',
        { cause, connectionName: this.name },
      );
    }

    const poolConfig: Record<string, unknown> = {
      connectionTimeoutMillis: this.connectTimeoutMs,
      idleTimeoutMillis: Math.max(1000, Math.trunc(this.#options.idleTimeoutMs ?? 30_000)),
      max: Math.max(1, Math.trunc(this.#options.maxConnections ?? 10)),
      query_timeout: this.queryTimeoutMs,
    };

    if (this.#options.connectionString !== undefined) {
      poolConfig["connectionString"] = this.#options.connectionString;
    }
    if (this.#options.host !== undefined) {
      poolConfig["host"] = this.#options.host;
    }
    if (this.#options.port !== undefined) {
      poolConfig["port"] = this.#options.port;
    }
    if (this.#options.user !== undefined) {
      poolConfig["user"] = this.#options.user;
    }
    if (this.#options.password !== undefined) {
      poolConfig["password"] = this.#options.password;
    }
    if (this.#options.ssl !== undefined) {
      poolConfig["ssl"] = this.#options.ssl;
    }

    const poolInstance = new PoolCtor(poolConfig);
    const eventPool = poolInstance as PostgresPoolLike & {
      on?: (event: string, listener: (err: unknown) => void) => void;
    };
    if (typeof eventPool.on === "function") {
      this.#poolErrorHandler = (err: unknown): void => {
        this.#options.logger?.error?.({
          event: "postgres.pool.error",
          resource: this.name,
          state: redactDatabaseError(err),
        });
      };
      eventPool.on("error", this.#poolErrorHandler);
    }
    return poolInstance;
  }
}

export function createPostgresStorageClient(
  options: PostgresStorageOptions = {},
): PostgresStorageManager {
  return new PostgresStorageManager(options);
}
