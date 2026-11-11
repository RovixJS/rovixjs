import { createToken, type Token } from "@rovixjs-internal/core";

import { DatabaseError } from "./errors.js";

import type { DatabaseConnection } from "./contracts.js";

const connectionNamePattern = /^[a-zA-Z0-9_-]{1,64}$/;

export function normalizeConnectionName(name = "default"): string {
  if (typeof name !== "string") {
    throw new TypeError("Database connection name must be a string.");
  }

  const trimmed = name.trim();

  if (trimmed.length === 0) {
    throw new DatabaseError("Database connection name cannot be empty.", {
      code: "INVALID_CONNECTION_NAME",
    });
  }

  if (!connectionNamePattern.test(trimmed)) {
    throw new DatabaseError(
      `Database connection name "${trimmed}" is invalid. Names must contain 1-64 alphanumeric characters, hyphens, or underscores.`,
      {
        code: "INVALID_CONNECTION_NAME",
        connectionName: trimmed,
      },
    );
  }

  return trimmed;
}

const clientTokenCache = new Map<string, Token>();
const connectionTokenCache = new Map<string, Token>();

export function getDatabaseToken<TClient = unknown>(name = "default"): Token<TClient> {
  const normalized = normalizeConnectionName(name);
  const cacheKey = `database.client.${normalized}`;
  let token = clientTokenCache.get(cacheKey);

  if (token === undefined) {
    token = createToken<TClient>(cacheKey);
    clientTokenCache.set(cacheKey, token);
  }

  return token as Token<TClient>;
}

export function getDatabaseConnectionToken<TClient = unknown>(
  name = "default",
): Token<DatabaseConnection<TClient>> {
  const normalized = normalizeConnectionName(name);
  const cacheKey = `database.connection.${normalized}`;
  let token = connectionTokenCache.get(cacheKey);

  if (token === undefined) {
    token = createToken<DatabaseConnection<TClient>>(cacheKey);
    connectionTokenCache.set(cacheKey, token);
  }

  return token as Token<DatabaseConnection<TClient>>;
}

export function createDatabaseToken<TClient = unknown>(name = "default"): Token<TClient> {
  const normalized = normalizeConnectionName(name);
  return createToken<TClient>(`database.client.${normalized}`);
}

export function clearDatabaseTokenCache(): void {
  clientTokenCache.clear();
  connectionTokenCache.clear();
}
