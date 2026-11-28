# Phase 08.2 Prisma Database Adapter

Status: Implemented and locally validated  
Date: 2026-11-11  
Authority: `ROVIXJS_MASTER_SPEC.md` (`DATA-001`, `DATA-002`, `DATA-005`), `docs/architecture/DECISIONS.md` (`ADR-017`, `ADR-031`), `docs/architecture/adr/adr-031-phase-08-database-integration-architecture.md`, `docs/architecture/phase-08-database-integration-design.md`.

## Scope

Phase 08.2 delivers the official Prisma database adapter package `@rovixjs-internal/db-prisma`. It provides idiomatic, high-performance integration between RovixJS applications and Prisma Client (ORM), preserving full native Prisma Client capabilities, strong TypeScript type inference, zero decorators, zero runtime reflection, and strict core isolation.

The adapter adheres strictly to RovixJS ADR-017 and ADR-031: it exposes the native `PrismaClient` directly into the DI container and route contexts without inventing universal query facades, active-record abstractions, or synthetic repository layers.

## Requirement Checklist

| Area                        | Implementation                                                                                                                                                                  | Verification                                                           |
| :-------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :--------------------------------------------------------------------- |
| **Prisma Adapter**          | `createPrismaAdapter<TClient>` implementing `DatabaseAdapter<TClient, PrismaConnectionOptions>` with automated `$connect()` and `$disconnect()` lifecycle.                      | Lifecycle tests in `tests/db-prisma-core.test.ts`.                     |
| **No Query Facades**        | Reaffirms ADR-017; native generated `PrismaClient` methods (`$transaction`, `$queryRaw`, model delegates `user.findMany`, etc.) exposed intact with zero type-stripping.        | Model querying and transaction typing tests in integration suite.      |
| **Client Sources**          | Supports pre-instantiated client instance, constructor class (`new PrismaClient()`), or factory function (`() => new PrismaClient()`).                                          | Client source resolution tests in `tests/db-prisma-core.test.ts`.      |
| **Tokens & Multi-Instance** | Deterministic branded tokens via `getPrismaToken<TClient>(name)` and `getPrismaConnectionToken<TClient>(name)` delegating to core database tokens.                              | Multi-instance isolation tests across `"primary"` and `"analytics"`.   |
| **Lifecycle Integration**   | Full integration with RovixJS Core lifecycle and `ResourceManager`. Automatic graceful `$disconnect()` in reverse registration order upon application shutdown.                 | Application shutdown and resource disposal tests.                      |
| **Optional Failure Safety** | `optional: true` allows application startup when database is unreachable. Injecting client returns an actionable proxy throwing `DatabaseConnectionError` upon property access. | `tests/db-prisma-integration.test.ts` optional failure tests.          |
| **Thenable Proxy Safety**   | Proxy traps for `then`, `catch`, and `finally` return `undefined`, preventing JavaScript async Promise resolution from triggering premature unhandled rejections.               | Verified in optional client async resolution test suite.               |
| **Transactions**            | Native support for both interactive (`$transaction(async (tx) => ...)`) and sequential (`$transaction([p1, p2])`) transactions.                                                 | Transaction execution tests in `tests/db-prisma-integration.test.ts`.  |
| **Health Checks**           | Automated health check ping using `$queryRawUnsafe("SELECT 1")`, MongoDB `$runCommandRaw({ ping: 1 })`, or user-supplied custom ping callback with latency tracking.            | Health check ping and timeout tests in `tests/db-prisma-core.test.ts`. |
| **Secret Redaction**        | Connection URLs, credentials, and query tokens in `$connect` and ping error messages are redacted before surfacing to diagnostics or client logs.                               | Credential redaction tests in `tests/db-prisma-core.test.ts`.          |
| **Functional & Class DX**   | Equal first-class developer experience: functional features resolve client via `getPrismaClient(container)`, class controllers inject via `static readonly inject`.             | Functional route tests and class-based controller tests.               |
| **Core Isolation**          | `@rovixjs-internal/core` imports neither `@rovixjs-internal/db-prisma` nor `@prisma/client`. Peer dependency `@prisma/client: ">=5.0.0"` is optional and decoupled.             | Workspace foundation, ESM consumer, and packed package validation.     |

## Public API

### 1. Adapter Creation

```ts
import { createPrismaAdapter } from "@rovixjs-internal/db-prisma";
import { PrismaClient } from "@prisma/client";

// From constructor
const adapter = createPrismaAdapter({
  client: PrismaClient,
});

// From factory
const customAdapter = createPrismaAdapter({
  client: () => new PrismaClient({ log: ["warn", "error"] }),
});

// From pre-existing instance
const instanceAdapter = createPrismaAdapter({
  client: new PrismaClient(),
});
```

### 2. Feature Registration

```ts
import { createApplication } from "@rovixjs-internal/core";
import { createPrismaFeature, getPrismaToken } from "@rovixjs-internal/db-prisma";
import { PrismaClient } from "@prisma/client";

const prismaFeature = createPrismaFeature({
  client: PrismaClient,
  name: "default",
  options: {
    connectTimeoutMs: 5000,
  },
});

const app = createApplication({
  features: [prismaFeature],
});
```

### 3. Functional Route & Feature Usage

```ts
import { defineFeature } from "@rovixjs-internal/core";
import { getPrismaClient } from "@rovixjs-internal/db-prisma";
import type { PrismaClient } from "@prisma/client";

interface UsersContext {
  readonly db: PrismaClient;
}

export const userFeature = defineFeature<UsersContext>({
  name: "users",
  context: (container) => ({
    db: getPrismaClient<PrismaClient>(container),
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

### 4. Class-Based Controller & Service Usage

```ts
import { getPrismaToken } from "@rovixjs-internal/db-prisma";
import type { PrismaClient } from "@prisma/client";

export class UserService {
  static readonly inject = [getPrismaToken<PrismaClient>()] as const;

  constructor(private readonly prisma: PrismaClient) {}

  async listUsers() {
    return this.prisma.user.findMany();
  }
}
```

### 5. Multi-Database Architecture

```ts
import { createPrismaFeature, getPrismaToken } from "@rovixjs-internal/db-prisma";
import { PrismaClient as PrimaryClient } from "./generated/primary/index.js";
import { PrismaClient as AnalyticsClient } from "./generated/analytics/index.js";

const primaryFeature = createPrismaFeature({
  client: PrimaryClient,
  name: "primary",
});

const analyticsFeature = createPrismaFeature({
  client: AnalyticsClient,
  name: "analytics",
  optional: true, // Non-blocking if analytics database is unreachable
});

export class AnalyticsController {
  static readonly inject = [
    getPrismaToken<PrimaryClient>("primary"),
    getPrismaToken<AnalyticsClient>("analytics"),
  ] as const;

  constructor(
    private readonly primary: PrimaryClient,
    private readonly analytics: AnalyticsClient,
  ) {}
}
```

## Verification Summary

The implementation was validated using the root scripts:

```sh
pnpm format:check       # Clean (All matched files use Prettier code style)
pnpm lint               # Clean (eslint . --max-warnings 0 passed with 0 errors/warnings)
pnpm typecheck          # Clean (tsc -b passes across all 8 packages and tests)
pnpm build              # Clean (all workspace packages build successfully)
pnpm test               # Clean (21 test files, 256 tests passed)
pnpm validate:packages  # Clean (8 packed tarballs validated in isolated ESM consumer)
pnpm validate:workspace # Clean (8 private workspace packages verified)
pnpm validate           # Clean (full quality gate passed)
git diff --check        # Clean (no whitespace or git diff errors)
```
