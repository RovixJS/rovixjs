# Core package

Phase 03 implements the isolated application lifecycle, transactional initialization, reverse-order bounded resource cleanup, immutable configuration snapshots, secret redaction metadata, safe framework diagnostics, and a minimal structured logging boundary described by `PKG-001`.

The public Phase 03 surface is intentionally narrow:

- `createApplication` creates an isolated core application with explicit configuration validation and one initialization boundary;
- initialization code can register application-owned resources for exactly-once cleanup;
- `ConfigurationSnapshot` exposes frozen validated data while JSON and diagnostic views redact marked secret paths;
- `RovixError` supplies stable codes, categories, causes, and safe structured diagnostics;
- `CoreLogger` is an adapter boundary for lifecycle events, not a replacement for Pino.

The provider graph is package-internal. Its current value/factory/class/alias forms exist to prove ordering, dependency validation, rollback, and ownership; they are not the final public DI API. HTTP lifecycle and routing compose outside Core through its public resource and handler boundaries. Features, request scope, signals, and Pino integration remain later-phase work.

`@rovixjs-internal/core` and version `0.0.0` remain private workspace placeholders, not proposed npm identity or compatibility promises.
