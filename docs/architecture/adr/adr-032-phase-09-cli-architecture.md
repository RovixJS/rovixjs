# ADR-032: Phase 09 CLI Architecture & Project Generator Design

- **Status**: Accepted (Delivered across Phases 09.1–09.4)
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
   - **Local execution conventions across package managers**:
     ```bash
     # npm
     npm exec -- rovix generate feature users

     # pnpm
     pnpm exec rovix generate feature users

     # yarn
     yarn rovix generate feature users
     ```
   - **Convenience script in generated `package.json`**:
     ```json
     {
       "scripts": {
         "generate": "rovix"
       }
     }
     ```
     Usage:
     ```bash
     npm run generate -- generate feature users
     ```
   - Global installation is **not required**.
   - Responsible strictly for project-scoped development workflows: structured code generation (`rovix generate feature`, `route`, `service`, `middleware`) and project diagnostics (`rovix doctor`).
   - **No lifecycle command duplication**: Generated applications use standard package-manager scripts (`dev`, `build`, `start`, `test`, `typecheck`, `lint`, `format`, `db:*`). The CLI does not wrap or replace standard lifecycle commands.

### 2. Measurable Performance Objectives & Benchmark Strategy

Unverified claims of guaranteed startup times or absolute zero vulnerabilities are rejected. In their place, we adopt explicit measurable performance budgets:

- **Cold-Start Latency Budget**: < 100ms on modern hardware (Node.js 20+).
- **Peak Memory Budget**: < 50MB RSS during project scaffolding.
- **Scaffolder Package Footprint Budget**: < 250KB uncompressed package size.
- **Benchmark Strategy**: Track initialization latency and package size in CI using `node:perf_hooks` and package validation scripts before release.

### 3. Transactional Filesystem Workflow & Existing Directory Policy (`CLI-007`)

To prevent corrupted or half-written project directories on filesystem, network, or process interruption:

```
[1. Validate Name & Canonical Path] ──> [2. Evaluate Existing Directory Policy]
                                                          │
[5. Atomic Directory Rename] <─── [4. Verify Manifests] <─── [3. Staging in Destination Parent]
         │
         ├── Atomic publish via fs.rename (same filesystem volume)
         ├── Fails safely if atomic publish cannot be guaranteed
         ▼
[6. Interruption / Error Cleanup] ──> [7. Staging Removal & Decoupled Package Install]
```

#### Deterministic Existing Directory Policy

| Destination State                    | Expected Behavior                                                      |
| :----------------------------------- | :--------------------------------------------------------------------- |
| **Does not exist**                   | Create project                                                         |
| **Exists and empty**                 | Allow after validation                                                 |
| **Exists and non-empty**             | **Abort**. Never silently merge or overwrite user files.               |
| **Contains user files**              | **Never overwrite**. Abort with clear error.                           |
| **Unsafe symlink or path traversal** | **Abort**. Reject symlink resolution pointing outside parent boundary. |

Directory merging is strictly rejected for the initial CLI release.

#### Parent-Filesystem Staging & Atomic Publish

1. **Resolve Canonical Path**: Enforce npm package naming rules; resolve absolute canonical path; reject path traversal (`..`, null bytes); reject Windows reserved device names (`CON`, `PRN`, `AUX`, `NUL`, `COM1-9`, `LPT1-9`); verify target does not resolve through an unsafe symlink.
2. **Apply Directory Policy**: Check destination. If it exists and is non-empty, abort immediately.
3. **Parent-Filesystem Staging**: Rather than staging in `os.tmpdir()` (which often resides on a separate `tmpfs` or partition, causing `EXDEV` cross-device errors), create the temporary staging directory **inside the destination's parent filesystem**:
   `path.join(path.dirname(canonicalDestination), `.rovixjs-staging-${randomUUID()}`)`.
   Because staging and destination reside on the exact same filesystem volume, directory publishing via `fs.rename` is an atomic namespace pointer swap on POSIX and supported filesystems.
4. **Render Templates in Staging**: Render base and database templates entirely inside staging with POSIX import path normalization.
5. **Verify Manifests & File Integrity**: Parse rendered `package.json` and `tsconfig.json` to guarantee syntax validity before file transfer.
6. **Atomically Rename to Destination**: Rename the verified staging directory to the destination (`fs.rename`). Never copy incomplete files directly into the destination.
7. **Handle Platform Limitations & Interruption**:
   - Universal atomicity across all filesystems is not claimed; certain network shares (NFS, SMB) and Windows file locking semantics may restrict atomic directory renames. If atomic rename cannot be completed, fail safely, clean up staging, and explain the recovery behavior.
   - Register `SIGINT`, `SIGTERM`, and error handlers. Clean temporary staging on failure. Leave destination directory untouched if an error occurs during generation.
8. **Decoupled Package Manager Execution (`CLI-008`)**: Package manager install (`pnpm install`, `npm install`, `yarn install`) runs _after_ filesystem generation succeeds. If dependency installation fails (network/registry outage), the project files remain intact at the destination and the CLI prints clear, actionable recovery instructions.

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

### 6. Security Defaults & Boundaries

1. **CORS Invariant**: CORS must never default to unrestricted wildcard origins (`*`) when credentials are enabled. Wildcard with credentials is an invalid configuration rejected by browser security models.
2. **Rate Limiting Reality**: In-memory sliding-window rate limiting is designed for single-process protection against trivial flooding; it must **not** be marketed as distributed DDoS protection. Distributed deployments require shared infrastructure (e.g., Redis/Valkey rate-limit stores) or edge-level rate limiting / WAF.
3. **Health Endpoint Information Hygiene**: Health endpoints must never expose database passwords, connection strings, internal exception stack traces, or sensitive infrastructure topologies.
4. **Liveness Probe (`/health/live`)**: Indicates event-loop responsiveness. **Must not check external dependencies or databases**, preventing container orchestrator restart storms during transient database failover.
5. **Readiness Probe (`/health/ready`)**: Indicates traffic readiness. In Database Starters, executes an automated database ping check (`connection.healthCheck()`). Returns 200 OK when ready, 503 Service Unavailable with redacted diagnostics when degraded.
6. **Graceful Shutdown**: Core `ResourceManager` drains HTTP requests and executes reverse-order disposal of database connection pools under configured timeout.
7. **Developer Customization**: Security configuration must support deliberate developer customization without silently weakening defaults.

### 7. Rejection of NestJS Modules & Controllers

The CLI explicitly rejects `rovix generate module` and `rovix generate controller`. RovixJS is feature-oriented and function-first. The developer CLI will provide:

- `rovix generate feature <name>`
- `rovix generate route <name>`
- `rovix generate service <name>`
- `rovix generate middleware <name>`

---

## Consequences

### Positive

- Scaffolder operates reliably across Windows, macOS, and Linux, eliminating cross-device `EXDEV` move failures by staging inside the destination's parent filesystem.
- Half-created projects and accidental overwriting of user files are prevented by transactional staging and strict existing-directory policies.
- All database choices generate real, verified, differentiated file structures and scripts.
- Security defaults are accurate, defensive, and free from misleading infrastructure DDoS claims.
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
