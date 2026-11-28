# Phase 09: CLI Architecture & Project Generator Design (Final Specification)

- **Status**: Proposed (Refined for Phase 09.1)
- **Date**: 2026-11-11
- **Authority**: `ROVIXJS_MASTER_SPEC.md` (`CLI-001` through `CLI-009`, `CODEGEN-001` through `CODEGEN-004`, `DX-001` through `DX-005`), `docs/architecture/DECISIONS.md` (`ADR-015`, `ADR-016`, `ADR-017`, `OPEN-009`, `ADR-032`), `docs/architecture/adr/adr-032-phase-09-cli-architecture.md`.

> [!IMPORTANT]
> **Documentation Classification — `Historical` (`Superseded` in Section 7.1 snippets)**: This specification records the Phase 09 pre-implementation design proposal (`ADR-032`). Implemented CLI tooling (`create-rovixjs`, `@rovixjs-internal/cli`, modernized per `ADR-036`) is **`Current`** and documented in [CLI Architecture & User Guide](./cli.md), [`packages/cli/README.md`](../../packages/cli/README.md), and [`packages/create-rovixjs/README.md`](../../packages/create-rovixjs/README.md). Section 7.1 draft patterns—including `securityPreset({ timeout })`, `routes.use(createHttpErrorHandler({ showStackTrace }))`, and `healthFeature.mountRoutes?.(routes)`—are **`Superseded`** by standalone `requestTimeout(...)` middleware, `http: { handleRequestError }`, and explicit route registration helpers (`registerHealthRoutes(routes)`).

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

### 2.2 Standardized Local CLI Execution Across Package Managers

The developer CLI package is `@rovixjs/cli`, installed as a `devDependency` in generated projects, exposing the executable binary `rovix`. Global installation is **not required**.

Local execution commands are standardized across supported package managers:

```bash
# npm
npm exec -- rovix generate feature users

# pnpm
pnpm exec rovix generate feature users

# yarn
yarn rovix generate feature users
```

To provide zero-ambiguity cross-package-manager DX, every generated `package.json` includes a dedicated convenience script:

```json
{
  "scripts": {
    "generate": "rovix"
  }
}
```

This allows developers to run:

```bash
npm run generate -- generate feature users
pnpm run generate -- generate feature users
yarn run generate generate feature users
```

### 2.3 Rejection of Lifecycle Command Wrapping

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

## 4. Transactional Filesystem Workflow & Directory Policies (`CLI-007`)

### 4.1 Deterministic Existing Directory Policy

To eliminate data loss and prevent undefined state from partial directory merging, the generator enforces a strict directory policy:

| Destination State                    | Expected Behavior               | Rationale                                                               |
| :----------------------------------- | :------------------------------ | :---------------------------------------------------------------------- |
| **Does not exist**                   | Create project directory        | Standard creation path.                                                 |
| **Exists and empty**                 | Allow creation after validation | Safe re-use of pre-created empty folders.                               |
| **Exists and non-empty**             | **Abort immediately**           | **Never silently merge or overwrite user files**.                       |
| **Contains user files**              | **Never overwrite**             | Preserves user source files and data.                                   |
| **Unsafe symlink or path traversal** | **Abort immediately**           | Rejects symlinks pointing outside parent boundary or traversal attacks. |

Directory merging is strictly rejected for the initial CLI release.

### 4.2 Parent-Filesystem Staging Engine

Previous designs staged templates in `os.tmpdir()`. However, `os.tmpdir()` frequently resides on a separate filesystem mount or virtual volume (e.g. `tmpfs` on `/tmp` in Linux/Docker, or a separate system drive on Windows). Moving across filesystems via `fs.rename` causes an `EXDEV` error; falling back to copying directly into the destination violates rollback guarantees if copying is interrupted.

RovixJS resolves this by creating the temporary staging directory **inside the destination's parent filesystem**:

```
Parent Directory: /home/user/projects/
├── .rovixjs-staging-4f3b2a/     <─── Staging created on SAME filesystem volume
│   ├── src/
│   ├── package.json
│   └── tsconfig.json
└── my-app/                      <─── Final destination published via atomic fs.rename
```

```mermaid
flowchart TD
    Step1["1. Validate Project Name & Canonical Path\n(Reject Traversal, Null Bytes, Reserved Names)"] --> Step2["2. Detect Existing Destination\n(Apply Deterministic Directory Policy: Abort if Non-Empty)"]
    Step2 --> Step3["3. Create Parent-Filesystem Staging Directory\n(path.join(dirname(dest), .rovixjs-staging-uuid))"]
    Step3 --> Step4["4. Render Project Templates in Staging\n(Base + Database Layer, POSIX Path Normalization)"]
    Step4 --> Step5["5. Verify Rendered Manifests & File Integrity\n(Validate package.json, tsconfig.json, Imports)"]
    Step5 --> Step6["6. Atomically Publish to Destination via fs.rename\n(Same Volume Guarantee: Eliminates EXDEV Cross-Device Failures)"]
    Step6 --> Step7["7. Error & Interruption Cleanup\n(Clean Staging on Signal/Error; Never Leave Partial Debris)"]
    Step7 --> Step8["8. Staging Removal & Decoupled Package Install\n(Preserve Project on Install Failure with Clear Recovery)"]
```

### 4.3 Detailed Workflow Specification

1. **Validate Project Name & Canonical Path**:
   - Project name is validated against npm package naming conventions (lowercase, URL-safe, no leading dots or underscores).
   - Destination is resolved to a canonical path via `path.resolve(process.cwd(), targetInput)`.
   - **Path Traversal Protection**: Rejects paths containing `..` or null bytes (`\0`).
   - **Windows Reserved Device Names**: Rejects reserved filenames (`CON`, `PRN`, `AUX`, `NUL`, `COM1-9`, `LPT1-9`) regardless of case or file extension.
   - **Symlink Safety**: Verifies the target path does not resolve through an untrusted symlink pointing outside the parent boundary.

2. **Enforce Directory Policy**:
   - Inspects target destination. If it exists and contains any files (including hidden files), the generator aborts immediately with an actionable error.
   - Merging into existing projects is rejected.

3. **Create Staging Directory in Destination's Parent Filesystem**:
   - Computes parent directory: `parentDir = path.dirname(canonicalDestination)`.
   - Creates staging directory: `stagingDir = path.join(parentDir, `.rovixjs-staging-${randomUUID()}`)`.
   - Because staging and destination are siblings in the same parent directory, they are guaranteed to reside on the same filesystem volume and mount point.

4. **Render Templates Inside Staging**:
   - Copies universal base template files into staging.
   - Applies the selected database template layer (Prisma, Drizzle, Mongoose, or Minimal).
   - Replaces template placeholders (`__PROJECT_NAME__`, etc.).
   - Normalizes all relative import paths in generated TypeScript files to POSIX forward slashes (`/`), preventing Windows backslash syntax errors in ESM imports.

5. **Verify Rendered Manifests & File Integrity**:
   - Reads and parses rendered `package.json` and `tsconfig.json` in staging.
   - Verifies required scripts (`dev`, `build`, `test`, `start`), dependencies, and valid JSON structure.
   - Verifies that all relative imports in generated source code point to valid files within staging.

6. **Atomically Publish via `fs.rename`**:
   - Renames the completed staging directory to the destination path using `fs.rename`.
   - Because both directories reside on the same volume, `fs.rename` performs an atomic filesystem pointer update on POSIX and supported filesystems.
   - **Platform Limitations**: Universal atomicity across all network and distributed filesystems cannot be guaranteed (e.g. certain NFS/SMB mounts, or Windows file locking by antivirus scanners). If an atomic rename cannot be completed by the operating system, the CLI fails safely, cleans up staging, and prints clear diagnostic recovery instructions. It **never copies incomplete files directly into the destination**.

7. **Handle Process Interruption & Errors**:
   - Signal listeners (`SIGINT`, `SIGTERM`) and process error handlers delete the staging directory if generation is aborted.
   - Because file transfer happens atomically only after staging verification, the destination is never left in a corrupted state.

8. **Staging Cleanup & Decoupled Package Manager Run (`CLI-008`)**:
   - Ensures staging directory is removed in a `finally` block.
   - Executes the selected package manager (`pnpm install`, `npm install`, or `yarn install`).
   - **Decoupled Failure Semantics**: Package installation is explicitly **not** part of the filesystem transaction. If dependency installation fails (due to network timeout, offline environment, or registry outage), the generated project files are preserved at the destination, and clear, actionable recovery instructions are printed:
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

## 8. Health Probes, Lifecycle, and Security Boundaries

### 8.1 Health Endpoint Semantics & Information Hygiene

| Probe Endpoint      | Purpose             | Implementation Rules                                                                                                                                                                                                                  |
| :------------------ | :------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **`/health/live`**  | **Liveness Probe**  | Indicates that the Node.js event loop is responsive. **Must NOT check external services like databases**. If a database fails temporarily, liveness must return `200 OK` to prevent container orchestrator restart storms.            |
| **`/health/ready`** | **Readiness Probe** | Indicates traffic readiness. In Database Starters, executes an automated database ping check (`connection.healthCheck()`). Returns `200 OK` when ready; returns `503 Service Unavailable` with redacted error metadata when degraded. |

**Information Hygiene Rule**: Health endpoints must never expose database passwords, credentials, connection strings, internal stack traces, or internal server IP addresses. Diagnostic messages must use sanitized summaries only.

### 8.2 Security Boundaries & Default Profiles

1. **CORS Invariant**: Wildcard origins (`origin: "*"`) must **never** be combined with credentials enabled (`credentials: true`). Browsers reject this configuration, and `@rovixjs-internal/security` enforces this invariant strictly.
2. **Rate Limiting Reality**: In-memory sliding-window rate limiting is designed for single-process protection against trivial request flooding. It must **not** be marketed as distributed DDoS protection. Distributed deployments require shared infrastructure (e.g., Redis/Valkey rate-limit stores) or edge-level rate limiting / WAF.
3. **Graceful Shutdown**: Core `ResourceManager` drains HTTP requests and executes reverse-order disposal of database connection pools under configured timeout (default 10s).
4. **Developer Customization**: Security presets must allow explicit developer configuration without silently overriding or weakening security rules.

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
  - Parent-filesystem staging creation.
  - Existing directory policy validation (abort on non-empty, allow on empty).
  - Staging cleanup on simulated process failure or signal abort (`SIGINT`).
  - Atomic publish via `fs.rename` and safe error reporting when atomic publish is unavailable.
  - Symlink safety verification (refusing to follow untrusted symlinks).
- **Template Rendering Tests (`tests/cli-rendering.test.ts`)**:
  - Rendering Minimal Starter and all three Database Starters (Prisma, Drizzle, Mongoose) in disposable directories.
  - Validating rendered `package.json` and `tsconfig.json` syntax.
  - Validating that generated source code compiles with `tsc --noEmit` in a clean container.
  - Verifying relative import paths use POSIX forward slashes.
- **Security & Health Invariant Tests (`tests/cli-security.test.ts`)**:
  - Verify CORS preset rejects wildcard with credentials.
  - Verify `/health/live` returns 200 OK regardless of database state.
  - Verify `/health/ready` returns 503 when database is down, with credentials sanitized from output.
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
  - Parent-filesystem staging engine and atomic directory rename (`CLI-007`).
  - Deterministic existing directory policy enforcement.
  - Composable template library (Minimal Starter + Database Starters for Prisma, Drizzle, Mongoose).
  - Package manager detection and execution (npm, pnpm, yarn) and Git initialization.
  - Unit, staging, and template rendering test suites.
- **Phase 09.3: Developer CLI (`@rovixjs/cli` / `rovix`) & Code Generator**:
  - Implementation of `packages/cli` (`rovix` executable binary).
  - Standardized local invocation support (`npm exec -- rovix`, `pnpm exec rovix`, `yarn rovix`).
  - Structured feature generators: `rovix generate feature`, `route`, `service`, `middleware`.
  - Project diagnostic tool: `rovix doctor`.
- **Phase 09.4: End-to-End Matrix Verification & Independent Audit**:
  - Full matrix testing across package managers, databases, and operating systems.
  - Independent production readiness audit.
