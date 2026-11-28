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

import { createDrizzleAdapter } from "./adapter.js";
import { getDrizzleConnectionToken, getDrizzleToken } from "./tokens.js";

import type { DrizzleDatabaseLike, DrizzleFeatureOptions } from "./contracts.js";

const unavailableSymbol = Symbol.for("rovix.drizzle.unavailable");

export function isDrizzleClientAvailable(client: unknown): boolean {
  if (client === null || client === undefined) {
    return false;
  }
  return (client as Record<symbol, unknown>)[unavailableSymbol] !== true;
}

export function createUnavailableDrizzleClient(name: string, cause?: unknown): unknown {
  const message = redactDatabaseError(cause);

  const errorFactory = (): never => {
    throw new DatabaseConnectionError(
      `Drizzle client "${name}" is unavailable because the database connection failed to initialize. Cause: ${message}`,
      { cause, connectionName: name },
    );
  };

  const target = Object.assign(
    () => {
      return errorFactory();
    },
    {
      [unavailableSymbol]: true,
      toString: () => `UnavailableDrizzleClient(${name})`,
    },
  );

  return new Proxy(target, {
    apply() {
      return errorFactory();
    },
    get(_t, prop) {
      if (prop === unavailableSymbol) {
        return true;
      }
      if (prop === "then" || prop === "catch" || prop === "finally") {
        return undefined;
      }
      if (prop === "toString") {
        return () => `UnavailableDrizzleClient(${name})`;
      }
      if (prop === "toJSON") {
        return () => ({ name, unavailable: true });
      }
      if (typeof prop === "symbol") {
        return undefined;
      }
      return errorFactory();
    },
  });
}

// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
export function getDrizzleClient<TDatabase extends DrizzleDatabaseLike = DrizzleDatabaseLike>(
  container: Container,
  name = "default",
): TDatabase {
  const token = getDrizzleToken<TDatabase>(name);
  const client = container.get(token);

  if (!isDrizzleClientAvailable(client)) {
    throw new DatabaseConnectionError(
      `Drizzle client "${name}" is unavailable because the database connection failed to initialize.`,
      { connectionName: name },
    );
  }

  return client;
}

export function createDrizzleFeature<TDatabase extends DrizzleDatabaseLike = DrizzleDatabaseLike>(
  options: DrizzleFeatureOptions<TDatabase>,
): FeatureDefinition {
  const connectionName = normalizeConnectionName(
    options.name ?? options.options?.name ?? "default",
  );
  const clientToken = options.token ?? getDrizzleToken<TDatabase>(connectionName);
  const connectionToken =
    options.connectionToken ?? getDrizzleConnectionToken<TDatabase>(connectionName);
  const isOptional = options.optional === true || options.options?.optional === true;
  const isGlobal = options.global ?? true;

  const adapter = createDrizzleAdapter<TDatabase>({
    client: options.client,
    close: options.close,
    db: options.db,
    kind: options.kind,
    name: options.name ?? "drizzle",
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
      await (conn as DatabaseConnection<TDatabase>).close(signal);
    },
    factory: async () => {
      try {
        return await adapter.connect(connectionOptions);
      } catch (cause) {
        connectionError = cause;
        if (isOptional) {
          return createUnavailableConnection<TDatabase>({
            adapterName: adapter.name,
            cause,
            kind: adapter.kind,
            name: connectionName,
          });
        }

        throw new DatabaseInitializationError(
          `Failed to initialize Drizzle database connection "${connectionName}": ${redactDatabaseError(cause)}`,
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
      const conn = dependencies[0] as DatabaseConnection<TDatabase>;
      if (conn.state === "failed") {
        return createUnavailableDrizzleClient(connectionName, connectionError) as TDatabase;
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

export const defineDrizzleFeature = createDrizzleFeature;
