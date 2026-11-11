# Database Package

`@rovixjs-internal/database` provides framework-agnostic database contracts, typed branded dependency-injection tokens, connection lifecycle management, and health check infrastructure for RovixJS applications.

## Responsibilities

1. **Database Adapter Contracts**: Strongly typed, generic contracts (`DatabaseAdapter<TClient, TOptions>`, `DatabaseConnection<TClient>`, `DatabaseConnectionOptions`) establishing uniform connection lifecycles across SQL and NoSQL engines without universal repository or query facades.
2. **Branded DI Tokens**: `getDatabaseToken<TClient>(name)` and `getDatabaseConnectionToken<TClient>(name)` guaranteeing collision-free dependency injection across multiple named database instances.
3. **Application Lifecycle Integration**: Native integration with RovixJS Core's six-state lifecycle and `ResourceManager`, guaranteeing bounded reverse topological resource disposal on shutdown and clean transactional rollback on startup failure.
4. **Health Check Infrastructure**: Explicit `DatabaseHealthCheck` and `createDatabaseHealthChecker` supporting `"healthy"`, `"unhealthy"`, `"unavailable"`, and `"degraded"` status reporting with millisecond latency diagnostics.
5. **Secret Redaction**: Automatic credential redaction (`redactDatabaseSecrets`, `redactDatabaseUrl`) preventing connection passwords, authentication tokens, and credentials from leaking into logs, health diagnostics, or error causes.
6. **Feature & Registry Helpers**: `createDatabaseFeature` (and `defineDatabaseFeature`) for declarative application feature composition, and `createDatabaseRegistry` for multi-connection registration with duplicate protection.
