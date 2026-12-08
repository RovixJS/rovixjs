import { createToken, type Token } from "@rovixjs/core";

import type { PostgresRefreshTokenStore } from "./auth/refresh-token-store.js";
import type { PostgresRevocationStore } from "./auth/revocation-store.js";
import type { PostgresSessionStore } from "./auth/session-store.js";
import type { PostgresStorageManager } from "./client.js";
import type { PostgresHealthCheck } from "./contracts.js";

const managerTokens = new Map<string, Token<PostgresStorageManager>>();

export function getPostgresStorageManagerToken(name = "default"): Token<PostgresStorageManager> {
  const existing = managerTokens.get(name);
  if (existing !== undefined) {
    return existing;
  }
  const token = createToken<PostgresStorageManager>(`postgres.storageManager:${name}`);
  managerTokens.set(name, token);
  return token;
}

export const POSTGRES_STORAGE_MANAGER_TOKEN: Token<PostgresStorageManager> =
  getPostgresStorageManagerToken("default");
export const POSTGRES_HEALTH_CHECK_TOKEN: Token<PostgresHealthCheck> =
  createToken<PostgresHealthCheck>("postgres.healthCheck");
export const POSTGRES_REFRESH_TOKEN_STORE_TOKEN: Token<PostgresRefreshTokenStore> =
  createToken<PostgresRefreshTokenStore>("postgres.refreshTokenStore");
export const POSTGRES_SESSION_STORE_TOKEN: Token<PostgresSessionStore> =
  createToken<PostgresSessionStore>("postgres.sessionStore");
export const POSTGRES_REVOCATION_STORE_TOKEN: Token<PostgresRevocationStore> =
  createToken<PostgresRevocationStore>("postgres.revocationStore");
