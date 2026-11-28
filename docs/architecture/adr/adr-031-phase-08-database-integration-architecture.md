# ADR-031: Phase 08 Database Integration Architecture

Status: Accepted (Delivered across Phases 08.0–08.4)

Date: 2026-11-11

Requirements: `DB-001`, `DB-002`, `DB-003`, `DB-004`, `DB-005`, `ADR-001`, `ADR-002`, `ADR-006`, `ADR-017`

## Context

RovixJS applications require production-ready database integration across both SQL (PostgreSQL, MySQL, SQLite) and NoSQL (MongoDB) data stores. Historically, frameworks take one of two flawed approaches:

1. Hardcoding a single proprietary ORM or Active Record layer into framework core (violating RovixJS's lightweight core principle and forcing vendor lock-in).
2. Constructing an artificial "universal repository / query facade" that attempts to hide ORMs behind a generic interface (violating ADR-017, breaking type safety, limiting capabilities to a least common denominator, and obstructing official ORM documentation and tooling).

Furthermore, database clients manage expensive resources (TCP connections, connection pools, worker threads, prepared statements) that must be managed deterministically across the application lifecycle (coalesced startup, rollback on initialization failure, reverse-order shutdown within deadlines, and application isolation without global singletons).

## Decision

1. **Reaffirm ADR-017 — No Universal Query Facade:**
   RovixJS database adapters will NOT wrap ORMs in a universal query abstraction. Adapters provide lifecycle management, configuration validation, health checks, dependency injection tokens, and transaction boundaries, while exposing the native, idiomatic, fully-typed ORM client directly to application code.

2. **Modular Package Boundaries:**
   - Establish `@rovixjs-internal/database` as the zero-dependency contract package defining `DatabaseAdapter`, `DatabaseConnection`, `DatabaseHealthCheck`, `DatabaseTransaction`, connection tokens, and lifecycle bindings.
   - Deliver distinct optional adapter packages with peer dependencies:
     - `@rovixjs-internal/db-prisma` (Prisma Client for PostgreSQL, MySQL, SQLite, MongoDB).
     - `@rovixjs-internal/db-drizzle` (Drizzle ORM for PostgreSQL, MySQL, SQLite).
     - `@rovixjs-internal/db-typeorm` (TypeORM with Data Mapper and decorator-free `EntitySchema` support).
     - `@rovixjs-internal/db-mikroorm` (MikroORM with Identity Map, Unit of Work, and MongoDB driver support).
     - `@rovixjs-internal/db-mongoose` (Mongoose ODM for MongoDB).
   - Core imports none of these packages. Applications install only the adapter and driver matching their chosen database.

3. **Core Lifecycle Integration & Reverse Disposal:**
   - Database adapters initialize during `application.initialize()` in topological dependency order.
   - Each connection registers a disposable resource with Core (`context.registerResource({ name: "db:<adapter>:<name>", dispose: (signal) => connection.close(signal) })`).
   - If application startup fails, Core rolls back in reverse order, disconnecting opened databases.
   - During graceful shutdown, connection pools are closed gracefully before server process termination within the configured `shutdownTimeoutMs`.

4. **Multi-Database & Multi-Instance Architecture:**
   - Applications can define multiple database connections (e.g., PostgreSQL for relational transactions + MongoDB for event logs; or primary write + read replicas).
   - Each connection is identified by a branded typed token (`getDatabaseToken<T>(name)`), allowing safe injection of multiple independent databases into features and services.

5. **Application Isolation (Zero Global Singletons):**
   - Database connections, pools, and Mongoose instances are bound to the specific `Application` container.
   - No global variables or process-wide connection singletons are used, enabling multiple applications to run concurrently in memory (critical for testing, microfrontends, and isolated tenant contexts).

6. **Functional & Class-Based Developer Experience:**
   - Mandatory decorators are strictly prohibited.
   - Functional features inject database clients through feature context slices (`context: (c) => ({ db: c.get(DbToken) })`).
   - Class-based services inject database clients via constructor DI (`static readonly inject = [DbToken] as const; constructor(private readonly db: DbClient) {}`).
   - TypeORM and MikroORM adapters support decorator-free `EntitySchema` configurations as first-class patterns, alongside traditional entity classes for legacy compatibility.

7. **CLI & Migration Workflows:**
   - The RovixJS project generator installs only the chosen ORM and driver dependencies.
   - No proprietary `rovix dev`, `rovix build`, or `rovix migrate` commands are introduced.
   - The CLI configures standard package-manager scripts (`pnpm prisma migrate`, `pnpm drizzle-kit migrate`, `pnpm typeorm migration:run`, `pnpm mikro-orm migration:up`).

## Consequences

- The mandatory RovixJS Core remains 100% lightweight and free of database/ORM runtime dependencies.
- Developers maintain full access to the official documentation, plugins, type inference, and ecosystem tools of Prisma, Drizzle, TypeORM, MikroORM, and Mongoose.
- Connection leaks and hung connections during shutdown are eliminated by integrating with Core's reverse-order resource manager.
- Applications can seamlessly scale to multi-database, read-replica, and hybrid SQL/NoSQL topologies without architectural rewrites.
