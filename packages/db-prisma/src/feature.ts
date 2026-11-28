import {
  defineFeature,
  defineProvider,
  type Container,
  type FeatureDefinition,
  type ProviderDefinition,
} from "@rovixjs-internal/core";
import {
  createUnavailableConnection,
  DatabaseConnectionError,
  DatabaseInitializationError,
  normalizeConnectionName,
  redactDatabaseError,
  type DatabaseConnection,
} from "@rovixjs-internal/database";

import { createPrismaAdapter } from "./adapter.js";
import { getPrismaConnectionToken, getPrismaToken } from "./tokens.js";

import type { PrismaClientLike, PrismaFeatureOptions } from "./contracts.js";

const unavailableSymbol = Symbol.for("rovix.prisma.unavailable");

export function isPrismaClientAvailable(client: unknown): boolean {
  if (client === null || client === undefined) {
    return false;
  }
  return (client as Record<symbol, unknown>)[unavailableSymbol] !== true;
}

export function createUnavailablePrismaClient(name: string, cause?: unknown): unknown {
  const message = redactDatabaseError(cause);

  const target = {
    [unavailableSymbol]: true,
    toString: () => `UnavailablePrismaClient(${name})`,
  };

  return new Proxy(target, {
    get(_t, prop) {
      if (prop === unavailableSymbol) {
        return true;
      }
      if (prop === "then" || prop === "catch" || prop === "finally") {
        return undefined;
      }
      if (prop === "toString") {
        return () => `UnavailablePrismaClient(${name})`;
      }
      if (prop === "toJSON") {
        return () => ({ name, unavailable: true });
      }
      if (typeof prop === "symbol") {
        return undefined;
      }
      throw new DatabaseConnectionError(
        `Prisma client "${name}" is unavailable because the database connection failed to initialize. Cause: ${message}`,
        { cause, connectionName: name },
      );
    },
  });
}

// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
export function getPrismaClient<TClient extends PrismaClientLike = PrismaClientLike>(
  container: Container,
  name = "default",
): TClient {
  const token = getPrismaToken<TClient>(name);
  const client = container.get(token);

  if (!isPrismaClientAvailable(client)) {
    throw new DatabaseConnectionError(
      `Prisma client "${name}" is unavailable because the database connection failed to initialize.`,
      { connectionName: name },
    );
  }

  return client;
}

export function createPrismaFeature<TClient extends PrismaClientLike = PrismaClientLike>(
  options: PrismaFeatureOptions<TClient>,
): FeatureDefinition {
  const connectionName = normalizeConnectionName(
    options.name ?? options.options?.name ?? "default",
  );
  const clientToken = options.token ?? getPrismaToken<TClient>(connectionName);
  const connectionToken =
    options.connectionToken ?? getPrismaConnectionToken<TClient>(connectionName);
  const isOptional = options.optional === true || options.options?.optional === true;
  const isGlobal = options.global ?? true;

  const adapter = createPrismaAdapter<TClient>({
    client: options.client,
    kind: options.kind,
    name: options.name ?? "prisma",
    ping: options.ping,
  });

  const connectionOptions = {
    ...(options.options ?? {}),
    name: connectionName,
    optional: isOptional,
  };

  let connectionError: unknown;

  const connectionProvider = defineProvider({
    dispose: async (conn: unknown, signal: AbortSignal) => {
      await (conn as DatabaseConnection<TClient>).close(signal);
    },
    factory: async () => {
      try {
        return await adapter.connect(connectionOptions);
      } catch (cause) {
        connectionError = cause;
        if (isOptional) {
          return createUnavailableConnection<TClient>({
            adapterName: adapter.name,
            cause,
            kind: adapter.kind,
            name: connectionName,
          });
        }

        throw new DatabaseInitializationError(
          `Failed to initialize Prisma database connection "${connectionName}": ${redactDatabaseError(cause)}`,
          {
            cause,
            connectionName,
          },
        );
      }
    },
    provide: connectionToken,
    scope: "singleton",
  });

  const clientProvider = defineProvider({
    factory: (...dependencies: readonly unknown[]) => {
      const conn = dependencies[0] as DatabaseConnection<TClient>;
      if (conn.state === "failed") {
        return createUnavailablePrismaClient(connectionName, connectionError) as TClient;
      }
      return conn.client;
    },
    inject: [connectionToken],
    provide: clientToken,
    scope: "singleton",
  });

  return defineFeature({
    exports: [clientToken, connectionToken],
    global: isGlobal,
    name: `database:${connectionName}`,
    providers: [
      connectionProvider as unknown as ProviderDefinition,
      clientProvider as unknown as ProviderDefinition,
    ],
  });
}

export const definePrismaFeature = createPrismaFeature;
