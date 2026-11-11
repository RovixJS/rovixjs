# Phase 09: CLI Architecture & Project Generator Design (Refined Specification)

- **Status**: Proposed (Refined for Phase 09.1)
- **Date**: 2026-11-11
- **Authority**: `ROVIXJS_MASTER_SPEC.md` (`CLI-001` through `CLI-009`, `CODEGEN-001` through `CODEGEN-004`, `DX-001` through `DX-005`), `docs/architecture/DECISIONS.md` (`ADR-015`, `ADR-016`, `ADR-017`, `OPEN-009`, `ADR-032`), `docs/architecture/adr/adr-032-phase-09-cli-architecture.md`.

---

## 1. Executive Summary & Vision

The RovixJS CLI is the official developer entry point into the RovixJS ecosystem. Its primary command is:

```sh
npx create-rovixjs@latest my-app
```

The CLI provides a fast, reliable, production-oriented project initialization experience that produces a fully integrated backend application. Rather than outputting an empty toy skeleton, `create-rovixjs` generates a real, runnable architecture featuring:

- A clean, feature-oriented project layout (`src/features/`).
- Full integration with RovixJS Core lifecycle, HTTP server, and router.
- Pre-configured security preset (CORS, security headers, rate limiting, request timeout).
- RFC 7807 Problem Details centralized error handling.
- Structured Pino logging integration.
- Standard Schema v1 validation middleware.
- Differentiated integration with the developer's choice of database (Prisma, Drizzle, Mongoose, or Minimal stateless).
- Full DX parity demonstrating functional and class-based styles working side-by-side with constructor dependency injection.
- Standard package-manager scripts for all normal application lifecycle operations.
- Built-in Vitest testing suite and TypeScript configuration.

---

## 2. CLI Package Architecture & Local Execution Model

### 2.1 Two-Tier CLI Strategy

We adopt a two-tier package strategy separating project bootstrapping from ongoing developer tooling:

```
┌────────────────────────────────────────────────────────┐
│                      create-rovixjs                    │
│           (Standalone Scaffolding Initializer)         │
│  - Invoked via: npx create-rovixjs [my-app]            │
│  - Dependency-light design leveraging Node built-ins   │
│  - Focus: Interactive wizard, transactional staging,   │
│           template composition, package-manager run    │
└────────────────────────────────────────────────────────┘
                           │
                           │ Generates Project with:
                           ▼
┌────────────────────────────────────────────────────────┐
│                   Generated Project                    │
│  - package.json with standard scripts (dev, test, ...) │
│  - Optional devDependency: @rovixjs/cli (binary: rovix)│
└────────────────────────────────────────────────────────┘
                           │
                           │ Development Commands:
                           ▼
┌────────────────────────────────────────────────────────┐
│                      @rovixjs/cli                      │
│             (Developer Tooling & Generator)            │
│  - Executable binary: rovix                            │
│  - Focus: Project-time code generation (features,      │
│           routes, services, middleware) and diagnostics│
│  - Rejects lifecycle wrapping (no `rovix dev/build`)   │
└────────────────────────────────────────────────────────┘
```

### 2.2 Local CLI Execution Across Package Managers

The developer CLI package is `@rovixjs/cli`, installed as a `devDependency` in generated projects, exposing the executable binary `rovix`.

Because package managers differ in how they execute binaries, the CLI documentation and generated project manifests explicitly define the correct invocation patterns:

| Package Manager         | CLI Invocation Command                                        | Description                                                                                                                 |
| :---------------------- | :------------------------------------------------------------ | :-------------------------------------------------------------------------------------------------------------------------- |
| **npm**                 | `npm exec rovix -- <command>`<br>_(or `npx rovix <command>`)_ | `npm exec` resolves the binary strictly from local `./node_modules/.bin/rovix` without accidental registry downloads.       |
| **pnpm**                | `pnpm rovix <command>`<br>_(or `pnpm exec rovix <command>`)_  | `pnpm` natively resolves binaries declared by installed workspace dependencies.                                             |
| **Yarn (v1 & Berry)**   | `yarn rovix <command>`                                        | Yarn resolves binaries from local `node_modules/.bin/rovix` automatically.                                                  |
| **Standard npm Script** | `npm run generate -- <args>`                                  | Generated `package.json` includes `"scripts": { "generate": "rovix generate" }` for zero-ambiguity cross-manager execution. |

### 2.3 Strict Rejection of Lifecycle Command Wrapping

As mandated by RovixJS architectural principles, **the CLI does not duplicate or wrap standard application lifecycle commands**.

- Development: `pnpm dev` (`tsx watch src/server.ts` or `node --watch`)
- Compilation: `pnpm build` (`tsc`)
- Production Start: `pnpm start` (`node dist/server.js`)
- Unit/Integration Testing: `pnpm test` (`vitest run`)
- Typechecking: `pnpm typecheck` (`tsc --noEmit`)
- Database Migrations: standard ORM scripts (`pnpm db:migrate`, etc.)

The developer CLI focuses exclusively on code scaffolding (`rovix generate`) and project health diagnostics (`rovix doctor`).

---

## 3. Performance Objectives & Benchmark Strategy

Unverified, speculative performance claims (such as "sub-30ms startup guaranteed" or "zero supply-chain vulnerabilities") are explicitly removed from framework documentation. In their place, we establish measurable performance budgets and a clear verification strategy:

### 3.1 Measurable Performance Budgets

- **Cold-Start Scaffolder Latency Budget**: < 100ms on modern hardware (Node.js 20+).
- **Peak Memory Budget**: < 50MB RSS during project scaffolding.
- **Scaffolder Package Footprint Budget**: < 250KB uncompressed package size.

### 3.2 Benchmark & Verification Strategy

- **Latency Benchmarks**: Scaffolder startup and template rendering times are measured in CI using `node:perf_hooks` across Node.js LTS versions.
- **Package Size Verification**: Checked by `scripts/validate-packages.mjs` to ensure the packed npm tarball remains within budget.
- **Dependency Pragmatism**: The scaffolder avoids heavy prompt frameworks and bloated template engines by using stable Node.js built-ins (`node:readline/promises`, `node:util.parseArgs`, `node:fs/promises`, `node:path`, `node:child_process`). Where external utilities improve cross-platform reliability without bloat, they may be evaluated against the performance budget.

---

## 4. Complete 8-Step Transactional Filesystem Workflow (`CLI-007`)

To prevent corrupted, incomplete, or half-scaffolded projects during network interrupts, disk errors, or user aborts, the filesystem workflow operates transactionally:

```mermaid
flowchart TD
    Step1["1. Validate Project Name & Target Path\n(Path Traversal & Reserved Name Guards)"] --> Step2["2. Detect Existing Directory & Files\n(Symlink Safety & Collision Prevention)"]
    Step2 --> Step3["3. Create Isolated Staging Directory\n(os.tmpdir()/rovixjs-stage-XXXXXX)"]
    Step3 --> Step4["4. Render Templates into Staging\n(Base + Database Layer, POSIX Normalization)"]
    Step4 --> Step5["5. Verify Generated Package Manifests\n(Validate package.json & tsconfig.json)"]
    Step5 --> Step6["6. Safely Transfer Files to Destination\n(fs.rename with EXDEV Cross-Device Fallback)"]
    Step6 --> Step7["7. Error & Interruption Handling\n(Clean Staging, Never Corrupt Target)"]
    Step7 --> Step8["8. Staging Cleanup & Package Manager Run\n(Preserve Project on Install Failure)"]
```

### Detailed Step-by-Step Specification

1. **Validate Project Name & Target Directory**:
   - Project name is validated against npm package naming conventions (lowercase, URL-safe, no leading dots or underscores).
   - Target directory is resolved via `path.resolve(process.cwd(), targetInput)`.
   - **Path Traversal Protection**: Ensures the target path does not resolve outside permitted filesystem roots and contains no `..` segments or null bytes (`\0`).
   - **Windows Reserved Name Protection**: Rejects Windows reserved device filenames (`CON`, `PRN`, `AUX`, `NUL`, `COM1-9`, `LPT1-9`) regardless of case or file extension.
   - **Symlink Security**: Verifies the target path does not resolve through an untrusted symlink pointing outside the current working tree, preventing symlink hijacking attacks.

2. **Detect Existing Directory & Files**:
   - Inspects target directory. If it exists and contains non-VCS files (anything other than `.git`), the generator halts immediately.
   - In interactive mode, prompts: _"Target directory is not empty. Overwrite existing files? (No / Yes)"_. Defaults to `No`. **Never silently overwrite existing user files**.

3. **Create Isolated Staging Directory**:
   - Generates an isolated temporary directory using `fs.mkdtemp(path.join(os.tmpdir(), "rovixjs-stage-"))`.
   - Permissions are restricted to the current user (`0o700` on POSIX systems).

4. **Render and Validate Templates**:
   - Copies universal base template files into staging.
   - Applies the selected database template layer (Prisma, Drizzle, Mongoose, or Minimal).
   - Replaces template placeholders (`__PROJECT_NAME__`, etc.).
   - Normalizes all relative import paths in generated TypeScript files to POSIX forward slashes (`/`), preventing Windows backslash syntax errors in ESM imports.

5. **Verify Generated Package Manifests**:
   - Reads and parses rendered `package.json` and `tsconfig.json` in staging.
   - Verifies required scripts (`dev`, `build`, `test`, `start`), dependencies, and valid JSON structure.
   - Verifies that all relative imports in generated source code point to valid files within staging.

6. **Safely Transfer Generated Files to Destination**:
   - Ensures parent directories of the destination exist (`fs.mkdir(targetDir, { recursive: true })`).
   - Transfers files from staging to target destination.
   - **Cross-Device Move Handling (`EXDEV`)**: When the temporary directory and destination reside on different mounts or partitions (common in Docker containers, WSL, separate Windows drive letters, or Linux tmpfs `/tmp`), `fs.rename` throws an `EXDEV` error. The transfer engine automatically catches `EXDEV` and executes a robust fallback: recursive copy (`fs.cp(..., { recursive: true })`) followed by staging removal.

7. **Handle Interruption & Filesystem Errors**:
   - Signal listeners (`SIGINT`, `SIGTERM`) and process error handlers ensure that if generation is cancelled or fails midway, the temporary staging directory is deleted immediately.
   - Because file transfer happens atomically only after complete staging verification, the user's destination is never left in a corrupted state.

8. **Staging Cleanup & Package Manager Execution**:
   - Staging directory is cleaned up in a `finally` block.
   - Executes the selected package manager (`pnpm install`, `npm install`, or `yarn install`).
   - **Decoupled Failure Semantics (`CLI-008`)**: Package installation is explicitly **not** part of the filesystem transaction. If dependency installation fails (due to network timeout, offline environment, or registry outage), the generated project files are preserved at the destination, and clear, actionable recovery instructions are printed:
     ```
     Project generated successfully at: ./my-app
     However, dependency installation failed (Network / Registry issue).
     To complete setup manually, run:
       cd my-app
       pnpm install
     ```

---

## 5. Differentiated Database Template Architecture

RovixJS rejects generic repository facades and artificial universal conventions. Each database option generates distinct, idiomatic file structures matching actual Phase 08 contracts:

### 5.1 Prisma Integration (`@rovixjs-internal/db-prisma`)

- **File Structure**:
  ```
  my-app/
  ├── prisma/
  │   └── schema.prisma           # Datasource (postgresql/mysql/sqlite) & models
  ├── src/
  │   ├── database/
  │   │   └── prisma.ts           # createPrismaFeature setup
  │   └── features/
  │       └── users/
  │           └── users.service.ts # Class service with Prisma constructor injection
  ```
- **Dependencies**:
  - `dependencies`: `@rovixjs-internal/database`, `@rovixjs-internal/db-prisma`, `@prisma/client`.
  - `devDependencies`: `prisma`.
- **Environment Variables**:
  - `DATABASE_URL="postgresql://user:password@localhost:5432/mydb?schema=public"` (or SQLite `file:./dev.db`).
- **Feature Wiring (`src/database/prisma.ts`)**:
  ```ts
  import { PrismaClient } from "@prisma/client";
  import { createPrismaFeature } from "@rovixjs-internal/db-prisma";

  export const prismaClient = new PrismaClient();
  export const databaseFeature = createPrismaFeature({
    client: prismaClient,
    name: "default",
  });
  ```
- **Service Access (`src/features/users/users.service.ts`)**:
  ```ts
  import { getPrismaToken } from "@rovixjs-internal/db-prisma";
  import type { PrismaClient } from "@prisma/client";

  export class UserService {
    static readonly inject = [getPrismaToken()] as const;
    constructor(private readonly prisma: PrismaClient) {}

    async findAll() {
      return this.prisma.user.findMany();
    }
  }
  ```
- **Scripts in `package.json`**:
  - `"db:generate": "prisma generate"`
  - `"db:migrate": "prisma migrate dev"`
  - `"db:studio": "prisma studio"`

---

### 5.2 Drizzle ORM Integration (`@rovixjs-internal/db-drizzle`)

- **File Structure**:
  ```
  my-app/
  ├── drizzle.config.ts           # Drizzle Kit migration configuration
  ├── src/
  │   ├── database/
  │   │   ├── schema.ts           # Native Drizzle table definitions
  │   │   └── connection.ts       # Pool initialization & createDrizzleFeature
  │   └── features/
  │       └── users/
  │           └── users.service.ts # Class service with Drizzle constructor injection
  ```
- **Dependencies**:
  - `dependencies`: `@rovixjs-internal/database`, `@rovixjs-internal/db-drizzle`, `drizzle-orm`, driver (e.g., `pg` + `@types/pg` for PostgreSQL).
  - `devDependencies`: `drizzle-kit`.
- **Environment Variables**:
  - `DATABASE_URL="postgresql://user:password@localhost:5432/mydb"`.
- **Feature Wiring (`src/database/connection.ts`)**:
  ```ts
  import { createDrizzleFeature } from "@rovixjs-internal/db-drizzle";
  import { drizzle } from "drizzle-orm/node-postgres";
  import { Pool } from "pg";
  import * as schema from "./schema.js";

  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const db = drizzle(pool, { schema });

  export const databaseFeature = createDrizzleFeature({
    db: { db, client: pool },
    name: "default",
  });
  ```
- **Service Access (`src/features/users/users.service.ts`)**:
  ```ts
  import { getDrizzleToken } from "@rovixjs-internal/db-drizzle";
  import type { NodePgDatabase } from "drizzle-orm/node-postgres";
  import * as schema from "../../database/schema.js";

  export class UserService {
    static readonly inject = [getDrizzleToken()] as const;
    constructor(private readonly db: NodePgDatabase<typeof schema>) {}

    async findAll() {
      return this.db.select().from(schema.users);
    }
  }
  ```
- **Scripts in `package.json`**:
  - `"db:generate": "drizzle-kit generate"`
  - `"db:migrate": "drizzle-kit migrate"`
  - `"db:studio": "drizzle-kit studio"`

---

### 5.3 Mongoose Integration (`@rovixjs-internal/db-mongoose`)

- **File Structure**:
  ```
  my-app/
  ├── src/
  │   ├── database/
  │   │   ├── connection.ts       # createMongooseFeature setup
  │   │   └── models/
  │   │       └── user.model.ts   # Native Mongoose Schema & MongooseModelDefinition
  │   └── features/
  │       └── users/
  │           └── users.service.ts # Class service with Mongoose Model injection
  ```
- **Dependencies**:
  - `dependencies`: `@rovixjs-internal/database`, `@rovixjs-internal/db-mongoose`, `mongoose`.
- **Environment Variables**:
  - `MONGODB_URI="mongodb://localhost:27017/my_app"`.
- **Feature Wiring (`src/database/connection.ts`)**:
  ```ts
  import { createMongooseFeature } from "@rovixjs-internal/db-mongoose";
  import { userModelDefinition } from "./models/user.model.js";

  export const databaseFeature = createMongooseFeature({
    models: [userModelDefinition],
    name: "default",
    uri: process.env.MONGODB_URI ?? "mongodb://localhost:27017/my_app",
  });
  ```
- **Service Access (`src/features/users/users.service.ts`)**:
  ```ts
  import { getMongooseModelToken, getMongooseToken } from "@rovixjs-internal/db-mongoose";
  import type { Connection, Model } from "mongoose";
  import type { UserDocument } from "../../database/models/user.model.js";

  export class UserService {
    static readonly inject = [getMongooseToken(), getMongooseModelToken("User")] as const;

    constructor(
      private readonly connection: Connection,
      private readonly userModel: Model<UserDocument>,
    ) {}

    async findAll() {
      return this.userModel.find().lean().exec();
    }
  }
  ```
- **Scripts in `package.json`**:
  - `"db:seed": "tsx src/database/seed.ts"`
- **Transaction Requirements**:
  - README documents that multi-document transactions require a MongoDB replica set or sharded cluster.

---

## 6. Two Clear Starter Experiences

The CLI offers two unambiguous starting experiences rather than confusing project variations:

### Starter A: Minimal Starter (Stateless)

- **Target Audience**: Microservices, proxy gateways, serverless workers, stateless APIs, or developers bringing their own custom persistence.
- **Characteristics**:
  - Zero database dependencies installed.
  - Functional HTTP server with `createNodeHttpApplication`.
  - Built-in health probes (`/health/live`, `/health/ready`).
  - Pre-configured security preset and RFC 7807 Problem Details error handling.
  - Example domain feature: `src/features/greeting/` demonstrating routing, validation, error responses, and Vitest testing.
  - **No fake database**: Explicitly does not include an in-memory repository presented as production storage.

### Starter B: Database Starter

- **Target Audience**: Standard production web backends requiring persistence.
- **Characteristics**:
  - Developer selects ORM: **Prisma** (PostgreSQL recommended), **Drizzle ORM** (PostgreSQL recommended), or **Mongoose** (MongoDB).
  - Fully wired database feature with lifecycle connection management and reverse-order shutdown cleanup.
  - Readiness probe (`/health/ready`) integrated with database health check.
  - Working domain feature (`src/features/users/`) querying the database using native ORM/ODM APIs directly (ADR-017).

---

## 7. Verified Application Implementation APIs

Every code example and template generated by the CLI is verified against real, existing RovixJS contracts:

### 7.1 Application Bootstrapping (`src/server.ts` & `src/app.ts`)

```ts
// src/app.ts
import { createNodeHttpApplication } from "@rovixjs-internal/node";
import { createRouter } from "@rovixjs-internal/router";
import { securityPreset } from "@rovixjs-internal/security";
import { createHttpErrorHandler } from "@rovixjs-internal/http";
import { healthFeature } from "./features/health/health.feature.js";
import { usersFeature } from "./features/users/users.feature.js";
import { databaseFeature } from "./database/connection.js";
import type { AppConfig } from "./config.js";

export function createApp(config: AppConfig) {
  const router = createRouter((routes) => {
    // 1. Security preset (CORS, security headers, rate limiting, request timeout)
    routes.use(
      securityPreset({
        cors: { origin: config.corsOrigin },
        rateLimit: { max: 100, windowMs: 60_000 },
        timeout: 30_000,
      }),
    );

    // 2. Centralized RFC 7807 error handling
    routes.use(
      createHttpErrorHandler({
        showStackTrace: config.isDevelopment,
      }),
    );

    // 3. Mount route handlers
    healthFeature.mountRoutes?.(routes);
    usersFeature.mountRoutes?.(routes);
  });

  return createNodeHttpApplication({
    configuration: { input: config, validate: (v) => v },
    features: [databaseFeature, healthFeature, usersFeature],
    handler: router.handle,
    http: { host: config.host, port: config.port },
  });
}
```

```ts
// src/server.ts
import { loadConfiguration } from "./config.js";
import { createApp } from "./app.js";

async function main(): Promise<void> {
  const config = loadConfiguration();
  const app = createApp(config);

  // Graceful shutdown on process termination signals
  const shutdown = async (signal: string): Promise<void> => {
    config.logger.info(`Received ${signal}. Shutting down application...`);
    await app.shutdown();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  // initialize() registers HTTP server into Core lifecycle and calls server.listen()
  await app.initialize();
  config.logger.info(`Server listening at http://${config.host}:${config.port}`);
}

main().catch((err) => {
  console.error("Fatal startup error:", err);
  process.exit(1);
});
```

---

## 8. Health Probes, Lifecycle, and Security Defaults

### 8.1 Health Endpoint Semantics

| Probe Endpoint      | Purpose             | Implementation Rules                                                                                                                                                                                                                  |
| :------------------ | :------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **`/health/live`**  | **Liveness Probe**  | Indicates that the Node.js event loop is responsive. **Must NOT check external services like databases**. If a database fails temporarily, liveness must return `200 OK` to prevent container orchestrator restart storms.            |
| **`/health/ready`** | **Readiness Probe** | Indicates traffic readiness. In Database Starters, executes an automated database ping check (`connection.healthCheck()`). Returns `200 OK` when ready; returns `503 Service Unavailable` with redacted error metadata when degraded. |

### 8.2 Graceful Shutdown

- Triggered by `SIGTERM` / `SIGINT`.
- Invokes `app.shutdown()`, which:
  1. Stops accepting new HTTP connections and waits for active requests to finish (or terminates after deadline).
  2. Disposes registered resources in reverse topological order via Core `ResourceManager` (closing database connection pools, disconnecting ORMs).
  3. Bounded by a configurable shutdown timeout (default 10s).

### 8.3 Security Preset Defaults

- **Security Headers**: Content Security Policy, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Strict-Transport-Security` (in production).
- **CORS**: Restricted to configured origin(s); wildcard origins disallowed when credentials are enabled.
- **Rate Limiting**: Sliding window memory limiter (default `100 requests per 60 seconds`).
- **Body Limits & Timeout**: 1MB default body limit; 30s request timeout.
- **Secret Redaction**: Embedded credentials in database connection strings are automatically sanitized by `@rovixjs-internal/database` `redactDatabaseSecrets`.

---

## 9. Template Versioning & Compatibility Strategy

1. **Version Alignment**: Application templates are versioned alongside the framework package release line (`@rovixjs-internal/*`).
2. **Template Metadata**: Each template package manifest includes:
   ```json
   {
     "rovixjs": {
       "templateVersion": "0.0.0",
       "frameworkVersionRange": "^0.0.0"
     }
   }
   ```
3. **Outdated Detection**: When `@rovixjs/cli` runs in an existing project, it checks the local project's installed RovixJS version against the CLI's known versions, warning developers if a framework upgrade is available.
4. **Automated Drift Prevention**: Template files are validated in monorepo CI. Any change to framework package APIs triggers a test that compiles and tests all starter templates against the latest framework builds.

---

## 10. Comprehensive Testing Matrix

The Phase 09 test plan is organized into two distinct operational categories:

### 10.1 CI-Offline Tests (No External Services Required)

These tests execute on every pull request and commit:

- **Unit Tests (`tests/cli-unit.test.ts`)**:
  - Project name validation (rejecting invalid npm names, uppercase, special symbols).
  - Path traversal rejection (rejecting `..`, absolute overrides, null bytes).
  - Windows reserved name rejection (`CON`, `PRN`, `AUX`, `NUL`, `COM1-9`, `LPT1-9`).
  - CLI argument parsing (`node:util.parseArgs`) across all flags.
  - Package manager detection (`npm_config_user_agent` parsing and fallback).
- **Filesystem & Staging Tests (`tests/cli-staging.test.ts`)**:
  - Isolated staging directory creation with restricted permissions.
  - Staging cleanup on simulated process failure or signal abort (`SIGINT`).
  - Destination non-empty directory collision rejection.
  - Cross-device move fallback simulation (`EXDEV` error triggering `fs.cp` + cleanup).
  - Symlink safety verification (refusing to follow untrusted symlinks).
- **Template Rendering Tests (`tests/cli-rendering.test.ts`)**:
  - Rendering Minimal Starter and all three Database Starters (Prisma, Drizzle, Mongoose) in disposable directories.
  - Validating rendered `package.json` and `tsconfig.json` syntax.
  - Validating that generated source code compiles with `tsc --noEmit` in a clean container.
  - Verifying relative import paths use POSIX forward slashes.
- **Smoke Tests on Minimal Starter (`tests/cli-smoke.test.ts`)**:
  - Scaffolding Minimal Starter, executing `createApp`, starting on port 0, verifying `GET /health/live` returns 200 OK, verifying `GET /health/ready` returns 200 OK, and executing graceful shutdown.

### 10.2 Integration / E2E Tests (Disposable Real Database Services)

Executed in nightly CI or dedicated matrix jobs:

- **PostgreSQL + Prisma**: Run `prisma migrate dev` against real disposable PostgreSQL container, start app, execute user creation and query via HTTP.
- **PostgreSQL + Drizzle**: Run `drizzle-kit migrate` against PostgreSQL container, start app, execute user creation and query via HTTP.
- **MongoDB + Mongoose**: Connect to real MongoDB replica set container, verify model compilation, execute document insertion and query, verify `/health/ready`.
- **Package Manager Matrix**: Test full project generation and real installation across `npm`, `pnpm`, and `yarn`.
- **Operating System Matrix**: Verified across **Windows**, **macOS**, and **Linux** CI runners.

---

## 11. Refined Implementation Subphases

- **Phase 09.1: CLI Architecture & Project Generator Design** _(Refined and complete)_.
- **Phase 09.2: `create-rovixjs` Standalone Project Generator & Template Engine**:
  - Implementation of `packages/create-rovixjs` with dependency-light architecture.
  - 8-step transactional staging engine with `EXDEV` cross-device move fallback.
  - Composable template library (Minimal Starter + Database Starters for Prisma, Drizzle, Mongoose).
  - Package manager detection and execution (npm, pnpm, yarn) and Git initialization.
  - Unit and template rendering test suites.
- **Phase 09.3: Developer CLI (`@rovixjs/cli` / `rovix`) & Code Generator**:
  - Implementation of `packages/cli` (`rovix` executable binary).
  - Structured feature generators: `rovix generate feature`, `route`, `service`, `middleware`.
  - Project diagnostic tool: `rovix doctor`.
- **Phase 09.4: End-to-End Matrix Verification & Independent Audit**:
  - Full matrix testing across package managers, databases, and operating systems.
  - Independent production readiness audit.
