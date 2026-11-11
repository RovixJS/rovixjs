# Drizzle ORM Adapter for RovixJS

`@rovixjs-internal/db-drizzle` provides official Drizzle ORM integration for RovixJS applications, featuring native database and query builder exposure without universal query facades, automatic lifecycle management, reverse topological resource cleanup, multi-database support, and full functional/class-based developer experience parity.

## Responsibilities

1. **Native Client Exposure**: Exposes the Drizzle database instance directly with full TypeScript autocomplete, schema inference, table definitions, relational queries (`db.query.*`), and native `transaction()` APIs.
2. **Driver Agnostic**: Works with any supported Drizzle database driver, including PostgreSQL (`pg`, `postgres-js`, `@neondatabase/serverless`), MySQL (`mysql2`), and SQLite (`better-sqlite3`, `@libsql/client`).
3. **Lifecycle Management**: Automatically detects and closes underlying connection pools (`pool.end()`, `client.close()`, or custom `close` handlers) on application shutdown under the configured shutdown deadline.
4. **Multi-Database Support**: Supports independent named database instances (e.g. `default`, `analytics`, `reporting`) with distinct branded DI tokens and isolated pools.
5. **Health Diagnostics**: Explicit health checking using lightweight queries (`SELECT 1`) or driver queries with latency measurements and credential redaction.
6. **Optional Connection Resilience**: Supports `optional: true` for secondary/optional databases, preventing startup failure while raising actionable errors upon client access.
7. **Zero Decorators**: Works seamlessly with functional features (`ctx.context.db`) and class constructors (`static readonly inject = [getDrizzleToken()]`).

## Quick Start

### 1. Installation

Install Drizzle ORM and your preferred database driver (for example, `pg` and its type definitions for PostgreSQL):

```sh
pnpm add drizzle-orm pg
pnpm add -D drizzle-kit @types/pg
```

### 2. Schema Definition

Define your database schema (for example, in `src/db/schema.ts`):

```ts
import { pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

export const users = pgTable("users", {
  id: uuid("id").defaultRandom().primaryKey(),
  email: text("email").notNull().unique(),
  name: text("name"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
```

### 3. Functional Application Example

```ts
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { createApplication, defineFeature } from "@rovixjs-internal/core";
import { createDrizzleFeature, getDrizzleClient } from "@rovixjs-internal/db-drizzle";
import * as schema from "./db/schema.js";

const { Pool } = pg;
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

const db = drizzle(pool, { schema });

// Register the Drizzle feature
const dbFeature = createDrizzleFeature({
  db: { db, client: pool },
  name: "default",
});

type AppDb = typeof db;

interface UsersContext {
  readonly db: AppDb;
}

const usersFeature = defineFeature<UsersContext>({
  name: "users",
  context: (container) => ({
    db: getDrizzleClient<AppDb>(container),
  }),
  routes: {
    routes: {
      "GET /users": async (ctx) => {
        const allUsers = await ctx.context.db.query.users.findMany();
        return { statusCode: 200, body: JSON.stringify(allUsers) };
      },
      "POST /users": async (ctx) => {
        const body = (ctx as { body: { email: string; name?: string } }).body;
        const [created] = await ctx.context.db.insert(schema.users).values(body).returning();
        return { statusCode: 201, body: JSON.stringify(created) };
      },
    },
  },
});

const app = createApplication({
  configuration: { input: {}, validate: (x) => x },
  features: [dbFeature, usersFeature],
});

await app.initialize();
```

### 4. Class-Based Controller & Service Example

```ts
import { getDrizzleToken } from "@rovixjs-internal/db-drizzle";
import { users, type User } from "./db/schema.js";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type * as schema from "./db/schema.js";

type Database = NodePgDatabase<typeof schema>;

const DbToken = getDrizzleToken<Database>("default");

export class UsersRepository {
  static readonly inject = [DbToken] as const;
  constructor(private readonly db: Database) {}

  async findAll(): Promise<readonly User[]> {
    return this.db.select().from(users);
  }
}

export class UsersController {
  static readonly inject = [UsersRepository] as const;
  constructor(private readonly repo: UsersRepository) {}

  async list() {
    const data = await this.repo.findAll();
    return { statusCode: 200, body: JSON.stringify(data) };
  }
}
```

### 5. Multi-Database Setup

```ts
import { createDrizzleFeature, getDrizzleToken } from "@rovixjs-internal/db-drizzle";

const primaryFeature = createDrizzleFeature({
  db: primaryDb,
  name: "primary",
});

const analyticsFeature = createDrizzleFeature({
  db: analyticsDb,
  name: "analytics",
  optional: true, // Application starts even if analytics database is down
});

export class AnalyticsService {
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

### 6. Transactions

Drizzle transactions are natively supported:

```ts
await db.transaction(async (tx) => {
  await tx.insert(users).values({ email: "alice@example.com", name: "Alice" });
  await tx.insert(auditLogs).values({ action: "USER_CREATED" });
});
```

### 7. Migrations with Drizzle Kit

RovixJS embraces native Drizzle Kit conventions rather than synthetic migration wrappers:

```ts
// drizzle.config.ts
import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.DATABASE_URL!,
  },
});
```

Generate and run migrations:

```sh
pnpm drizzle-kit generate
pnpm drizzle-kit migrate
```
