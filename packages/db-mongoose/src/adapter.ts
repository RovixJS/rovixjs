import {
  createDatabaseConnection,
  DatabaseConnectionError,
  DatabaseInitializationError,
  normalizeConnectionName,
  redactDatabaseError,
  type DatabaseAdapter,
  type DatabaseConnection,
  type DatabaseHealthStatus,
} from "@rovixjs-internal/database";

import { registerMongooseModels } from "./models.js";

import type {
  MongooseAdapterOptions,
  MongooseConnectionLike,
  MongooseConnectionOptions,
  MongooseInstanceDescriptor,
} from "./contracts.js";

function raceWithSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (signal?.aborted === true) {
    const error =
      signal.reason instanceof Error
        ? signal.reason
        : new Error(typeof signal.reason === "string" ? signal.reason : "Operation aborted.");
    return Promise.reject(error);
  }

  if (signal === undefined) {
    return promise;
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

interface ResolvedMongoose<TConnection extends MongooseConnectionLike> {
  readonly close?: ((signal?: AbortSignal) => Promise<void> | void) | undefined;
  readonly connection: TConnection;
  readonly manageConnection: boolean;
}

function isDescriptor<TConnection extends MongooseConnectionLike>(
  value: unknown,
): value is MongooseInstanceDescriptor<TConnection> {
  return typeof value === "object" && value !== null && "connection" in value;
}

async function createMongooseConnectionFromUri<TConnection extends MongooseConnectionLike>(
  uri: string,
  options: MongooseConnectionOptions,
  signal?: AbortSignal,
): Promise<TConnection> {
  const moduleSpecifier: string = "mongoose";
  let mongooseModule: unknown;
  try {
    mongooseModule = await import(moduleSpecifier);
  } catch (cause) {
    throw new DatabaseInitializationError(
      `Failed to import "mongoose". Ensure mongoose is installed in your application.`,
      { cause },
    );
  }

  const mongoose = mongooseModule as {
    createConnection?(uri: string, options?: unknown): TConnection;
    default?: {
      createConnection?(uri: string, options?: unknown): TConnection;
    };
  };

  const createConnectionFn = (u: string, o?: unknown): TConnection | undefined => {
    if (typeof mongoose.createConnection === "function") {
      return mongoose.createConnection(u, o);
    }
    if (typeof mongoose.default?.createConnection === "function") {
      return mongoose.default.createConnection(u, o);
    }
    return undefined;
  };

  const connection = createConnectionFn(uri, options);
  if (connection === undefined) {
    throw new DatabaseInitializationError(
      `Imported "mongoose" does not expose a createConnection function.`,
    );
  }

  if (typeof connection.asPromise === "function") {
    await raceWithSignal(connection.asPromise(), signal);
  }

  return connection;
}

async function resolveMongooseConnection<TConnection extends MongooseConnectionLike>(
  options: MongooseAdapterOptions<TConnection>,
  connectionOptions: MongooseConnectionOptions,
  signal?: AbortSignal,
): Promise<ResolvedMongoose<TConnection>> {
  const source =
    options.connection ?? options.uri ?? connectionOptions.uri ?? connectionOptions.url;

  if (source === undefined) {
    throw new DatabaseInitializationError(
      `No Mongoose connection source was provided for "${options.name ?? "default"}". Provide a connection URI, an existing Connection instance, descriptor, or factory.`,
    );
  }

  if (typeof source === "function") {
    const factoryResult = await raceWithSignal(Promise.resolve(source(connectionOptions)), signal);
    if (isDescriptor<TConnection>(factoryResult)) {
      return {
        close: factoryResult.close,
        connection: factoryResult.connection,
        manageConnection: factoryResult.manageConnection ?? options.manageConnection ?? true,
      };
    }
    return {
      connection: factoryResult,
      manageConnection: options.manageConnection ?? true,
    };
  }

  if (typeof source === "string") {
    const connection = await createMongooseConnectionFromUri<TConnection>(
      source,
      connectionOptions,
      signal,
    );
    return {
      connection,
      manageConnection: options.manageConnection ?? true,
    };
  }

  if (isDescriptor<TConnection>(source)) {
    return {
      close: source.close,
      connection: source.connection,
      manageConnection: source.manageConnection ?? options.manageConnection ?? false,
    };
  }

  const connection = source;

  if (connection.readyState === 2 && typeof connection.asPromise === "function") {
    await raceWithSignal(connection.asPromise(), signal);
  }

  return {
    connection,
    manageConnection: options.manageConnection ?? false,
  };
}

function createCloseHandler<TConnection extends MongooseConnectionLike>(
  resolved: ResolvedMongoose<TConnection>,
): (signal?: AbortSignal) => Promise<void> {
  if (resolved.close !== undefined) {
    return async (signal?: AbortSignal) => {
      await raceWithSignal(Promise.resolve(resolved.close?.(signal)), signal);
    };
  }

  if (!resolved.manageConnection) {
    return () => Promise.resolve();
  }

  const conn = resolved.connection;

  return async (signal?: AbortSignal) => {
    try {
      await raceWithSignal(Promise.resolve(conn.close()), signal);
    } catch (error) {
      if (signal?.aborted && typeof conn.destroy === "function") {
        try {
          await Promise.resolve(conn.destroy());
        } catch {
          // Ignore secondary cleanup error during emergency abort
        }
      }
      throw error;
    }
  };
}

export function createMongooseAdapter<
  TConnection extends MongooseConnectionLike = MongooseConnectionLike,
>(
  adapterOptions: MongooseAdapterOptions<TConnection>,
): DatabaseAdapter<TConnection, MongooseConnectionOptions> {
  const adapterName = adapterOptions.name ?? "mongoose";
  const kind = adapterOptions.kind ?? "mongodb";

  return Object.freeze({
    kind,
    name: adapterName,

    async connect(
      options: MongooseConnectionOptions = {},
      signal?: AbortSignal,
    ): Promise<DatabaseConnection<TConnection>> {
      if (signal?.aborted === true) {
        throw new DatabaseConnectionError(
          `Mongoose connection aborted by signal before establishing connection.`,
        );
      }

      const connectionName = normalizeConnectionName(options.name ?? adapterName);

      let resolved: ResolvedMongoose<TConnection>;
      try {
        resolved = await resolveMongooseConnection(adapterOptions, options, signal);
      } catch (cause) {
        throw new DatabaseConnectionError(
          `Failed to initialize Mongoose connection "${connectionName}": ${redactDatabaseError(cause)}`,
          { cause, connectionName },
        );
      }

      if (adapterOptions.models && adapterOptions.models.length > 0) {
        try {
          registerMongooseModels(resolved.connection, adapterOptions.models);
        } catch (cause) {
          if (resolved.manageConnection) {
            try {
              await resolved.connection.close();
            } catch {
              // Ignore cleanup error on failed model registration rollback
            }
          }
          throw new DatabaseInitializationError(
            `Failed to register Mongoose models for connection "${connectionName}": ${redactDatabaseError(cause)}`,
            { cause, connectionName },
          );
        }
      }

      const closeHandler = createCloseHandler(resolved);

      return createDatabaseConnection<TConnection>({
        client: resolved.connection,
        close: closeHandler,
        kind,
        name: connectionName,
        ping: async (pingSignal?: AbortSignal): Promise<DatabaseHealthStatus> => {
          if (pingSignal?.aborted === true) {
            return Object.freeze({
              error: "AbortError",
              latencyMs: 0,
              message: `Health check aborted for Mongoose connection "${connectionName}".`,
              name: connectionName,
              status: "unhealthy",
              timestamp: Date.now(),
            });
          }

          const start = performance.now();

          const executePing = async (): Promise<DatabaseHealthStatus | undefined> => {
            if (adapterOptions.ping !== undefined) {
              const customResult = await adapterOptions.ping(resolved.connection, pingSignal);
              if (
                customResult !== undefined &&
                typeof customResult === "object" &&
                "status" in customResult
              ) {
                return customResult;
              }
              return undefined;
            }

            if (resolved.connection.readyState !== 1) {
              return Object.freeze({
                error: "NotConnected",
                latencyMs: 0,
                message: `Mongoose connection "${connectionName}" is not ready (readyState: ${String(resolved.connection.readyState)}).`,
                name: connectionName,
                status: "unhealthy",
                timestamp: Date.now(),
              });
            }

            const db = resolved.connection.db;
            if (typeof db?.command === "function") {
              await db.command({ ping: 1 });
              return undefined;
            }

            const admin = db?.admin?.();
            if (typeof admin?.ping === "function") {
              await admin.ping();
              return undefined;
            }

            return undefined;
          };

          try {
            const customResult = await raceWithSignal(executePing(), pingSignal);
            if (customResult !== undefined) {
              return customResult;
            }

            const latencyMs = Math.max(0, Math.round((performance.now() - start) * 100) / 100);

            return Object.freeze({
              latencyMs,
              message: `Mongoose connection "${connectionName}" is healthy.`,
              name: connectionName,
              status: "healthy",
              timestamp: Date.now(),
            });
          } catch (cause) {
            const latencyMs = Math.max(0, Math.round((performance.now() - start) * 100) / 100);
            return Object.freeze({
              error: (cause as { name?: string }).name ?? "Error",
              latencyMs,
              message: `Health check failed for Mongoose connection "${connectionName}": ${redactDatabaseError(cause)}`,
              name: connectionName,
              status: "unhealthy",
              timestamp: Date.now(),
            });
          }
        },
      });
    },
  });
}
