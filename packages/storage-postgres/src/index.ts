export type {
  PostgresHealthCheck,
  PostgresHealthStatus,
  PostgresPoolClientLike,
  PostgresPoolLike,
  PostgresQueryResult,
  PostgresQueryable,
  PostgresStorageOptions,
} from "./contracts.js";

export { PostgresConfigurationError, PostgresQueryError, PostgresStorageError } from "./errors.js";

export {
  getPostgresAuthSchemaSql,
  POSTGRES_AUTH_SCHEMA_SQL,
  quoteTableName,
  validateTablePrefix,
} from "./schema.js";

export { createPostgresStorageClient, PostgresStorageManager } from "./client.js";

export {
  PostgresRefreshTokenStore,
  type PostgresRefreshTokenStoreOptions,
} from "./auth/refresh-token-store.js";

export { PostgresSessionStore, type PostgresSessionStoreOptions } from "./auth/session-store.js";

export {
  PostgresRevocationStore,
  type PostgresRevocationStoreOptions,
} from "./auth/revocation-store.js";

export {
  getPostgresStorageManagerToken,
  POSTGRES_HEALTH_CHECK_TOKEN,
  POSTGRES_REFRESH_TOKEN_STORE_TOKEN,
  POSTGRES_REVOCATION_STORE_TOKEN,
  POSTGRES_SESSION_STORE_TOKEN,
  POSTGRES_STORAGE_MANAGER_TOKEN,
} from "./tokens.js";

export { createPostgresStorageFeature, type PostgresStorageFeatureOptions } from "./feature.js";
