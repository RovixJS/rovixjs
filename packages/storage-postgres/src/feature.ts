import {
  defineFeature,
  defineProvider,
  type FeatureDefinition,
  type ProviderDefinition,
  type ProviderToken,
} from "@rovixjs/core";
import { redactDatabaseError } from "@rovixjs/database";

import { PostgresRefreshTokenStore } from "./auth/refresh-token-store.js";
import { PostgresRevocationStore } from "./auth/revocation-store.js";
import { PostgresSessionStore } from "./auth/session-store.js";
import { createPostgresStorageClient, PostgresStorageManager } from "./client.js";
import { PostgresQueryError } from "./errors.js";
import {
  getPostgresStorageManagerToken,
  POSTGRES_HEALTH_CHECK_TOKEN,
  POSTGRES_REFRESH_TOKEN_STORE_TOKEN,
  POSTGRES_REVOCATION_STORE_TOKEN,
  POSTGRES_SESSION_STORE_TOKEN,
  POSTGRES_STORAGE_MANAGER_TOKEN,
} from "./tokens.js";

import type { PostgresStorageOptions } from "./contracts.js";

export interface PostgresStorageFeatureOptions extends PostgresStorageOptions {
  readonly ensureSchemaOnStart?: boolean | undefined;
  readonly global?: boolean | undefined;
  readonly manager?: PostgresStorageManager | undefined;
  readonly optional?: boolean | undefined;
}

/**
 * Registers `PostgresStorageManager`, health check, and PostgreSQL authentication
 * stores (`PostgresRefreshTokenStore`, `PostgresSessionStore`, `PostgresRevocationStore`)
 * inside a RovixJS feature with bounded reverse disposal.
 */
export function createPostgresStorageFeature(
  options: PostgresStorageFeatureOptions = {},
): FeatureDefinition {
  const connectionName = options.name ?? "default";
  const managerToken = getPostgresStorageManagerToken(connectionName);
  const manager = options.manager ?? createPostgresStorageClient(options);
  const ensureSchemaOnStart = options.ensureSchemaOnStart ?? false;
  const isOptional = options.optional ?? false;

  const healthCheck = manager.asHealthCheck();
  const refreshTokenStore = new PostgresRefreshTokenStore({ manager });
  const sessionStore = new PostgresSessionStore({ manager });
  const revocationStore = new PostgresRevocationStore({ manager });

  const providers: ProviderDefinition[] = [
    defineProvider({
      dispose: async (_instance, signal) => {
        await manager.close(signal);
      },
      initialize: async () => {
        if (!ensureSchemaOnStart) {
          return;
        }
        try {
          await manager.ensureSchema();
        } catch (cause) {
          if (isOptional) {
            return;
          }
          throw cause instanceof PostgresQueryError
            ? cause
            : new PostgresQueryError(
                `Failed to initialize PostgreSQL schema for "${connectionName}": ${redactDatabaseError(cause)}`,
                { cause, connectionName },
              );
        }
      },
      provide: managerToken,
      scope: "singleton",
      useValue: manager,
    }),
    defineProvider({
      provide: PostgresStorageManager,
      scope: "singleton",
      useValue: manager,
    }),
    defineProvider({
      provide: POSTGRES_HEALTH_CHECK_TOKEN,
      scope: "singleton",
      useValue: healthCheck,
    }),
    defineProvider({
      provide: POSTGRES_REFRESH_TOKEN_STORE_TOKEN,
      scope: "singleton",
      useValue: refreshTokenStore,
    }),
    defineProvider({
      provide: POSTGRES_SESSION_STORE_TOKEN,
      scope: "singleton",
      useValue: sessionStore,
    }),
    defineProvider({
      provide: POSTGRES_REVOCATION_STORE_TOKEN,
      scope: "singleton",
      useValue: revocationStore,
    }),
  ];

  const exportsList: ProviderToken[] = [
    managerToken,
    PostgresStorageManager,
    POSTGRES_HEALTH_CHECK_TOKEN,
    POSTGRES_REFRESH_TOKEN_STORE_TOKEN,
    POSTGRES_SESSION_STORE_TOKEN,
    POSTGRES_REVOCATION_STORE_TOKEN,
  ];

  if (managerToken !== POSTGRES_STORAGE_MANAGER_TOKEN) {
    providers.push(
      defineProvider({
        provide: POSTGRES_STORAGE_MANAGER_TOKEN,
        scope: "singleton",
        useValue: manager,
      }),
    );
    exportsList.push(POSTGRES_STORAGE_MANAGER_TOKEN);
  }

  return defineFeature({
    exports: exportsList,
    global: options.global ?? true,
    name: `postgres-storage:${connectionName}`,
    providers,
  });
}
