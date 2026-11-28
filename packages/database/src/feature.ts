import {
  defineFeature,
  defineProvider,
  type FeatureDefinition,
  type ProviderDefinition,
  type Token,
} from "@rovixjs-internal/core";

import { createUnavailableConnection } from "./connection.js";
import { DatabaseInitializationError } from "./errors.js";
import { redactDatabaseError } from "./redact.js";
import { getDatabaseConnectionToken, getDatabaseToken, normalizeConnectionName } from "./tokens.js";

import type {
  DatabaseAdapter,
  DatabaseConnection,
  DatabaseConnectionOptions,
} from "./contracts.js";

export interface DatabaseFeatureOptions<
  TClient = unknown,
  TOptions extends DatabaseConnectionOptions = DatabaseConnectionOptions,
> {
  readonly adapter: DatabaseAdapter<TClient, TOptions>;
  readonly connectionToken?: Token<DatabaseConnection<TClient>> | undefined;
  readonly global?: boolean | undefined;
  readonly name?: string | undefined;
  readonly optional?: boolean | undefined;
  readonly options: TOptions;
  readonly token?: Token<TClient> | undefined;
}

export function createDatabaseFeature<
  TClient = unknown,
  TOptions extends DatabaseConnectionOptions = DatabaseConnectionOptions,
>(options: DatabaseFeatureOptions<TClient, TOptions>): FeatureDefinition {
  const connectionName = normalizeConnectionName(options.name ?? options.options.name ?? "default");
  const clientToken = options.token ?? getDatabaseToken<TClient>(connectionName);
  const connectionToken =
    options.connectionToken ?? getDatabaseConnectionToken<TClient>(connectionName);
  const isOptional = options.optional === true || options.options.optional === true;
  const isGlobal = options.global ?? true;

  const connectionProvider = defineProvider({
    dispose: async (conn: unknown, signal: AbortSignal) => {
      await (conn as DatabaseConnection<TClient>).close(signal);
    },
    factory: async () => {
      try {
        return await options.adapter.connect({
          ...options.options,
          name: connectionName,
        });
      } catch (cause) {
        if (isOptional) {
          return createUnavailableConnection<TClient>({
            adapterName: options.adapter.name,
            cause,
            kind: options.adapter.kind,
            name: connectionName,
          });
        }

        throw new DatabaseInitializationError(
          `Failed to initialize database connection "${connectionName}": ${redactDatabaseError(cause)}`,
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

export const defineDatabaseFeature = createDatabaseFeature;

export interface RegisterDatabaseConnectionOptions<
  TClient = unknown,
  TOptions extends DatabaseConnectionOptions = DatabaseConnectionOptions,
> {
  readonly adapter: DatabaseAdapter<TClient, TOptions>;
  readonly name?: string | undefined;
  readonly optional?: boolean | undefined;
  readonly options: TOptions;
  readonly registerResource: (resource: {
    readonly dispose: (signal: AbortSignal) => Promise<void> | void;
    readonly name: string;
  }) => void;
}

export async function registerDatabaseConnection<
  TClient = unknown,
  TOptions extends DatabaseConnectionOptions = DatabaseConnectionOptions,
>(
  options: RegisterDatabaseConnectionOptions<TClient, TOptions>,
): Promise<DatabaseConnection<TClient>> {
  const connectionName = normalizeConnectionName(options.name ?? options.options.name ?? "default");
  const isOptional = options.optional === true || options.options.optional === true;

  try {
    const connection = await options.adapter.connect({
      ...options.options,
      name: connectionName,
    });
    options.registerResource({
      dispose: (signal) => connection.close(signal),
      name: `db:${connectionName}`,
    });
    return connection;
  } catch (cause) {
    if (isOptional) {
      return createUnavailableConnection<TClient>({
        adapterName: options.adapter.name,
        cause,
        kind: options.adapter.kind,
        name: connectionName,
      });
    }

    throw new DatabaseInitializationError(
      `Failed to initialize database connection "${connectionName}": ${redactDatabaseError(cause)}`,
      {
        cause,
        connectionName,
      },
    );
  }
}
