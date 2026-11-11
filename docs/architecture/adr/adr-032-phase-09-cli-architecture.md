# ADR-032: Phase 09 CLI Architecture & Project Generator Design

- **Status**: Proposed (Refined for Phase 09.1)
- **Date**: 2026-11-11
- **Authority**: `ROVIXJS_MASTER_SPEC.md` (`CLI-001` through `CLI-009`, `CODEGEN-001` through `CODEGEN-004`, `DX-001` through `DX-005`), `docs/architecture/DECISIONS.md` (`ADR-015`, `ADR-016`, `ADR-017`, `OPEN-009`).

---

## Context

RovixJS is an independent, performance-first, production-oriented Node.js backend framework. Phases 01 through 08 have established the core lifecycle, transport-neutral HTTP foundation, high-performance router and middleware engine, hybrid constructor DI and feature system, centralized security and validation, and database adapters for Prisma, Drizzle, and Mongoose.

Phase 09 establishes the official project creation and developer tooling experience. The primary user entry point is:

```sh
npx create-rovixjs@latest my-app
```

The CLI must generate complete, runnable, production-ready applications rather than superficial boilerplates, while preserving RovixJS's core architectural identity:

1. Feature-oriented application architecture (`defineFeature`).
2. Zero mandatory decorators and zero runtime reflection.
3. Functional and class-based DX parity with constructor injection.
4. Native database client and model exposure without synthetic query facades (reaffirming ADR-017).
5. Clean, understandable folder structures that scale from beginners to enterprise backends.
6. Measurable performance, strict filesystem security, cross-platform reliability (Windows, macOS, Linux), and robust package-manager execution.

---

## Decision

### 1. Two-Tier CLI Package Architecture & Execution Model

We establish an architectural separation between initial project scaffolding and ongoing development commands:

1. **`create-rovixjs` (`packages/create-rovixjs`)**:
   - Dedicated, lightweight project initializer invoked via `npx create-rovixjs` (or `pnpm create rovixjs`, `yarn create rovixjs`).
   - Dependency-light design leveraging Node.js built-ins (`node:util`, `node:readline/promises`, `node:fs/promises`, `node:path`, `node:child_process`, `node:crypto`) where stable and maintainable.
   - Responsible strictly for: interactive/non-interactive prompt resolution, project plan validation, transactional staging, template composition, package manager invocation, git initialization, and post-creation guidance.

2. **`@rovixjs/cli` / `rovix` (`packages/cli`)**:
   - Optional developer toolkit installed as a `devDependency` in generated projects.
   - Executable binary named `rovix` declared in `package.json` `bin`.
   - **Invocation across package managers**:
     - **npm**: `npm exec rovix -- <command>` (or `npx rovix` within project root, resolving local `node_modules/.bin/rovix`).
     - **pnpm**: `pnpm rovix <command>` or `pnpm exec rovix <command>`.
     - **Yarn**: `yarn rovix <command>`.
     - **npm scripts**: `"scripts": { "generate": "rovix generate" }` via `npm run generate -- <args>`.
   - Responsible strictly for project-scoped development workflows: structured code generation (`rovix generate feature`, `route`, `service`, `middleware`) and project diagnostics (`rovix doctor`).
   - **No lifecycle command duplication**: Generated applications use standard package-manager scripts (`dev`, `build`, `start`, `test`, `typecheck`, `lint`, `format`, `db:*`). The CLI does not wrap or replace standard lifecycle commands.

### 2. Measurable Performance Objectives & Benchmark Strategy

Unverified claims of guaranteed startup times or absolute zero vulnerabilities are rejected. In their place, we adopt explicit measurable performance budgets:

- **Cold-Start Latency Budget**: < 100ms on modern hardware (Node.js 20+).
- **Peak Memory Budget**: < 50MB RSS during project scaffolding.
- **Scaffolder Package Footprint Budget**: < 250KB uncompressed package size.
- **Benchmark Strategy**: Track initialization latency and package size in CI using `node:perf_hooks` and package validation scripts before release.

### 3. Complete 8-Step Transactional Filesystem Workflow (`CLI-007`)

To prevent corrupted or half-written project directories on filesystem, network, or process interruption:

```
[1. Validate Name & Path] ──> [2. Detect Existing Files] ──> [3. Isolated Staging Dir]
                                                                        │
[6. Safe Transfer] <─── [5. Verify Manifests] <─── [4. Render Templates]
         │
         ├── Cross-Device Fallback (EXDEV -> copy + unlink)
         ├── Symlink Safety & Path Traversal Guards
         ▼
[7. Error & Interruption Handling] ──> [8. Staging Cleanup & Recovery Reporting]
```

1. **Validate Name and Path**: Enforce npm package naming rules; resolve absolute paths; verify target path does not escape allowed directories (`..` traversal guards); reject Windows reserved device names (`CON`, `PRN`, `AUX`, `NUL`, `COM1-9`, `LPT1-9`).
2. **Detect Existing Directory**: Check if target exists. If it exists and contains non-VCS files, abort by default or require explicit user confirmation. **Never silently overwrite existing user files**. Protect against symlink attacks by verifying target canonical paths.
3. **Create Isolated Staging Directory**: Create temporary staging via `fs.mkdtemp(path.join(os.tmpdir(), "rovixjs-stage-"))` with restricted permissions.
4. **Render Templates**: Render base layer and selected database layer; replace template placeholders with POSIX path normalization for ESM imports.
5. **Verify Generated Manifests**: Parse rendered `package.json` and `tsconfig.json` to guarantee syntax validity before file transfer.
6. **Safely Transfer Files**: Copy/move files to destination. If `fs.rename` encounters an `EXDEV` error (cross-device/mount move, common in Docker, WSL, separate drive letters, or tmpfs), fall back to recursive copy (`fs.cp`) followed by staging removal.
7. **Handle Interruption & Errors**: Register `SIGINT`, `SIGTERM`, and error handlers. Clean temporary staging on failure. Leave target destination untouched if error occurs during generation.
8. **Decouple Package Installation from Filesystem Generation**: Package manager install (`pnpm install`, `npm install`, `yarn install`) runs _after_ filesystem generation succeeds. If package installation fails (network/registry outage), the project files remain intact at the destination and the CLI prints clear, actionable recovery instructions (`CLI-008`).

### 4. Differentiated Database Template Architecture

RovixJS rejects universal repository facades and generic file structures across fundamentally different database technologies:

- **Prisma Integration**:
  - Structure: `prisma/schema.prisma`, `src/database/prisma.ts`.
  - Feature: `createPrismaFeature({ client: new PrismaClient(), ... })`.
  - Service: `static readonly inject = [getPrismaToken()] as const; constructor(private readonly prisma: PrismaClient) {}`.
  - Dependencies: `@rovixjs-internal/database`, `@rovixjs-internal/db-prisma`, `@prisma/client`, `prisma` (dev).
  - Scripts: `"db:generate": "prisma generate"`, `"db:migrate": "prisma migrate dev"`, `"db:studio": "prisma studio"`.
- **Drizzle Integration**:
  - Structure: `drizzle.config.ts`, `src/database/schema.ts`, `src/database/connection.ts`.
  - Feature: `createDrizzleFeature({ db: { db, client: pool } })`.
  - Service: `static readonly inject = [getDrizzleToken()] as const; constructor(private readonly db: NodePgDatabase<typeof schema>) {}`.
  - Dependencies: `@rovixjs-internal/database`, `@rovixjs-internal/db-drizzle`, `drizzle-orm`, driver (e.g., `pg` + `@types/pg`), `drizzle-kit` (dev).
  - Scripts: `"db:generate": "drizzle-kit generate"`, `"db:migrate": "drizzle-kit migrate"`, `"db:studio": "drizzle-kit studio"`.
- **Mongoose Integration**:
  - Structure: `src/database/connection.ts`, `src/database/models/user.model.ts`.
  - Feature: `createMongooseFeature({ uri: config.mongoUri, models: [userModelDefinition] })`.
  - Service: `static readonly inject = [getMongooseToken(), getMongooseModelToken("User")] as const; constructor(private readonly conn: Connection, private readonly userModel: Model<UserDocument>) {}`.
  - Dependencies: `@rovixjs-internal/database`, `@rovixjs-internal/db-mongoose`, `mongoose`.
  - Scripts: `"db:seed": "tsx src/database/seed.ts"`.
  - Documented replica set requirement for multi-document transactions.

### 5. Two Clear Starter Experiences

1. **Minimal Starter (Stateless)**:
   - Zero database dependencies.
   - Real, functional HTTP application with router, configuration, security preset, error handling, health probes, and testing setup.
   - No mock or in-memory repository presented as a fake production database.
2. **Database Starter**:
   - Same foundational architecture as the Minimal Starter.
   - Developer-selected database integration (PostgreSQL + Prisma recommended, PostgreSQL + Drizzle, MongoDB + Mongoose).
   - Real domain feature (`src/features/users/`) querying the database using native ORM/ODM APIs directly (ADR-017).

### 6. Health Probes & Security Defaults

- **Liveness (`/health/live`)**: Indicates event-loop responsiveness. **Must not check external dependencies or databases**, preventing container restart storms during transient database failover.
- **Readiness (`/health/ready`)**: Indicates traffic readiness. In Database Starters, executes an automated database ping check (`connection.healthCheck()`). Returns 200 OK when ready, 503 Service Unavailable with redacted diagnostics when degraded.
- **Graceful Shutdown**: Core `ResourceManager` drains HTTP requests and executes reverse-order disposal of database connection pools under configured timeout.
- **Security Boundaries**: Security preset (`securityPreset`) configures CORS, security headers, rate limiting, and request timeouts. Secrets in environment variables and database URLs are redacted from logs and client error responses.

### 7. Rejection of NestJS Modules & Controllers

The CLI explicitly rejects `rovix generate module` and `rovix generate controller`. RovixJS is feature-oriented and function-first. The developer CLI will provide:

- `rovix generate feature <name>`
- `rovix generate route <name>`
- `rovix generate service <name>`
- `rovix generate middleware <name>`

---

## Consequences

### Positive

- Scaffolder operates reliably across Windows, macOS, and Linux without cross-device `EXDEV` failures.
- Half-created projects are impossible due to transactional staging.
- All database choices generate real, verified, differentiated file structures and scripts.
- The generated application serves as the canonical reference for RovixJS production best practices.
- Decoupling scaffolding from developer tooling keeps the initial experience light and fast.

### Negative / Trade-offs

- Writing custom prompters and filesystem handlers requires thorough cross-platform unit and integration testing.
- Supporting four database options and three package managers requires an expanded testing matrix in CI.

---

## Phased Implementation Sequence

- **Phase 09.1**: CLI Architecture & Project Generator Design (Refined Design)
- **Phase 09.2**: `create-rovixjs` Standalone Project Generator & Template Engine
- **Phase 09.3**: Developer CLI (`@rovixjs/cli` / `rovix`) & Code Generator
- **Phase 09.4**: End-to-End Matrix Verification & Independent Audit
