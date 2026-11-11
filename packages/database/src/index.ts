export type {
  DatabaseAdapter,
  DatabaseConnection,
  DatabaseConnectionOptions,
  DatabaseHealthCheck,
  DatabaseHealthStatus,
  DatabaseHealthStatusType,
  DatabaseKind,
  DatabaseLifecycleState,
  DatabaseTransactionContext,
  DatabaseTransactional,
  IsolationLevel,
  TransactionOptions,
} from "./contracts.js";

export {
  DatabaseConnectionError,
  DatabaseDisposalError,
  DatabaseDuplicateConnectionError,
  DatabaseError,
  DatabaseInitializationError,
  DatabaseNotFoundError,
  type DatabaseErrorOptions,
} from "./errors.js";

export { redactDatabaseError, redactDatabaseSecrets, redactDatabaseUrl } from "./redact.js";

export {
  clearDatabaseTokenCache,
  createDatabaseToken,
  getDatabaseConnectionToken,
  getDatabaseToken,
  normalizeConnectionName,
} from "./tokens.js";

export {
  createDatabaseConnection,
  createUnavailableConnection,
  type CreateDatabaseConnectionOptions,
  type CreateUnavailableConnectionOptions,
} from "./connection.js";

export {
  createDatabaseHealthCheck,
  createDatabaseHealthChecker,
  type AggregateDatabaseHealth,
  type DatabaseHealthChecker,
} from "./health.js";

export {
  createDatabaseFeature,
  defineDatabaseFeature,
  registerDatabaseConnection,
  type DatabaseFeatureOptions,
  type RegisterDatabaseConnectionOptions,
} from "./feature.js";

export { createDatabaseRegistry, DatabaseRegistry, type DatabaseRegistration } from "./registry.js";

export {
  createMockDatabaseAdapter,
  type MockDatabaseAdapter,
  type MockDatabaseAdapterOptions,
  type MockDatabaseClient,
} from "./mock.js";
