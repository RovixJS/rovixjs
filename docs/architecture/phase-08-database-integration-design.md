# Phase 08.0: Database Integration Architecture Design

Status: Architecture Design Specification (Phase 08.0)

Date: 2026-11-11

Authority: `ROVIXJS_MASTER_SPEC.md` (`DB-001` through `DB-005`), `docs/architecture/DECISIONS.md` (`ADR-001`, `ADR-002`, `ADR-006`, `ADR-017`, `ADR-031`), `docs/architecture/ARCHITECTURE.md`.

> [!IMPORTANT]
> **Documentation Classification — `Historical` & `Planned` Adapters**: This document is the historical Phase 08.0 architecture design specification. Core database contracts (`@rovixjs-internal/database`) and official adapters (`@rovixjs-internal/db-drizzle`, `@rovixjs-internal/db-prisma`, `@rovixjs-internal/db-mongoose`) are **`Current`** per `ADR-031` and documented in [Database Integration](../guides/database.md). `@rovixjs-internal/db-typeorm` (Phase 08.5) and `@rovixjs-internal/db-mikroorm` (Phase 08.6) remain **`Planned`** and are not implemented or shipped in this repository.

---

## 1. Architecture Overview

RovixJS is an independent, performance-first, lightweight Node.js backend framework. In alignment with its core principles, the database integration layer is designed with strict architectural constraints:

1. **Lightweight Core & Zero Mandatory Runtime Dependencies:**
   - The mandatory Core package (`@rovixjs-internal/core`) imports no database libraries, ORMs, ODMs, or database drivers.
   - Applications install only the specific database adapter and driver corresponding to their chosen data store.

2. **Reaffirming ADR-017 — No Universal Query Facade:**
   - RovixJS intentionally rejects the concept of a "universal database repository" or least-common-denominator query abstraction.
   - Forcing distinct ORMs (e.g. Prisma's generated query client, Drizzle's relational query builder, TypeORM's Data Mapper, MikroORM's Unit of Work, and Mongoose's Document ODM) into a shared query interface leads to severe abstraction leakage, degraded type safety, loss of advanced dialect features, and an impediment to official ORM documentation and ecosystem plugins.
   - Instead, RovixJS provides **Lifecycle, Configuration, Health, Resource Disposal, and Dependency Injection orchestration**, leaving query authoring directly to the native ORM client.

3. **Application State Isolation (No Global Singletons):**
   - Database connections, connection pools, and ODM client states are strictly owned by the specific `Application` container instance.
   - Global variables (e.g., the default global `mongoose` singleton or process-wide DB handles) are prohibited. Multiple RovixJS application instances can run side-by-side in the same Node.js process without connection or configuration leakage.

4. **Zero Mandatory Decorators & Function-First Parity:**
   - Database models, repositories, and query contexts are accessible identically in both Functional and Class-Based programming styles.
   - Mandatory decorators are strictly forbidden. TypeORM and MikroORM support plain, decorator-free schema definitions (`EntitySchema`) alongside traditional class definitions.

5. **Deterministic Lifecycle & Reverse Cleanup:**
   - Database connections initialize during `application.initialize()` in topological dependency order.
   - Every connection registers a disposable resource with Core's `registerResource` mechanism.
   - On initialization failure, opened connections are rolled back and closed in reverse order. On application shutdown, connections are drained and closed gracefully within the configured `shutdownTimeoutMs`.

```mermaid
graph TD
    App["RovixJS Application Context"] --> Core["Core Lifecycle & Container"]
    Core --> ResMgr["Resource Manager (Reverse Cleanup)"]

    App --> DbContract["@rovixjs-internal/database (Contracts & Tokens)"]

    DbContract -.-> PrismaAdapt["@rovixjs-internal/db-prisma"]
    DbContract -.-> DrizzleAdapt["@rovixjs-internal/db-drizzle"]
    DbContract -.-> TypeOrmAdapt["@rovixjs-internal/db-typeorm"]
    DbContract -.-> MikroOrmAdapt["@rovixjs-internal/db-mikroorm"]
    DbContract -.-> MongooseAdapt["@rovixjs-internal/db-mongoose"]

    PrismaAdapt --> PrismaClient["Prisma Client (@prisma/client)"]
    DrizzleAdapt --> DrizzleClient["Drizzle ORM (pg, postgres-js, mysql2, etc.)"]
    TypeOrmAdapt --> TypeOrmDS["TypeORM DataSource"]
    MikroOrmAdapt --> MikroOrmInst["MikroORM (PostgreSQL / MongoDB)"]
    MongooseAdapt --> MongooseConn["Mongoose Connection"]

    classDef core fill:#e1f5fe,stroke:#0288d1,stroke-width:2px;
    classDef contract fill:#f3e5f5,stroke:#7b1fa2,stroke-width:2px;
    classDef adapter fill:#e8f5e9,stroke:#388e3c,stroke-width:2px;
    classDef native fill:#fff3e0,stroke:#f57c00,stroke-width:2px;

    class App,Core,ResMgr core;
    class DbContract contract;
    class PrismaAdapt,DrizzleAdapt,TypeOrmAdapt,MikroOrmAdapt,MongooseAdapt adapter;
    class PrismaClient,DrizzleClient,TypeOrmDS,MikroOrmInst,MongooseConn native;
```

---

## 2. Package Structure Proposal

To maintain modularity and respect package boundaries, database capabilities are organized into independent packages:

```text
packages/
├── core/                  # Application lifecycle, DI container, tokens, configuration
├── database/              # Zero-dependency database contracts, tokens, health types
├── db-prisma/             # Official Prisma Client adapter
├── db-drizzle/            # Official Drizzle ORM adapter
├── db-typeorm/            # Official TypeORM adapter (EntitySchema & Data Mapper)
├── db-mikroorm/           # Official MikroORM adapter (SQL & MongoDB)
└── db-mongoose/           # Official Mongoose ODM adapter (MongoDB)
```

### Dependency Invariants

- **`@rovixjs-internal/database`**:
  - Dependencies: `@rovixjs-internal/core`
  - Peer dependencies: None. (Zero runtime dependencies).
  - Purpose: Houses the base contracts (`DatabaseAdapter`, `DatabaseConnection`, `DatabaseHealthCheck`), typed token factories, health status definitions, and connection registry.
- **`@rovixjs-internal/db-prisma`**:
  - Dependencies: `@rovixjs-internal/core`, `@rovixjs-internal/database`
  - Peer dependencies: `@prisma/client`
  - Optional devDependencies: `prisma`
- **`@rovixjs-internal/db-drizzle`**:
  - Dependencies: `@rovixjs-internal/core`, `@rovixjs-internal/database`
  - Peer dependencies: `drizzle-orm`
  - Compatible drivers: `pg`, `postgres`, `@neondatabase/serverless`, `mysql2`, `better-sqlite3`, `@libsql/client`
- **`@rovixjs-internal/db-typeorm`**:
  - Dependencies: `@rovixjs-internal/core`, `@rovixjs-internal/database`
  - Peer dependencies: `typeorm`, driver package (`pg`, `mysql2`, `better-sqlite3`)
- **`@rovixjs-internal/db-mikroorm`**:
  - Dependencies: `@rovixjs-internal/core`, `@rovixjs-internal/database`
  - Peer dependencies: `@mikro-orm/core`, driver package (`@mikro-orm/postgresql`, `@mikro-orm/mongodb`, etc.)
- **`@rovixjs-internal/db-mongoose`**:
  - Dependencies: `@rovixjs-internal/core`, `@rovixjs-internal/database`
  - Peer dependencies: `mongoose`

**Forbidden directions:**

- `core` NEVER imports `database` or any adapter package.
- `database` NEVER imports any ORM, driver, or adapter package.
- An adapter package NEVER imports another adapter package (e.g. `db-prisma` never imports `db-drizzle`).

---

## 3. Adapter Contract Proposal (`@rovixjs-internal/database`)

The core database contracts define connection lifecycle, health diagnostics, and dependency injection tokens without imposing query facades.

### Type Definitions

```ts
import type { ProviderToken } from "@rovixjs-internal/core";

export type DatabaseKind = "sql" | "mongodb" | "custom";

export interface DatabaseHealthStatus {
  readonly latencyMs: number;
  readonly message?: string | undefined;
  readonly name: string;
  readonly status: "healthy" | "unhealthy" | "degraded";
  readonly timestamp: number;
}

export interface DatabaseConnection<TClient = unknown> {
  readonly client: TClient;
  readonly kind: DatabaseKind;
  readonly name: string;
  close(signal?: AbortSignal): Promise<void>;
  ping(signal?: AbortSignal): Promise<DatabaseHealthStatus>;
}

export interface DatabaseAdapter<TClient = unknown, TOptions = unknown> {
  readonly kind: DatabaseKind;
  readonly name: string;
  connect(options: TOptions, signal?: AbortSignal): Promise<DatabaseConnection<TClient>>;
}

export interface DatabaseFeatureOptions<TClient = unknown, TOptions = unknown> {
  readonly adapter: DatabaseAdapter<TClient, TOptions>;
  readonly name?: string | undefined;
  readonly options: TOptions;
  readonly token?: ProviderToken<TClient> | undefined;
}
```

### Connection Token Branding & Multi-Instance Factories

RovixJS uses branded typed tokens to allow multiple database instances (e.g., `"primary"`, `"analytics"`, `"replica"`) to coexist safely in the DI container:

```ts
import { createToken, type ProviderToken } from "@rovixjs-internal/core";

const databaseTokenRegistry = new Map<string, ProviderToken<unknown>>();

export function getDatabaseToken<TClient = unknown>(name = "default"): ProviderToken<TClient> {
  const tokenKey = `database.connection.${name}`;
  let token = databaseTokenRegistry.get(tokenKey);
  if (token === undefined) {
    token = createToken<TClient>(tokenKey);
    databaseTokenRegistry.set(tokenKey, token);
  }
  return token as ProviderToken<TClient>;
}
```

---

## 4. SQL Integration Strategy

PostgreSQL is the primary SQL target for Phase 08, followed by MySQL and SQLite.

### 4.1 Prisma Integration (`@rovixjs-internal/db-prisma`)

Prisma generates a type-safe client from a declarative `schema.prisma` file.

- **Connection Management:** `prisma.$connect()` during application initialization; `prisma.$disconnect()` on shutdown.
- **Connection Pooling:** Prisma manages its connection pool through the Rust query engine. Configuration is supplied via connection URL query parameters (`connection_limit=20&pool_timeout=10`).
- **Health / Readiness:** Evaluated via `prisma.$queryRaw`SELECT 1``.
- **Transactions:** Native interactive transactions:
  ```ts
  const result = await prisma.$transaction(
    async (tx) => {
      const user = await tx.user.create({ data: { name: "Alice" } });
      await tx.auditLog.create({ data: { action: "user_created", userId: user.id } });
      return user;
    },
    { isolationLevel: "Serializable", maxWait: 5000, timeout: 10000 },
  );
  ```
- **Migrations:** Native Prisma CLI tools: `pnpm prisma migrate dev` (development), `pnpm prisma migrate deploy` (production CI/CD).

### 4.2 Drizzle ORM Integration (`@rovixjs-internal/db-drizzle`)

Drizzle ORM is a zero-overhead, TypeScript-first SQL query builder and ORM.

- **Connection Management:** Drizzle itself is a stateless wrapper over a native driver client. The adapter manages the underlying driver pool (`pg.Pool` or `postgres.Sql`):
  ```ts
  import { drizzle } from "drizzle-orm/node-postgres";
  import pg from "pg";

  const pool = new pg.Pool({ connectionString: options.url, max: options.maxPoolSize });
  const db = drizzle(pool, { schema: options.schema });
  ```
- **Connection Pooling:** Controlled directly by driver settings (`max`, `idleTimeoutMillis`, `connectionTimeoutMillis`).
- **Health / Readiness:** Evaluated using Drizzle's sql template tag: `await db.execute(sql`SELECT 1`)`.
- **Transactions:** Native nested transactions and savepoints:
  ```ts
  await db.transaction(async (tx) => {
    await tx.insert(users).values({ name: "Bob" });
  });
  ```
- **Migrations:** Generated and executed via Drizzle Kit: `pnpm drizzle-kit generate` and `pnpm drizzle-kit migrate`.

### 4.3 TypeORM Integration (`@rovixjs-internal/db-typeorm`)

TypeORM supports Active Record and Data Mapper patterns.

- **Connection Management:** `dataSource.initialize()` at startup; `dataSource.destroy()` on shutdown.
- **Decorator-Free Entity Architecture:** To respect RovixJS's zero-mandatory-decorator identity, the adapter provides full support for `EntitySchema`:
  ```ts
  import { EntitySchema } from "typeorm";

  export const UserEntity = new EntitySchema({
    name: "User",
    tableName: "users",
    columns: {
      id: { primary: true, type: "int", generated: true },
      name: { type: "varchar" },
      email: { type: "varchar", unique: true },
    },
  });
  ```
  Traditional decorated classes (`@Entity()`) remain supported for teams migrating existing TypeORM entities.
- **Transactions:** `dataSource.transaction(async (manager) => { ... })`.
- **Migrations:** `pnpm typeorm migration:run`.

### 4.4 MikroORM Integration (`@rovixjs-internal/db-mikroorm`)

MikroORM utilizes the Unit of Work and Identity Map patterns.

- **Connection Management:** `const orm = await MikroORM.init(options)` at startup; `await orm.close()` on shutdown.
- **Request Context & Identity Map:** In web applications, MikroORM requires an isolated Identity Map per request to prevent cross-request entity state bleeding. RovixJS middleware easily forks the EntityManager:
  ```ts
  export function mikroOrmRequestContextMiddleware(orm: MikroORM): HttpMiddleware {
    return (context, next) => {
      return RequestContext.create(orm.em, () => next());
    };
  }
  ```
- **Decorator-Free Entity Architecture:** Supports `EntitySchema` alongside decorated classes.
- **Transactions:** `await orm.em.transactional(async (em) => { ... })`.
- **Migrations:** `pnpm mikro-orm migration:up`.

---

## 5. MongoDB Integration Strategy

### 5.1 Mongoose Integration (`@rovixjs-internal/db-mongoose`)

Mongoose is the predominant ODM for MongoDB in Node.js.

- **Eliminating the Global Singleton:**
  Standard Mongoose tutorials rely on `mongoose.connect()`, which mutates a process-wide singleton. In RovixJS, the adapter uses `mongoose.createConnection()` to produce isolated connection instances:
  ```ts
  import mongoose from "mongoose";

  const connection = mongoose.createConnection(options.uri, {
    maxPoolSize: options.maxPoolSize ?? 20,
    minPoolSize: options.minPoolSize ?? 2,
    serverSelectionTimeoutMS: options.serverTimeoutMs ?? 5000,
  });
  await connection.asPromise();
  ```
- **Model Registration & DI:** Models are compiled on the specific connection instance and registered into the DI container using typed tokens:
  ```ts
  const userModelToken = createToken<Model<UserDocument>>("mongoose.model.User");
  const UserModel = connection.model<UserDocument>("User", userSchema);
  ```
- **Transactions:** Multi-document ACID transactions across replica sets:
  ```ts
  const session = await connection.startSession();
  try {
    session.startTransaction();
    await UserModel.create([{ name: "Charlie" }], { session });
    await session.commitTransaction();
  } catch (error) {
    await session.abortTransaction();
    throw error;
  } finally {
    session.endSession();
  }
  ```
- **Health / Readiness:** Ping command via `connection.db.admin().ping()`.

### 5.2 Prisma MongoDB Connector

- Configured using `datasource db { provider = "mongodb", url = env("DATABASE_URL") }`.
- Reuses `@rovixjs-internal/db-prisma`.
- Schemas define `@map("_id") @db.ObjectId`.
- Schema synchronization uses `pnpm prisma db push` (MongoDB does not use relational migration tables).

### 5.3 MikroORM MongoDB Support

- Utilizes `@mikro-orm/mongodb`.
- Reuses `@rovixjs-internal/db-mikroorm`.
- Provides Identity Map and repository patterns over MongoDB collections.

---

## 6. ORM/ODM Compatibility Matrix

The following matrix documents verified database and feature support based on official documentation:

| Technology      |  PostgreSQL   |     MySQL     |    SQLite     |    MongoDB    | Primary Strength                                        | Architectural Consideration in RovixJS                    |
| :-------------- | :-----------: | :-----------: | :-----------: | :-----------: | :------------------------------------------------------ | :-------------------------------------------------------- |
| **Prisma**      | Full (Native) | Full (Native) | Full (Native) | Full (Native) | Generated types, schema migrations, DX                  | Query engine binary footprint; connection pooling in URL  |
| **Drizzle ORM** | Full (Native) | Full (Native) | Full (Native) |      No       | Zero overhead, SQL-like query builder, serverless-ready | Driver pool ownership belongs to adapter; no MongoDB      |
| **TypeORM**     | Full (Native) | Full (Native) | Full (Native) | Experimental  | Data Mapper, Active Record, enterprise legacy           | Support `EntitySchema` to avoid mandatory decorators      |
| **MikroORM**    | Full (Native) | Full (Native) | Full (Native) | Full (Native) | Unit of Work, Identity Map, strong types                | Requires request-scoped `RequestContext` middleware       |
| **Mongoose**    |      No       |      No       |      No       | Full (Native) | Document schemas, validation, aggregation, hooks        | Must use `createConnection()` to prevent global singleton |

---

## 7. Lifecycle & Dependency Injection Integration

### 7.1 Application Lifecycle Flow

Database connections follow the strict six-state lifecycle of RovixJS Core:

```mermaid
sequenceDiagram
    autonumber
    participant App as Application
    participant Config as Configuration
    participant DI as DI Container
    participant ResMgr as Resource Manager
    participant DbAdapter as Database Adapter
    participant Database as Database Server

    App->>Config: Validate & Snapshot Configuration (Redact Secrets)
    App->>DI: Initialize Providers in Topological Order
    DI->>DbAdapter: connect(options)
    DbAdapter->>Database: Establish Connection / Verify Ping
    Database-->>DbAdapter: Connection Ready
    DbAdapter->>ResMgr: registerResource("db:adapter:name", closeHandler)
    DbAdapter-->>DI: Bind Connection / Client to Token

    Note over App,Database: Application Running & Serving HTTP Requests

    App->>ResMgr: Shutdown Signal Initiated
    ResMgr->>DbAdapter: close(signal) [Reverse Order]
    DbAdapter->>Database: Drain Pool & Terminate Connections
    Database-->>DbAdapter: Disconnected
    ResMgr-->>App: All Resources Disposed
```

### 7.2 Functional vs. Class-Based Developer Experience

Both paradigms receive first-class access to database clients without decorators:

#### Functional Feature Example

```ts
import { defineFeature } from "@rovixjs-internal/core";
import { getDatabaseToken } from "@rovixjs-internal/database";
import type { PrismaClient } from "@prisma/client";

export interface UsersContext {
  readonly db: PrismaClient;
}

export const usersFeature = defineFeature<UsersContext>({
  name: "users",
  context: (container) => ({
    db: container.get(getDatabaseToken<PrismaClient>("default")),
  }),
  routes: {
    routes: {
      "GET /users": async (ctx) => {
        const users = await ctx.context.db.user.findMany();
        return { statusCode: 200, body: JSON.stringify(users) };
      },
    },
  },
});
```

#### Class-Based Controller & Service Example

```ts
import { getDatabaseToken } from "@rovixjs-internal/database";
import type { PrismaClient } from "@prisma/client";

export const DbToken = getDatabaseToken<PrismaClient>("default");

export class UsersRepository {
  static readonly inject = [DbToken] as const;
  constructor(private readonly db: PrismaClient) {}

  async findAll() {
    return this.db.user.findMany();
  }
}

export class UsersController {
  static readonly inject = [UsersRepository] as const;
  constructor(private readonly usersRepo: UsersRepository) {}

  async listUsers() {
    const users = await this.usersRepo.findAll();
    return { statusCode: 200, body: JSON.stringify(users) };
  }
}
```

---

## 8. CLI Integration Strategy (`create-rovix`)

When generating a project via the official interactive or non-interactive CLI:

1. **Option Selection:**
   - Prompts the user:
     - SQL: `Prisma`, `Drizzle`, `TypeORM`, `MikroORM`, or `None`.
     - NoSQL: `Mongoose`, `Prisma (MongoDB)`, or `None`.
     - Target Database Driver: `PostgreSQL` (default), `MySQL`, `SQLite`, or `MongoDB`.
2. **Selective Dependency Installation:**
   - Installs **only** the selected adapter and driver. (e.g. For Drizzle + PostgreSQL: `@rovixjs-internal/db-drizzle`, `drizzle-orm`, `pg`, `@types/pg`).
   - Zero unnecessary packages are added to `package.json`.
3. **Environment & Configuration Templates:**
   - Generates `.env.example` with connection URL template:
     - PostgreSQL: `DATABASE_URL=postgresql://user:password@localhost:5432/dbname?schema=public`
     - MongoDB: `MONGODB_URI=mongodb://localhost:27017/dbname`
   - Configures secret redaction in configuration schema (`["database.url"]`).
4. **Standard Package Scripts (No Proprietary Wrappers):**
   - The CLI writes standard scripts to `package.json`:
     - Prisma: `"db:migrate": "prisma migrate dev"`, `"db:generate": "prisma generate"`
     - Drizzle: `"db:generate": "drizzle-kit generate"`, `"db:migrate": "drizzle-kit migrate"`
     - TypeORM: `"db:migrate": "typeorm migration:run"`
     - MikroORM: `"db:migrate": "mikro-orm migration:up"`
   - Adheres strictly to the rule: _No proprietary `rovix dev`, `rovix build`, or `rovix start` commands._

---

## 9. Performance & Security Considerations

### 9.1 Performance

- **Lazy vs. Eager Initialization:** Connection verification occurs during startup (`application.initialize()`). Failed connections fail fast before HTTP ports open.
- **Connection Pool Sizing:**
  - Multi-process deployments (clustering or container replicas) multiply total connection pool usage.
  - Recommended pool size formula:
    $$\text{Max Connections Per Node} = \left\lfloor \frac{\text{Database Max Connections} \times 0.8}{\text{Total Node Instances}} \right\rfloor$$
- **Request Scoped Memory Overhead:** For ORMs requiring Identity Maps (e.g. MikroORM), the forked EntityManager is destroyed at request termination to prevent memory growth.

### 9.2 Security

- **Credential Redaction:** Connection URIs, passwords, and tokens must never appear in logs or client-facing RFC 7807 responses.
- **SQL Injection Boundaries:**
  - _Explicit Boundary Statement:_ Framework input validation validates schema conformance (types, lengths, regex). It does **NOT** prevent SQL injection on its own.
  - SQL injection prevention requires parameterized queries, prepared statements, or ORM query builder APIs. Developers must never construct raw SQL queries via string concatenation.
- **TLS / SSL by Default:** Production configuration templates mandate SSL modes (`sslmode=require` or `ssl: true`) for remote connections.

---

## 10. Testing Strategy

1. **Unit Tests (Mock Adapters):**
   - Test adapter lifecycle (`connect`, `close`, `ping`) using in-memory mock adapters without requiring a running database server.
   - Verify reverse-order resource disposal on shutdown.
   - Verify initialization failure rollback.
   - Verify multi-connection token resolution.
2. **Integration Tests (Real Database Sockets):**
   - Use testcontainers or local PostgreSQL / MongoDB instances in CI.
   - Verify real connection acquisition, query execution, interactive transaction rollback, and connection pool draining.
3. **DX Parity Tests:**
   - Verify that functional features and class controllers resolve the same database client and achieve identical query outcomes.

---

## 11. Implementation Sequence (Phase 08.1 Onward)

The database integration roadmap is executed in structured, progressive phases:

```mermaid
flowchart LR
    P08_0["Phase 08.0: Architecture Design (Current)"] --> P08_1["Phase 08.1: Database Core Contracts (@rovixjs-internal/database)"]
    P08_1 --> P08_2["Phase 08.2: Prisma Adapter (@rovixjs-internal/db-prisma)"]
    P08_1 --> P08_3["Phase 08.3: Drizzle Adapter (@rovixjs-internal/db-drizzle)"]
    P08_2 & P08_3 --> P08_4["Phase 08.4: Mongoose Adapter (@rovixjs-internal/db-mongoose)"]
    P08_4 --> P08_5["Phase 08.5: TypeORM Adapter (@rovixjs-internal/db-typeorm)"]
    P08_5 --> P08_6["Phase 08.6: MikroORM Adapter (@rovixjs-internal/db-mikroorm)"]

    classDef done fill:#e8f5e9,stroke:#388e3c,stroke-width:2px;
    classDef next fill:#fff3e0,stroke:#f57c00,stroke-width:2px;
    classDef future fill:#f5f5f5,stroke:#9e9e9e,stroke-width:1px;

    class P08_0 done;
    class P08_1,P08_2,P08_3 next;
    class P08_4,P08_5,P08_6 future;
```

1. **Phase 08.1:** Core Database Contracts (`@rovixjs-internal/database`):
   - Interfaces (`DatabaseAdapter`, `DatabaseConnection`, `DatabaseHealthCheck`).
   - Token creation (`getDatabaseToken`).
   - Feature registration helpers.
2. **Phase 08.2:** Prisma Adapter (`@rovixjs-internal/db-prisma`):
   - Complete PostgreSQL integration, lifecycle hooks, ping diagnostics, and testing suite.
3. **Phase 08.3:** Drizzle ORM Adapter (`@rovixjs-internal/db-drizzle`):
   - PostgreSQL (`pg` / `postgres.js`) integration, transaction helper, and testing suite.
4. **Phase 08.4:** Mongoose Adapter (`@rovixjs-internal/db-mongoose`):
   - Isolated `createConnection()` integration, model DI registration, and testing suite.
5. **Phase 08.5:** TypeORM Adapter (`@rovixjs-internal/db-typeorm`):
   - `DataSource` lifecycle, `EntitySchema` support, and testing suite.
6. **Phase 08.6:** MikroORM Adapter (`@rovixjs-internal/db-mikroorm`):
   - SQL and MongoDB driver integration, `RequestContext` middleware, and testing suite.

---

## 12. Risks, Trade-offs & Unresolved Decisions

### Trade-offs Evaluated

- **Trade-off A: Native ORM Exposure vs. Universal Repository:**
  - _Choice:_ Native ORM exposure (ADR-017).
  - _Rationale:_ Eliminates leaky abstractions and enables 100% type safety and documentation parity with upstream ORM ecosystems.
- **Trade-off B: Single Database Package vs. Adapter Monorepo Packages:**
  - _Choice:_ Dedicated adapter packages (`db-prisma`, `db-drizzle`, etc.).
  - _Rationale:_ Keeps application install sizes minimal and avoids pulling unneeded heavy database drivers or binary query engines.

### Decisions Requiring Owner Approval

1. **Naming Convention for Database Packages:**
   - Proposal: `@rovixjs-internal/database`, `@rovixjs-internal/db-prisma`, `@rovixjs-internal/db-drizzle`, etc.
   - Alternative: `@rovixjs-internal/database-core`, `@rovixjs-internal/database-prisma`, etc.
   - _Recommendation:_ `@rovixjs-internal/database` for the contract package, and `@rovixjs-internal/db-<name>` for adapter packages.
2. **Initial Database Target Delivery Order:**
   - _Recommendation:_ Phase 08.1 (Contracts) -> Phase 08.2 (Prisma + PostgreSQL) -> Phase 08.3 (Drizzle + PostgreSQL) -> Phase 08.4 (Mongoose + MongoDB).
3. **Transaction Context Propagation Pattern:**
   - _Recommendation:_ Use native ORM transaction callbacks (`prisma.$transaction(async (tx) => ...)`, `db.transaction(async (tx) => ...)`) by default, with an optional `AsyncLocalStorage`-based transaction context helper in `@rovixjs-internal/database` for deep service stacks.
