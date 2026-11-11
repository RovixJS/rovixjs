import {
  createDatabaseConnection,
  DatabaseConnectionError,
  normalizeConnectionName,
  redactDatabaseError,
  type DatabaseAdapter,
  type DatabaseConnection,
  type DatabaseHealthStatus,
} from "@rovixjs-internal/database";

import type {
  DrizzleAdapterOptions,
  DrizzleConnectionOptions,
  DrizzleDatabaseLike,
  DrizzleInstanceDescriptor,
} from "./contracts.js";

function raceWithSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (signal === undefined) {
    return promise;
  }
  if (signal.aborted) {
    const error =
      signal.reason instanceof Error
        ? signal.reason
        : new Error(typeof signal.reason === "string" ? signal.reason : "Operation aborted.");
    return Promise.reject(error);
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      const error =
        signal.reason instanceof Error
          ? signal.reason
          : new Error(typeof signal.reason === "string" ? signal.reason : "Operation aborted.");
      reject(error);
    };
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

interface ResolvedDrizzle<TDatabase extends DrizzleDatabaseLike> {
  readonly client?: unknown;
  readonly close?: ((signal?: AbortSignal) => Promise<void> | void) | undefined;
  readonly db: TDatabase;
}

function isDescriptor<TDatabase extends DrizzleDatabaseLike>(
  value: unknown,
): value is DrizzleInstanceDescriptor<TDatabase> {
  return typeof value === "object" && value !== null && "db" in value;
}

async function resolveDrizzleInstance<TDatabase extends DrizzleDatabaseLike>(
  options: DrizzleAdapterOptions<TDatabase>,
  connectionOptions: DrizzleConnectionOptions,
): Promise<ResolvedDrizzle<TDatabase>> {
  const source = options.db;

  if (typeof source === "function") {
    const factoryResult = await Promise.resolve(source(connectionOptions));
    if (isDescriptor<TDatabase>(factoryResult)) {
      return {
        client: factoryResult.client ?? options.client,
        close: factoryResult.close ?? options.close,
        db: factoryResult.db,
      };
    }
    return {
      client: options.client,
      close: options.close,
      db: factoryResult,
    };
  }

  if (isDescriptor<TDatabase>(source)) {
    return {
      client: source.client ?? options.client,
      close: source.close ?? options.close,
      db: source.db,
    };
  }

  return {
    client: options.client,
    close: options.close,
    db: source,
  };
}

function createCloseHandler(
  resolved: ResolvedDrizzle<DrizzleDatabaseLike>,
): (signal?: AbortSignal) => Promise<void> {
  if (resolved.close !== undefined) {
    return async (signal?: AbortSignal) => {
      await raceWithSignal(Promise.resolve(resolved.close?.(signal)), signal);
    };
  }

  const candidate = resolved.client ?? (resolved.db as { readonly $client?: unknown }).$client;

  if (typeof candidate === "object" && candidate !== null) {
    const target = candidate as {
      close?: (signal?: AbortSignal) => Promise<void> | void;
      destroy?: (signal?: AbortSignal) => Promise<void> | void;
      end?: (signal?: AbortSignal) => Promise<void> | void;
    };

    if (typeof target.end === "function") {
      return async (signal?: AbortSignal) => {
        await raceWithSignal(Promise.resolve(target.end?.(signal)), signal);
      };
    }

    if (typeof target.close === "function") {
      return async (signal?: AbortSignal) => {
        await raceWithSignal(Promise.resolve(target.close?.(signal)), signal);
      };
    }

    if (typeof target.destroy === "function") {
      return async (signal?: AbortSignal) => {
        await raceWithSignal(Promise.resolve(target.destroy?.(signal)), signal);
      };
    }
  }

  return () => Promise.resolve();
}

export function createDrizzleAdapter<TDatabase extends DrizzleDatabaseLike = DrizzleDatabaseLike>(
  adapterOptions: DrizzleAdapterOptions<TDatabase>,
): DatabaseAdapter<TDatabase, DrizzleConnectionOptions> {
  const adapterName = adapterOptions.name ?? "drizzle";
  const kind = adapterOptions.kind ?? "sql";

  return Object.freeze({
    kind,
    name: adapterName,

    async connect(
      options: DrizzleConnectionOptions,
      signal?: AbortSignal,
    ): Promise<DatabaseConnection<TDatabase>> {
      const connectionName = normalizeConnectionName(options.name ?? "default");

      if (signal?.aborted === true) {
        throw new DatabaseConnectionError("Drizzle connection aborted by signal.", {
          connectionName,
        });
      }

      let resolved: ResolvedDrizzle<TDatabase>;

      try {
        resolved = await resolveDrizzleInstance(adapterOptions, options);
      } catch (cause) {
        throw new DatabaseConnectionError(
          `Failed to initialize Drizzle database "${connectionName}": ${redactDatabaseError(cause)}`,
          { cause, connectionName },
        );
      }

      const closeHandler = createCloseHandler(resolved);

      return createDatabaseConnection<TDatabase>({
        client: resolved.db,
        close: closeHandler,
        kind,
        name: connectionName,
        ping: async (pingSignal?: AbortSignal): Promise<DatabaseHealthStatus> => {
          if (pingSignal?.aborted === true) {
            return Object.freeze({
              error: "AbortError",
              latencyMs: 0,
              message: `Health check aborted for Drizzle connection "${connectionName}".`,
              name: connectionName,
              status: "unhealthy",
              timestamp: Date.now(),
            });
          }

          const start = performance.now();

          const executePing = async (): Promise<DatabaseHealthStatus | undefined> => {
            if (adapterOptions.ping !== undefined) {
              const customResult = (await adapterOptions.ping(resolved.db, pingSignal)) as
                DatabaseHealthStatus | undefined;
              if (
                customResult !== undefined &&
                typeof customResult === "object" &&
                "status" in customResult
              ) {
                return customResult;
              }
              return undefined;
            }

            const db = resolved.db as {
              readonly $client?: unknown;
              execute?(query: unknown): Promise<unknown>;
            };

            if (typeof db.execute === "function") {
              await db.execute("SELECT 1");
              return undefined;
            }

            const rawClient = resolved.client ?? db.$client;
            if (typeof rawClient === "object" && rawClient !== null) {
              const client = rawClient as {
                execute?(query: unknown): Promise<unknown>;
                query?(query: unknown): Promise<unknown>;
              };

              if (typeof client.query === "function") {
                await client.query("SELECT 1");
                return undefined;
              }

              if (typeof client.execute === "function") {
                await client.execute("SELECT 1");
                return undefined;
              }
            }

            return undefined;
          };

          const customResult = await raceWithSignal(executePing(), pingSignal);
          if (customResult !== undefined) {
            return customResult;
          }

          const latencyMs = Math.max(0, Math.round((performance.now() - start) * 100) / 100);

          return Object.freeze({
            latencyMs,
            message: `Drizzle client "${connectionName}" healthy.`,
            name: connectionName,
            status: "healthy",
            timestamp: Date.now(),
          });
        },
      });
    },
  });
}
