import {
  defineFeature,
  defineProvider,
  type FeatureDefinition,
  type ProviderDefinition,
  type Token,
} from "@rovixjs-internal/core";

import { createUnavailableConnection } from "./connection.js";
import {
  DatabaseDuplicateConnectionError,
  DatabaseInitializationError,
  DatabaseNotFoundError,
} from "./errors.js";
import { redactDatabaseError } from "./redact.js";
import { getDatabaseConnectionToken, getDatabaseToken, normalizeConnectionName } from "./tokens.js";

import type {
  DatabaseAdapter,
  DatabaseConnection,
  DatabaseConnectionOptions,
} from "./contracts.js";

export interface DatabaseRegistration<
  TClient = unknown,
  TOptions extends DatabaseConnectionOptions = DatabaseConnectionOptions,
> {
  readonly adapter: DatabaseAdapter<TClient, TOptions>;
  readonly connectionToken?: Token<DatabaseConnection<TClient>> | undefined;
  readonly name?: string | undefined;
  readonly optional?: boolean | undefined;
  readonly options: TOptions;
  readonly token?: Token<TClient> | undefined;
}

export class DatabaseRegistry {
  readonly #registrations = new Map<string, DatabaseRegistration>();

  register<TClient, TOptions extends DatabaseConnectionOptions>(
    registration: DatabaseRegistration<TClient, TOptions>,
  ): this {
    const name = normalizeConnectionName(
      registration.name ?? registration.options.name ?? "default",
    );

    if (this.#registrations.has(name)) {
      throw new DatabaseDuplicateConnectionError(name);
    }

    this.#registrations.set(name, registration);
    return this;
  }

  has(name: string): boolean {
    const normalized = normalizeConnectionName(name);
    return this.#registrations.has(normalized);
  }

  get<TClient = unknown, TOptions extends DatabaseConnectionOptions = DatabaseConnectionOptions>(
    name: string,
  ): DatabaseRegistration<TClient, TOptions> {
    const normalized = normalizeConnectionName(name);
    const reg = this.#registrations.get(normalized);

    if (reg === undefined) {
      throw new DatabaseNotFoundError(normalized);
    }

    return reg as unknown as DatabaseRegistration<TClient, TOptions>;
  }

  getNames(): readonly string[] {
    return Object.freeze([...this.#registrations.keys()]);
  }

  clear(): void {
    this.#registrations.clear();
  }

  toFeature(options?: { readonly global?: boolean; readonly name?: string }): FeatureDefinition {
    const providers: ProviderDefinition[] = [];
    const exportedTokens: Token[] = [];
    const isGlobal = options?.global ?? true;
    const featureName = options?.name ?? "database:registry";

    for (const [connectionName, registration] of this.#registrations.entries()) {
      const clientToken = registration.token ?? getDatabaseToken(connectionName);
      const connectionToken =
        registration.connectionToken ?? getDatabaseConnectionToken(connectionName);
      const isOptional = registration.optional === true || registration.options.optional === true;

      const connectionProvider = defineProvider({
        dispose: async (conn: unknown, signal: AbortSignal) => {
          await (conn as DatabaseConnection).close(signal);
        },
        factory: async () => {
          try {
            return await registration.adapter.connect({
              ...registration.options,
              name: connectionName,
            });
          } catch (cause) {
            if (isOptional) {
              return createUnavailableConnection({
                adapterName: registration.adapter.name,
                cause,
                kind: registration.adapter.kind,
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
          const conn = dependencies[0] as DatabaseConnection;
          return conn.client;
        },
        inject: [connectionToken],
        provide: clientToken,
        scope: "singleton",
      });

      providers.push(connectionProvider as unknown as ProviderDefinition, clientProvider);
      exportedTokens.push(clientToken, connectionToken);
    }

    return defineFeature({
      exports: Object.freeze(exportedTokens),
      global: isGlobal,
      name: featureName,
      providers: Object.freeze(providers),
    });
  }
}

export function createDatabaseRegistry(): DatabaseRegistry {
  return new DatabaseRegistry();
}
