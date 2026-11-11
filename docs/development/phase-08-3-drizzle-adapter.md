# Phase 08.3 Official Drizzle ORM Adapter

Status: Implemented and locally validated  
Date: 2026-11-11  
Authority: `ROVIXJS_MASTER_SPEC.md` (`DATA-001`, `DATA-002`, `DATA-005`), `docs/architecture/DECISIONS.md` (`ADR-017`, `ADR-031`), `docs/architecture/adr/adr-031-phase-08-database-integration-architecture.md`, `docs/architecture/phase-08-database-integration-design.md`.

## Scope

Phase 08.3 delivers the official Drizzle ORM adapter package `@rovixjs-internal/db-drizzle`. It provides idiomatic, high-performance integration between RovixJS applications and Drizzle ORM, preserving full native Drizzle query builder capabilities, complete TypeScript schema inference, driver-agnostic flexibility, zero decorators, zero runtime reflection, and strict core isolation.

The adapter adheres strictly to RovixJS ADR-017 and ADR-031: it exposes the native Drizzle database instance directly into the DI container and route contexts without inventing universal query facades, synthetic repository layers, or active-record abstractions.

## Requirement Checklist

| Area                        | Implementation                                                                                                                                                                           | Verification                                                            |
| :-------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------- |
| **Drizzle Adapter**         | `createDrizzleAdapter<TDatabase>` implementing `DatabaseAdapter<TDatabase, DrizzleConnectionOptions>` with automated readiness and driver pool cleanup.                                  | Lifecycle tests in `tests/db-drizzle-core.test.ts`.                     |
| **Driver Agnostic**         | Decoupled from specific database drivers. Accommodates PostgreSQL (`pg`, `postgres`, `@neondatabase/serverless`), MySQL (`mysql2`), and SQLite (`better-sqlite3`).                       | Driver descriptor and factory tests in unit and integration suites.     |
| **No Query Facades**        | Reaffirms ADR-017; native Drizzle query builders (`db.select()`, `db.query[table].findMany()`, `db.insert()`, etc.) exposed intact with zero type-stripping or artificial abstractions.  | Type-safe querying and transaction tests in integration suite.          |
| **Client Sources**          | Supports pre-instantiated Drizzle database instance, descriptor `{ db, client?, close? }`, or synchronous/asynchronous factory function.                                                 | Client source resolution tests in `tests/db-drizzle-core.test.ts`.      |
| **Pool Cleanup Detection**  | Automatically detects and invokes underlying driver teardown: `close` callback, `client.end()`, `client.close()`, `client.destroy()`, or `db.$client?.end/close/destroy()`.              | Driver shutdown tests for `pg`, `better-sqlite3`, and custom drivers.   |
| **Tokens & Multi-Instance** | Deterministic branded tokens via `getDrizzleToken<TDatabase>(name)` and `getDrizzleConnectionToken<TDatabase>(name)` delegating to core database tokens.                                 | Multi-instance isolation tests across `"primary"` and `"analytics"`.    |
| **Lifecycle Integration**   | Full integration with RovixJS Core lifecycle and `ResourceManager`. Graceful driver pool disposal under configured deadline with in-flight cancellation via `raceWithSignal`.            | Application shutdown and resource disposal tests.                       |
| **Optional Failure Safety** | `optional: true` allows application startup when database is unreachable. Injecting client returns an actionable proxy throwing `DatabaseConnectionError` upon property or query access. | `tests/db-drizzle-integration.test.ts` optional failure tests.          |
| **Thenable Proxy Safety**   | Proxy traps for `then`, `catch`, and `finally` return `undefined`, preventing JavaScript async Promise resolution from triggering premature unhandled rejections.                        | Verified in optional client async resolution test suite.                |
| **Transactions**            | Native support for interactive Drizzle transactions (`db.transaction(async (tx) => ...)`) preserving dialect transaction context.                                                        | Transaction execution tests in `tests/db-drizzle-integration.test.ts`.  |
| **Health Checks**           | Automated health check ping using `db.execute("SELECT 1")` or raw driver query fallback with millisecond latency measurement and signal abort propagation.                               | Health check ping and timeout tests in `tests/db-drizzle-core.test.ts`. |
| **Secret Redaction**        | Connection URLs, credentials, and query tokens in factory errors and health check failures are sanitized before surfacing to diagnostics or client logs.                                 | Credential redaction tests in `tests/db-drizzle-core.test.ts`.          |
| **Functional & Class DX**   | Equal first-class developer experience: functional features resolve client via `getDrizzleClient(container)`, class controllers inject via `static readonly inject`.                     | Functional route tests and class-based controller tests.                |
| **Core Isolation**          | `@rovixjs-internal/core` imports neither `@rovixjs-internal/db-drizzle` nor `drizzle-orm`. Peer dependency `drizzle-orm: ">=0.30.0"` is optional and decoupled.                          | Workspace foundation, ESM consumer, and packed package validation.      |

## Public API

### 1. Adapter Creation

```ts
import { createDrizzleAdapter } from "@rovixjs-internal/db-drizzle";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema.js";

// Option A: Direct instance
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const db = drizzle(pool, { schema });
const adapter = createDrizzleAdapter({ db });

// Option B: Descriptor with explicit driver pool close tracking
const customAdapter = createDrizzleAdapter({
  db: {
    db,
    client: pool,
    close: async () => {
      await pool.end();
    },
  },
});

// Option C: Factory function for lazy or async driver connection
const factoryAdapter = createDrizzleAdapter({
  db: async () => {
    const clientPool = new Pool({ connectionString: process.env.DATABASE_URL });
    return {
      db: drizzle(clientPool, { schema }),
      client: clientPool,
    };
  },
});
```

### 2. Feature Registration

```ts
import { createApplication } from "@rovixjs-internal/core";
import { createDrizzleFeature } from "@rovixjs-internal/db-drizzle";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema.js";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const db = drizzle(pool, { schema });

const drizzleFeature = createDrizzleFeature({
  db: { db, client: pool },
  name: "default",
  options: {
    connectTimeoutMs: 5000,
  },
});

const app = createApplication({
  features: [drizzleFeature],
});
```

### 3. Functional Route & Feature Usage

```ts
import { defineFeature } from "@rovixjs-internal/core";
import { getDrizzleClient } from "@rovixjs-internal/db-drizzle";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import * as schema from "./schema.js";

type AppDatabase = NodePgDatabase<typeof schema>;

interface UsersContext {
  readonly db: AppDatabase;
}

export const userFeature = defineFeature<UsersContext>({
  name: "users",
  context: (container) => ({
    db: getDrizzleClient<AppDatabase>(container),
  }),
  routes: {
    routes: {
      "GET /users": async (ctx) => {
        const users = await ctx.context.db.query.users.findMany();
        return { statusCode: 200, body: JSON.stringify(users) };
      },
    },
  },
});
```

### 4. Class-Based Controller & Service Usage

```ts
import { getDrizzleToken } from "@rovixjs-internal/db-drizzle";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import * as schema from "./schema.js";

type AppDatabase = NodePgDatabase<typeof schema>;

export class UserService {
  static readonly inject = [getDrizzleToken<AppDatabase>()] as const;

  constructor(private readonly db: AppDatabase) {}

  async listUsers() {
    return this.db.query.users.findMany();
  }
}
```

### 5. Multi-Database Architecture

```ts
import { createDrizzleFeature, getDrizzleToken } from "@rovixjs-internal/db-drizzle";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as pgSchema from "./pg-schema.js";
import * as sqliteSchema from "./sqlite-schema.js";

type PrimaryDb = NodePgDatabase<typeof pgSchema>;
type AnalyticsDb = BetterSQLite3Database<typeof sqliteSchema>;

const primaryFeature = createDrizzleFeature({
  db: { db: primaryDb, client: pgPool },
  name: "primary",
});

const analyticsFeature = createDrizzleFeature({
  db: { db: analyticsDb, client: sqliteClient },
  name: "analytics",
  optional: true, // Non-blocking if analytics database is unreachable
});

export class ReportService {
  static readonly inject = [
    getDrizzleToken<PrimaryDb>("primary"),
    getDrizzleToken<AnalyticsDb>("analytics"),
  ] as const;

  constructor(
    private readonly primary: PrimaryDb,
    private readonly analytics: AnalyticsDb,
  ) {}
}
```

## Supported Drivers

The adapter's driver-agnostic design accommodates all standard Drizzle drivers:

1. **PostgreSQL**:
   - `pg` (`NodePgDatabase` via `Pool` or `Client`).
   - `postgres` (`postgres-js` via `Sql`).
   - `@neondatabase/serverless` (Neon HTTP / WebSocket driver).
2. **MySQL**:
   - `mysql2` (`MySql2Database` via `Pool` or `Connection`).
3. **SQLite**:
   - `better-sqlite3` (`BetterSQLite3Database` via `Database`).
   - `bun:sqlite` (in compatible runtimes).

Teardown is automatically resolved:

- `client.end()` (e.g. `pg`, `mysql2`, `postgres-js`);
- `client.close()` (e.g. `better-sqlite3`);
- `client.destroy()` (e.g. connection pools);
- User-supplied `close: () => Promise<void>` callback.

## Verification Summary

The implementation was validated using the root scripts:

```sh
pnpm format:check       # Clean (All matched files use Prettier code style)
pnpm lint               # Clean (eslint . --max-warnings 0 passed with 0 errors/warnings)
pnpm typecheck          # Clean (tsc -b passes across all 9 packages and tests)
pnpm build              # Clean (all workspace packages build successfully)
pnpm test               # Clean (23 test files, 282 tests passed, high V8 coverage)
pnpm validate:packages  # Clean (9 packed tarballs validated in isolated ESM consumer)
pnpm validate:workspace # Clean (9 private workspace packages verified)
pnpm validate           # Clean (full quality gate passed)
git diff --check        # Clean (no whitespace or git diff errors)
```
