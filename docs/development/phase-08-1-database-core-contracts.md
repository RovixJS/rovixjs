# Phase 08.1 Database Core Contracts and Infrastructure

Status: Implemented and locally validated  
Date: 2026-11-11  
Authority: `ROVIXJS_MASTER_SPEC.md` (`DATA-001` through `DATA-005`), `docs/architecture/DECISIONS.md` (`ADR-017`, `ADR-031`), `docs/architecture/phase-08-database-integration-design.md`.

## Scope

Phase 08.1 delivers the foundational database integration package `@rovixjs-internal/database`. It provides strongly typed, generic database adapter contracts, branded collision-free dependency injection tokens, application lifecycle integration with reverse resource disposal, health-check diagnostics with latency tracking, credential secret redaction, and multi-connection registration supporting both functional and class-based programming paradigms.

The core package `@rovixjs-internal/core` remains completely isolated, lightweight, and database-agnostic. No third-party ORM, ODM, or SQL driver dependencies are installed in Core or Database.

## Requirement Checklist

| Area                        | Implementation                                                                                                                                      | Verification                                                            |
| :-------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------- |
| **Adapter Contracts**       | Generic `DatabaseAdapter<TClient, TOptions>`, `DatabaseConnection<TClient>`, `DatabaseConnectionOptions`, `DatabaseLifecycleState`, `DatabaseKind`. | TypeScript type inference, unit tests in `tests/database-core.test.ts`. |
| **No Query Facades**        | Reaffirms ADR-017; preserves native client types (`TClient`) directly without universal repositories or query facades.                              | Native client mock typing tests and method forwarding.                  |
| **Tokens & Multi-Instance** | Branded typed tokens via `getDatabaseToken<TClient>(name)` and `getDatabaseConnectionToken<TClient>(name)` with deterministic caching.              | Token collision tests across `"primary"` and `"analytics"`.             |
| **Registration System**     | Declarative `createDatabaseFeature` (and `defineDatabaseFeature`) and isolated `DatabaseRegistry` preventing duplicate connection names.            | Feature composition tests, duplicate rejection tests.                   |
| **Lifecycle Integration**   | Integrates with Core's six-state machine and `ResourceManager` for bounded reverse topological cleanup upon `application.shutdown()`.               | Graceful shutdown, idempotency, and repeated shutdown tests.            |
| **Failure Rollback**        | Failed required database connections fail startup safely with `DatabaseInitializationError` and trigger Core resource rollback.                     | Startup rollback tests in `tests/database-integration.test.ts`.         |
| **Optional Connections**    | `optional: true` allows application startup to succeed when secondary/optional databases fail, returning unavailable status.                        | Optional connection resilience and health check tests.                  |
| **Health Checks**           | `DatabaseHealthCheck` and `createDatabaseHealthChecker` supporting `"healthy"`, `"unhealthy"`, `"unavailable"`, and `"degraded"` states.            | Latency measurement, custom pings, and aggregate status tests.          |
| **Secret Redaction**        | `redactDatabaseSecrets`, `redactDatabaseUrl`, and `redactDatabaseError` stripping URI credentials, query secrets, and key-values.                   | URI, query parameter, and Error message credential tests.               |
| **Functional & Class DX**   | Full parity: functional features receive `ctx.context.db`, class services/controllers inject tokens via `static readonly inject`.                   | Live route invocation and controller method execution tests.            |
| **Core Isolation**          | Core package contains zero database code; applications function normally with zero database packages installed.                                     | `tests/database-integration.test.ts` database-free test.                |

## Public Architecture & API

### 1. Adapter and Connection Contracts

```ts
import type { Token } from "@rovixjs-internal/core";

export type DatabaseKind = "sql" | "mongodb" | "custom";

export type DatabaseLifecycleState =
  "disconnected" | "connecting" | "connected" | "disconnecting" | "failed";

export type DatabaseHealthStatusType = "healthy" | "unhealthy" | "unavailable" | "degraded";

export interface DatabaseConnectionOptions {
  readonly connectTimeoutMs?: number | undefined;
  readonly disconnectTimeoutMs?: number | undefined;
  readonly name?: string | undefined;
  readonly optional?: boolean | undefined;
  readonly url?: string | undefined;
}

export interface DatabaseHealthStatus {
  readonly details?: Readonly<Record<string, unknown>> | undefined;
  readonly error?: string | undefined;
  readonly latencyMs: number;
  readonly message?: string | undefined;
  readonly name: string;
  readonly status: DatabaseHealthStatusType;
  readonly timestamp: number;
}

export interface DatabaseHealthCheck {
  readonly name: string;
  check(signal?: AbortSignal): Promise<DatabaseHealthStatus>;
}

export interface DatabaseConnection<TClient = unknown> {
  readonly client: TClient;
  readonly kind: DatabaseKind;
  readonly name: string;
  readonly state: DatabaseLifecycleState;
  close(signal?: AbortSignal): Promise<void>;
  ping(signal?: AbortSignal): Promise<DatabaseHealthStatus>;
}

export interface DatabaseAdapter<
  TClient = unknown,
  TOptions extends DatabaseConnectionOptions = DatabaseConnectionOptions,
> {
  readonly kind: DatabaseKind;
  readonly name: string;
  connect(options: TOptions, signal?: AbortSignal): Promise<DatabaseConnection<TClient>>;
}
```

### 2. Functional Application Example

```ts
import { createApplication, defineFeature } from "@rovixjs-internal/core";
import { createDatabaseFeature, getDatabaseToken } from "@rovixjs-internal/database";
import type { PrismaClient } from "@prisma/client";

// Define the database feature using an official or custom adapter
export const dbFeature = createDatabaseFeature({
  adapter: prismaAdapter,
  name: "default",
  options: { url: process.env.DATABASE_URL },
});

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

export const app = createApplication({
  configuration: { input: {}, validate: (x) => x },
  features: [dbFeature, usersFeature],
});
```

### 3. Class-Based Controller & Service Example

```ts
import { getDatabaseToken } from "@rovixjs-internal/database";
import type { PrismaClient } from "@prisma/client";

const DbToken = getDatabaseToken<PrismaClient>("default");

export class UsersRepository {
  static readonly inject = [DbToken] as const;
  constructor(private readonly db: PrismaClient) {}

  async findAll() {
    return this.db.user.findMany();
  }
}

export class UsersController {
  static readonly inject = [UsersRepository] as const;
  constructor(private readonly repo: UsersRepository) {}

  async list() {
    const users = await this.repo.findAll();
    return { statusCode: 200, body: JSON.stringify(users) };
  }
}
```

## Verification Record

The Phase 08.1 delivery recorded:

- **236 passing Vitest tests** across 19 files (197 legacy + 39 Phase 08.1 database tests);
- **Workspace V8 coverage:** 88.71% statements, 77.97% branches, 92.12% functions, and 88.88% lines;
- **Database package V8 coverage:** 96.15% statements, 84.82% branches, 95.31% functions, and 96.10% lines;
- **Clean packed consumer validation:** 7 packed packages (`core`, `http`, `node`, `router`, `security`, `validation`, `database`) validated in a clean ESM and TypeScript consumer;
- Passing formatting, lint (`max-warnings 0`), strict type checking (`tsc -b`), unit/integration tests, package export maps, and `git diff --check`.
