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
  PrismaAdapterOptions,
  PrismaClientConstructor,
  PrismaClientFactory,
  PrismaClientLike,
  PrismaClientSource,
  PrismaConnectionOptions,
} from "./contracts.js";

function isConstructor(fn: unknown): boolean {
  if (typeof fn !== "function") {
    return false;
  }
  const prototype = fn.prototype as { $connect?: unknown } | undefined;
  return Boolean(prototype && typeof prototype.$connect === "function");
}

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

async function resolvePrismaClient<TClient extends PrismaClientLike>(
  source: PrismaClientSource<TClient>,
  connectionOptions?: PrismaConnectionOptions,
): Promise<TClient> {
  if (typeof source !== "function") {
    return source;
  }

  const clientOptions: Record<string, unknown> = {
    ...(connectionOptions?.datasourceUrl === undefined
      ? {}
      : { datasourceUrl: connectionOptions.datasourceUrl }),
    ...(connectionOptions?.url === undefined ? {} : { datasourceUrl: connectionOptions.url }),
    ...(connectionOptions?.log === undefined ? {} : { log: connectionOptions.log }),
    ...(connectionOptions?.options ?? {}),
  };

  if (isConstructor(source)) {
    const Constructor = source as PrismaClientConstructor<TClient>;
    return new Constructor(clientOptions);
  }

  try {
    const factory = source as PrismaClientFactory<TClient>;
    const result = factory(clientOptions);
    return await Promise.resolve(result);
  } catch {
    const Constructor = source as PrismaClientConstructor<TClient>;
    return new Constructor(clientOptions);
  }
}

export function createPrismaAdapter<TClient extends PrismaClientLike = PrismaClientLike>(
  adapterOptions: PrismaAdapterOptions<TClient>,
): DatabaseAdapter<TClient, PrismaConnectionOptions> {
  const adapterName = adapterOptions.name ?? "prisma";
  const kind = adapterOptions.kind ?? "sql";

  return Object.freeze({
    kind,
    name: adapterName,

    async connect(
      options: PrismaConnectionOptions,
      signal?: AbortSignal,
    ): Promise<DatabaseConnection<TClient>> {
      const connectionName = normalizeConnectionName(options.name ?? "default");

      if (signal?.aborted === true) {
        throw new DatabaseConnectionError("Prisma connection aborted by signal.", {
          connectionName,
        });
      }

      let client: TClient;

      try {
        client = await resolvePrismaClient(adapterOptions.client, options);
      } catch (cause) {
        throw new DatabaseConnectionError(
          `Failed to construct Prisma client "${connectionName}": ${redactDatabaseError(cause)}`,
          { cause, connectionName },
        );
      }

      try {
        await raceWithSignal(client.$connect(), signal);
      } catch (cause) {
        throw new DatabaseConnectionError(
          `Failed to connect Prisma client "${connectionName}": ${redactDatabaseError(cause)}`,
          { cause, connectionName },
        );
      }

      return createDatabaseConnection<TClient>({
        client,
        close: async (closeSignal?: AbortSignal) => {
          await raceWithSignal(client.$disconnect(), closeSignal);
        },
        kind,
        name: connectionName,
        ping: async (pingSignal?: AbortSignal): Promise<DatabaseHealthStatus> => {
          if (pingSignal?.aborted === true) {
            return Object.freeze({
              error: "AbortError",
              latencyMs: 0,
              message: `Health check aborted for Prisma connection "${connectionName}".`,
              name: connectionName,
              status: "unhealthy",
              timestamp: Date.now(),
            });
          }

          const start = performance.now();

          const executePing = async (): Promise<DatabaseHealthStatus | undefined> => {
            if (adapterOptions.ping !== undefined) {
              const customResult = (await adapterOptions.ping(client, pingSignal)) as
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

            if (kind === "mongodb" && typeof client.$runCommandRaw === "function") {
              await client.$runCommandRaw({ ping: 1 });
              return undefined;
            }

            if (typeof client.$queryRawUnsafe === "function") {
              await client.$queryRawUnsafe("SELECT 1");
              return undefined;
            }

            if (typeof client.$runCommandRaw === "function") {
              await client.$runCommandRaw({ ping: 1 });
              return undefined;
            }

            await client.$connect();
            return undefined;
          };

          const customResult = await raceWithSignal(executePing(), pingSignal);
          if (customResult !== undefined) {
            return customResult;
          }

          const latencyMs = Math.max(0, Math.round((performance.now() - start) * 100) / 100);

          return Object.freeze({
            latencyMs,
            message: `Prisma client "${connectionName}" healthy.`,
            name: connectionName,
            status: "healthy",
            timestamp: Date.now(),
          });
        },
      });
    },
  });
}
