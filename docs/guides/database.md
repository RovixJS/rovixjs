# Database Integration Architecture (`ADR-017`)

## 1. Introduction

Many frameworks force applications through synthetic repository base classes or leaky ORM query wrappers. **RovixJS** explicitly prohibits that pattern (`ADR-017`). Instead, RovixJS manages **connection lifecycle, DI registration, startup rollback, health checks, secret redaction, and reverse shutdown**—while handing your route handlers and services the **native Prisma, Drizzle, or Mongoose clients directly**.

Current implemented packages:

- `@rovixjs-internal/database` — Adapter-agnostic contracts, registry, health checks, redaction, and test mock adapter (zero runtime dependencies).
- `@rovixjs-internal/db-drizzle` — Drizzle client & driver pool lifecycle adapter (`peerDependency: drizzle-orm`).
- `@rovixjs-internal/db-prisma` — Prisma client lifecycle adapter (`peerDependency: @prisma/client`).
- `@rovixjs-internal/db-mongoose` — Isolated Mongoose `createConnection()` & model adapter (`peerDependency: mongoose`).

> [!NOTE]
> **Implementation Scope**: Historical Phase 08 design notes mention `typeorm` and `mikroorm` concepts; only the Drizzle, Prisma, and Mongoose adapters listed above exist in the framework today.

---

## 2. Core Concepts

### 2.1 Native Client Ownership (`ADR-017`)

Each database feature binds two singleton providers:

1. **Connection wrapper token** (`getDatabaseConnectionToken(name)`): Exposes `DatabaseConnection<TClient>` (`kind`, `name`, `state`, `client`, `ping(signal?)`, `close(signal?)`) and handles `dispose` cleanup during `app.shutdown()`.
2. **Native client token** (`getDatabaseToken(name)` / adapter token helpers): Resolves `connection.client` directly so services inject the real Prisma, Drizzle, or Mongoose instance via `static readonly inject`.

### 2.2 Required vs. Optional Startup (`optional: true`)

- By default (`optional: false`), if `adapter.connect(...)` fails at initialization, RovixJS throws `DatabaseInitializationError` (with redacted credentials) and rolls back the application before opening HTTP sockets.
- Setting `optional: true` instructs RovixJS to wrap the failure in `createUnavailableConnection()`, letting the server boot degraded while `ping()` reports `{ status: "unavailable" }`.

---

## 3. Quick Start (Zero-Dependency Runnable Mock Adapter)

Because `@rovixjs-internal/database` ships `createMockDatabaseAdapter`, you can run and verify the complete lifecycle, query logging, health checks, and shutdown locally without provisioning PostgreSQL or MongoDB first.

**File:** `src/database-quickstart.ts`

```ts
import {
  createDatabaseFeature,
  createMockDatabaseAdapter,
  getDatabaseConnectionToken,
  getDatabaseToken,
  type DatabaseConnection,
  type MockDatabaseClient,
} from "@rovixjs-internal/database";
import { defineFeature, type FeatureHandlerContext } from "@rovixjs-internal/core";
import { createApplication, type NodeHttpRequest, type RouteContext } from "@rovixjs-internal/node";

const mockAdapter = createMockDatabaseAdapter({ name: "primary" });

interface NotesContext {
  readonly connection: DatabaseConnection<MockDatabaseClient>;
  readonly db: MockDatabaseClient;
}

const dbToken = getDatabaseToken<MockDatabaseClient>("primary");
const connToken = getDatabaseConnectionToken<MockDatabaseClient>("primary");

const databaseFeature = createDatabaseFeature({
  adapter: mockAdapter,
  name: "primary",
  options: { url: "postgres://user:supersecret@localhost:5432/notes" },
});

const appFeature = defineFeature<NotesContext>({
  name: "notes",
  dependencies: [databaseFeature],
  context: (c) => ({
    connection: c.get(connToken),
    db: c.get(dbToken),
  }),
  routes: {
    routes: {
      "GET /db-health": async (
        ctx: FeatureHandlerContext<NotesContext, RouteContext<NodeHttpRequest>>,
      ) => {
        const health = await ctx.context.connection.ping();
        const result = await ctx.context.db.query("SELECT 1");
        return ctx.json({ health, rowCount: result.rowCount });
      },
    },
  },
});

const app = createApplication({ features: [databaseFeature, appFeature] });
const addr = await app.listen(0, "127.0.0.1");

const res = await fetch(`http://${addr.host}:${String(addr.port)}/db-health`);
console.log("Response:", res.status, await res.json());

await app.shutdown();
console.log("Connect calls:", mockAdapter.connectCalls, "Close calls:", mockAdapter.closeCalls);
```

---

## 4. Function & Class Reference

### `@rovixjs-internal/database` Core APIs

- **`getDatabaseToken<T>(name = "default")`** / **`getDatabaseConnectionToken<T>(name = "default")`** / **`createDatabaseToken<T>(name)`**: Return cached or distinct branded DI `Token` instances after normalizing `name` (`normalizeConnectionName`).
- **`createDatabaseFeature(options)`** _(alias `defineDatabaseFeature`)_: Creates a global-by-default `FeatureDefinition` registering both connection disposal lifecycle and native client extraction (`optional?: boolean`).
- **`createDatabaseHealthCheck(connection)`** & **`createDatabaseHealthChecker(connections)`**: Aggregate readiness probes across one or multiple connections (`check(name?, signal?)` and `checkAll(signal?)` returning `"healthy" | "degraded" | "unhealthy"`).
- **`redactDatabaseSecrets(text)`**, **`redactDatabaseUrl(url)`**, **`redactDatabaseError(error)`**: Strip credentials from `postgres://user:pass@host/db` URIs, passwords, and bearer strings before logging.
- **`createMockDatabaseAdapter(options?)`**: Configurable test double tracking `connectCalls`, `closeCalls`, `pingCalls`, `recordedQueries`, and failure injection (`shouldFailConnect`, `shouldFailPing`, `connectError`).

### Class: `DatabaseRegistry` (`createDatabaseRegistry`)

Centralizes multi-database setup (`primary` PostgreSQL + `analytics` MongoDB, etc.) and converts all registered adapters into one coordinated `FeatureDefinition`.

- `.register(registration)`: Adds a named `{ adapter, options, token?, connectionToken?, optional? }` entry (`DatabaseDuplicateConnectionError` on collision).
- `.has(name)` / `.get(name)` / `.getNames()` / `.clear()`
- `.toFeature(options?)`: Compiles all entries into a single lifecycle-managed DI feature.

### Adapter Packages Reference

| Adapter      | Package                         | Key Exports                                                                                                                                                                                                                                                                  |
| :----------- | :------------------------------ | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Drizzle**  | `@rovixjs-internal/db-drizzle`  | `createDrizzleAdapter`, `createDrizzleFeature` (`defineDrizzleFeature`), `getDrizzleToken`, `getDrizzleConnectionToken`, `getDrizzleClient`, `isDrizzleClientAvailable`                                                                                                      |
| **Prisma**   | `@rovixjs-internal/db-prisma`   | `createPrismaAdapter`, `createPrismaFeature` (`definePrismaFeature`), `getPrismaToken`, `getPrismaConnectionToken`, `getPrismaClient`, `isPrismaClientAvailable`                                                                                                             |
| **Mongoose** | `@rovixjs-internal/db-mongoose` | `createMongooseAdapter`, `createMongooseFeature` (`defineMongooseFeature`), `registerMongooseModel`, `registerMongooseModels`, `getMongooseToken`, `getMongooseModelToken`, `getMongooseClient`, `getMongooseModel`, `isMongooseClientAvailable`, `isMongooseModelAvailable` |

---

## 5. ORM-Specific Production Patterns (External Prerequisites Required)

> [!NOTE]
> **Prerequisites**: The three examples below require installing their respective peer packages (`drizzle-orm`, `@prisma/client`, or `mongoose` plus database drivers) and connecting a running database server. See the individual adapter READMEs for full runnable setups.

### 5.1 Drizzle (`@rovixjs-internal/db-drizzle`)

Pass a descriptor returning `{ db, close }` from your SQL pool driver so `app.shutdown()` automatically closes underlying `pg` / `mysql2` / `better-sqlite3` sockets:

```ts
import { createDrizzleFeature, getDrizzleToken } from "@rovixjs-internal/db-drizzle";
// Requires: drizzle-orm + pg
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";

export const DB_TOKEN = getDrizzleToken<ReturnType<typeof drizzle>>("default");

export const drizzleFeature = createDrizzleFeature({
  name: "default",
  db: (opts) => {
    const pool = new Pool({ connectionString: opts?.datasourceUrl });
    const db = drizzle(pool);
    return {
      db,
      close: () => pool.end(),
    };
  },
  options: { datasourceUrl: process.env["DATABASE_URL"] },
});
```

### 5.2 Prisma (`@rovixjs-internal/db-prisma`)

```ts
import { PrismaClient } from "@prisma/client";
import { createPrismaFeature, getPrismaToken } from "@rovixjs-internal/db-prisma";

export const PRISMA_TOKEN = getPrismaToken<PrismaClient>("default");

export const prismaFeature = createPrismaFeature({
  client: () => new PrismaClient(),
  name: "default",
});
```

### 5.3 Mongoose (`@rovixjs-internal/db-mongoose`)

Uses isolated `mongoose.createConnection()` instances rather than mutating global `mongoose.connection`:

```ts
import mongoose, { Schema } from "mongoose";
import { createMongooseFeature, getMongooseModelToken } from "@rovixjs-internal/db-mongoose";

const NoteSchema = new Schema({ title: { type: String, required: true } });
export const NOTE_MODEL_TOKEN = getMongooseModelToken("Note", "default");

export const mongoFeature = createMongooseFeature({
  connection: (opts) => mongoose.createConnection(opts?.uri ?? "mongodb://127.0.0.1:27017/rovix"),
  models: [{ name: "Note", schema: NoteSchema }],
  name: "default",
});
```

---

## 6. Hands-on Practice

### Exercise 1 (Beginner): Redact Connection Strings in Diagnostics

- **Objective**: Verify `redactDatabaseUrl` and `redactDatabaseSecrets` hide passwords before logging.
- **Requirements**: Pass `"postgresql://appuser:s3cr3tPass@db.internal:5432/prod"` and `"Error: failed auth password=topsecret token=abc"` through both helpers and print the sanitized strings.

### Exercise 2 (Intermediate): Aggregate Multi-Connection Health Checker

- **Objective**: Monitor `"primary"` (healthy) and `"analytics"` (optional failed -> `"unavailable"`) using `createDatabaseRegistry` + `createDatabaseHealthChecker`.
- **Requirements**: Register two `createMockDatabaseAdapter` instances in a `DatabaseRegistry` (`analytics` with `shouldFailConnect: true`, `optional: true`), boot Core `createApplication`, run `checkAll()`, and assert aggregate `status === "degraded"`.

<details>
<summary>Solutions for Exercises 1 and 2</summary>

**Solution 1 (`src/exercises/ex1-redact-db.ts`):**

```ts
import { redactDatabaseSecrets, redactDatabaseUrl } from "@rovixjs-internal/database";

console.log(redactDatabaseUrl("postgresql://appuser:s3cr3tPass@db.internal:5432/prod"));
console.log(redactDatabaseSecrets("Error: failed auth password=topsecret token=abc"));
```

**Solution 2 (`src/exercises/ex2-multi-health.ts`):**

```ts
import { createApplication } from "@rovixjs-internal/core";
import {
  createDatabaseHealthChecker,
  createDatabaseRegistry,
  createMockDatabaseAdapter,
  getDatabaseConnectionToken,
} from "@rovixjs-internal/database";

const registry = createDatabaseRegistry()
  .register({
    name: "primary",
    adapter: createMockDatabaseAdapter({ name: "primary" }),
    options: {},
  })
  .register({
    name: "analytics",
    adapter: createMockDatabaseAdapter({ name: "analytics", shouldFailConnect: true }),
    options: { optional: true },
  });

const app = createApplication({
  configuration: { input: {}, validate: (v) => v },
  features: [registry.toFeature()],
});

await app.initialize();
const checker = createDatabaseHealthChecker([
  app.container!.get(getDatabaseConnectionToken("primary")),
  app.container!.get(getDatabaseConnectionToken("analytics")),
]);

const summary = await checker.checkAll();
console.log("Aggregate status:", summary.status, "Healthy:", summary.healthyConnections); // "degraded", 1
await app.shutdown();
```

</details>

---

## 7. Mini Project Tutorial: Persistent Notes API

### 1. Project Objective

Build a constructor-injected `NotesRepository` + HTTP API backed by `@rovixjs-internal/database` (`DatabaseRegistry`, `createDatabaseHealthChecker`, `createMockDatabaseAdapter`), demonstrating clean shutdown and health reporting.

### 2. Complete Source Code

**File:** `src/notes.feature.ts`

```ts
import {
  createToken,
  defineFeature,
  defineProvider,
  type FeatureHandlerContext,
  type ProviderDefinition,
} from "@rovixjs-internal/core";
import {
  createDatabaseHealthChecker,
  getDatabaseConnectionToken,
  getDatabaseToken,
  type DatabaseConnection,
  type MockDatabaseClient,
} from "@rovixjs-internal/database";
import {
  BadRequestError,
  NotFoundError,
  readJsonBody,
  type NodeHttpRequest,
  type RouteContext,
} from "@rovixjs-internal/node";

export interface NoteRecord {
  readonly id: string;
  readonly title: string;
}

export class NotesService {
  static readonly inject = [getDatabaseToken<MockDatabaseClient>("notes")] as const;
  readonly #notes = new Map<string, NoteRecord>();
  private readonly db: MockDatabaseClient;

  constructor(db: MockDatabaseClient) {
    this.db = db;
  }

  async list(): Promise<readonly NoteRecord[]> {
    await this.db.query("SELECT id, title FROM notes");
    return Array.from(this.#notes.values());
  }

  async create(title: string): Promise<NoteRecord> {
    await this.db.query("INSERT INTO notes (title) VALUES ($1)");
    const note: NoteRecord = { id: `note-${String(this.#notes.size + 1)}`, title };
    this.#notes.set(note.id, note);
    return note;
  }

  async findById(id: string): Promise<NoteRecord> {
    await this.db.query("SELECT id, title FROM notes WHERE id = $1");
    const found = this.#notes.get(id);
    if (found === undefined) {
      throw new NotFoundError(`Note "${id}" was not found.`);
    }
    return found;
  }
}

export const NOTES_SERVICE_TOKEN = createToken<NotesService>("NotesService");

interface NotesContext {
  readonly connection: DatabaseConnection<MockDatabaseClient>;
  readonly notes: NotesService;
}

export const notesFeature = defineFeature<NotesContext>({
  name: "notes",
  providers: [
    defineProvider({
      provide: NOTES_SERVICE_TOKEN,
      useClass: NotesService,
      inject: [getDatabaseToken<MockDatabaseClient>("notes")],
    }) as ProviderDefinition,
  ],
  context: (c) => ({
    connection: c.get(getDatabaseConnectionToken<MockDatabaseClient>("notes")),
    notes: c.get(NOTES_SERVICE_TOKEN),
  }),
  routes: {
    routes: {
      "GET /notes": async (
        ctx: FeatureHandlerContext<NotesContext, RouteContext<NodeHttpRequest>>,
      ) => {
        return ctx.json({ items: await ctx.context.notes.list() });
      },
      "POST /notes": async (
        ctx: FeatureHandlerContext<NotesContext, RouteContext<NodeHttpRequest>>,
      ) => {
        const body = await readJsonBody<{ title?: unknown }>(ctx.request);
        if (typeof body?.title !== "string" || body.title.trim().length === 0) {
          throw new BadRequestError("Note title is required.");
        }
        return ctx.json(await ctx.context.notes.create(body.title.trim()), 201);
      },
      "GET /notes/:id": async (
        ctx: FeatureHandlerContext<NotesContext, RouteContext<NodeHttpRequest>>,
      ) => {
        return ctx.json(await ctx.context.notes.findById(ctx.getParam("id") ?? ""));
      },
      "GET /health/db": async (
        ctx: FeatureHandlerContext<NotesContext, RouteContext<NodeHttpRequest>>,
      ) => {
        const checker = createDatabaseHealthChecker([ctx.context.connection]);
        return ctx.json(await checker.checkAll());
      },
    },
  },
});
```

**File:** `src/server.ts`

```ts
import {
  createDatabaseRegistry,
  createMockDatabaseAdapter,
  getDatabaseToken,
  type MockDatabaseClient,
} from "@rovixjs-internal/database";
import { createApplication } from "@rovixjs-internal/node";

import { notesFeature } from "./notes.feature.js";

const mockAdapter = createMockDatabaseAdapter({ name: "notes" });
const dbFeature = createDatabaseRegistry()
  .register({ adapter: mockAdapter, name: "notes", options: {} })
  .toFeature();

const app = createApplication({
  bodyParser: true,
  features: [dbFeature, notesFeature],
});

const addr = await app.listen(0, "127.0.0.1");
const baseUrl = `http://${addr.host}:${String(addr.port)}`;

try {
  const created = await fetch(`${baseUrl}/notes`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title: "Verify ADR-017 lifecycle" }),
  });
  const list = await fetch(`${baseUrl}/notes`);
  const health = await fetch(`${baseUrl}/health/db`);
  console.log("POST /notes:", created.status, await created.json());
  console.log("GET /notes:", list.status, await list.json());
  console.log("GET /health/db:", health.status, await health.json());
  console.log(
    "Recorded SQL count:",
    app.container?.get(getDatabaseToken<MockDatabaseClient>("notes")).queries.length,
  );
} finally {
  await app.shutdown();
}
```

### 3. Common Mistakes

| Symptom                                              | Likely Cause                                                         | Solution                                                                         |
| :--------------------------------------------------- | :------------------------------------------------------------------- | :------------------------------------------------------------------------------- |
| `DatabaseNotFoundError` from `checker.check()`       | Connection name passed doesn't match normalized adapter name         | Check normalized lowercase name (default is `"default"`).                        |
| App fails startup immediately on temporary DB blip   | `optional` defaults to `false`                                       | Set `optional: true` on non-critical DB connections if degraded boot is desired. |
| Raw `pool.end()` never runs at shutdown with Drizzle | Returned bare Drizzle instance instead of `{ db, close }` descriptor | Return `{ db, close: () => pool.end() }` from factory or pass `close`.           |

---

## 8. Related Documentation

- **Testing with Mock Databases**: [Testing RovixJS Applications](./testing.md)
- **Production Readiness**: [Deployment Guide](./deployment.md)
- **Package READMEs**: [`database`](../../packages/database/README.md) · [`db-drizzle`](../../packages/db-drizzle/README.md) · [`db-prisma`](../../packages/db-prisma/README.md) · [`db-mongoose`](../../packages/db-mongoose/README.md)
