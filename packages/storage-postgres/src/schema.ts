import { PostgresConfigurationError } from "./errors.js";

const SAFE_PREFIX_REGEX = /^[a-z_][a-z0-9_]{0,30}$/;

export function validateTablePrefix(prefix = "rovix_"): string {
  if (!SAFE_PREFIX_REGEX.test(prefix)) {
    throw new PostgresConfigurationError(
      "ROVIX_POSTGRES_INVALID_PREFIX",
      `Invalid PostgreSQL table prefix "${prefix}". Must match /^[a-z_][a-z0-9_]{0,30}$/.`,
    );
  }
  return prefix;
}

export function quoteTableName(prefix: string, suffix: string): string {
  const safePrefix = validateTablePrefix(prefix);
  if (!SAFE_PREFIX_REGEX.test(suffix)) {
    throw new PostgresConfigurationError(
      "ROVIX_POSTGRES_INVALID_TABLE",
      `Invalid PostgreSQL table suffix "${suffix}".`,
    );
  }
  return `"${safePrefix}${suffix}"`;
}

/**
 * Generates parameterized DDL statements creating the PostgreSQL tables and indexes
 * required by `PostgresRefreshTokenStore`, `PostgresSessionStore`, and `PostgresRevocationStore`.
 */
export function getPostgresAuthSchemaSql(tablePrefix = "rovix_"): string {
  const p = validateTablePrefix(tablePrefix);
  const familiesTable = `${p}refresh_token_families`;
  const tokensTable = `${p}refresh_tokens`;
  const sessionsTable = `${p}sessions`;
  const revokedTokensTable = `${p}revoked_tokens`;
  const revokedUsersTable = `${p}revoked_users`;

  return `
CREATE TABLE IF NOT EXISTS "${familiesTable}" (
  family_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  device_id TEXT,
  session_id TEXT,
  created_at_ms BIGINT NOT NULL,
  expires_at_ms BIGINT,
  revoked BOOLEAN NOT NULL DEFAULT FALSE,
  revoked_at_ms BIGINT,
  revoked_reason TEXT
);

CREATE INDEX IF NOT EXISTS "idx_${p}rt_families_user_id"
  ON "${familiesTable}" (user_id);

CREATE TABLE IF NOT EXISTS "${tokensTable}" (
  token_hash TEXT PRIMARY KEY,
  token_id TEXT NOT NULL,
  family_id TEXT NOT NULL REFERENCES "${familiesTable}" (family_id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  generation INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'rotated', 'revoked')),
  issued_at_ms BIGINT NOT NULL,
  expires_at_ms BIGINT NOT NULL,
  family_expires_at_ms BIGINT,
  parent_token_id TEXT,
  replaced_by_token_id TEXT,
  rotated_at_ms BIGINT,
  revoked_at_ms BIGINT,
  revoked_reason TEXT,
  device_id TEXT,
  session_id TEXT,
  metadata JSONB
);

CREATE INDEX IF NOT EXISTS "idx_${p}rt_tokens_family_id"
  ON "${tokensTable}" (family_id);

CREATE INDEX IF NOT EXISTS "idx_${p}rt_tokens_user_id"
  ON "${tokensTable}" (user_id);

CREATE INDEX IF NOT EXISTS "idx_${p}rt_tokens_expires_at"
  ON "${tokensTable}" (expires_at_ms);

CREATE TABLE IF NOT EXISTS "${sessionsTable}" (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  created_at_ms BIGINT NOT NULL,
  updated_at_ms BIGINT NOT NULL,
  expires_at_ms BIGINT NOT NULL,
  absolute_expires_at_ms BIGINT,
  roles JSONB,
  permissions JSONB,
  data JSONB,
  metadata JSONB
);

CREATE INDEX IF NOT EXISTS "idx_${p}sessions_user_id"
  ON "${sessionsTable}" (user_id);

CREATE INDEX IF NOT EXISTS "idx_${p}sessions_expires_at"
  ON "${sessionsTable}" (expires_at_ms);

CREATE TABLE IF NOT EXISTS "${revokedTokensTable}" (
  token_id TEXT PRIMARY KEY,
  revoked_at_ms BIGINT NOT NULL,
  expires_at_ms BIGINT,
  reason TEXT
);

CREATE INDEX IF NOT EXISTS "idx_${p}revoked_tokens_expires_at"
  ON "${revokedTokensTable}" (expires_at_ms);

CREATE TABLE IF NOT EXISTS "${revokedUsersTable}" (
  user_id TEXT PRIMARY KEY,
  revoked_before_ms BIGINT NOT NULL,
  reason TEXT
);
`.trim();
}

export const POSTGRES_AUTH_SCHEMA_SQL: string = getPostgresAuthSchemaSql("rovix_");
