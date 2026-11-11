# Phase 09.2 Independent Technical, Security & Distribution Audit

## `create-rovixjs` Standalone Initializer & Scaffolding Engine

Date: 2026-11-11  
Auditor: Independent Senior Node.js Framework Architect & Application Security Auditor  
Commit Under Audit: `4374ca1a4466b17928ee4a36319a70053429c2c8`  
Target Package: `packages/create-rovixjs/` (`create-rovixjs`)  
Authority: `ROVIXJS_MASTER_SPEC.md`, `ROADMAP.md`, `PROJECT_STATUS.md`, `docs/architecture/adr/adr-032-phase-09-cli-architecture.md`, `docs/architecture/phase-09-cli-project-generator-design.md`, `docs/development/phase-09-2-create-rovixjs.md`.

---

## 1. Executive Summary

An exhaustive technical, security, distribution, and runtime audit of the newly implemented **Phase 09.2: `create-rovixjs`** standalone initializer was conducted.

While the package achieves its core goals of zero runtime dependencies, transactional sibling-directory filesystem staging, decoupled package-manager execution, and under-100ms startup performance, **the implementation contains critical defects that prevent end-user distribution and break out-of-the-box TypeScript compilation and execution of generated applications.**

Most critically:

1. **Distribution Blocker (P0):** The generated project manifests hardcode unpublished internal monorepo package specifiers (`@rovixjs-internal/*` at `^0.0.0`). Running `npx create-rovixjs` outside this local monorepo fails immediately on `npm install` with 404/E403 errors.
2. **Build Blocker (P1):** The generated `tsconfig.json` specifies `"rootDir": "./src"` while `"include"` specifies `["src/**/*", "tests/**/*"]`. Running `npm run build` or `npm run typecheck` (`tsc`) fails immediately across all starter templates with `error TS6059: File is not under 'rootDir'`.
3. **Contract Mismatches (P1):** All four starter templates import `RouterBuilder` from `@rovixjs-internal/router` (which does not exist; the exported interface is `RouteRegistry`), configure `max` instead of `maxRequests` in `rateLimit`, and pass `timeout` into `securityPreset` (which is not an accepted option).
4. **Platform Blocker (P1):** On Windows, scaffolding into an existing empty directory fails with `EPERM: operation not permitted, rename` because Windows does not permit directory renames over existing directories.
5. **Drizzle Dialect Divergence & Runtime Crash (P1):** The Drizzle template hardcodes PostgreSQL dependencies (`pg`, `pgTable`, `node-postgres`) even when the user selects MySQL or SQLite, and passes an unparsed string to `db.execute("SELECT 1")` which crashes at runtime with `TypeError: query.getSQL is not a function`.

### Audit Verdict: **NOT APPROVED**

Phase 09.2 must be remediated according to the findings in this report before Phase 09.3 (`@rovixjs/cli`) can begin.

---

## 2. Audit Methodology

The audit was executed with zero modifications to source files on a clean working tree on branch `dev` (synchronized with `origin/dev`). The following evaluation vectors were exercised:

1. **Package Distribution & Packaging Inspection:** Inspecting `packages/create-rovixjs/package.json`, binary permissions, entry points, `files` inclusion list, tarball contents via `npm pack --dry-run`, and external installability.
2. **Clean Project Compilation & Execution:** Programmatically scaffolding all four starter templates (Minimal, Prisma, Drizzle, Mongoose) in isolated temporary directories (`os.tmpdir()`), verifying manifests, and compiling with `tsc --noEmit`.
3. **Adversarial Filesystem Security Review:** Stress-testing `validator.ts`, `directory-policy.ts`, and `staging.ts` against path traversal (`..`), Windows reserved device names (`CON`, `NUL`, etc.), null bytes, existing empty and non-empty directories, symlink boundaries, and atomic rename mechanics.
4. **Tooling & Process Execution Safety:** Analyzing subprocess invocation in `package-manager.ts` and `git.ts` for shell injection, argument injection, Windows command resolution, and failure recovery decoupling.
5. **Security & Framework Integration:** Auditing health check endpoints (`/health/live` vs `/health/ready`), error handler registration, security presets, and connection disposal.
6. **Performance & Resource Consumption:** Empirically measuring CLI startup latency, scaffolding memory RSS, and unpacked tarball size against documented architectural budgets.
7. **Test Suite Integrity:** Auditing the 29 Phase 09.2 tests for false positives and coverage blind spots.

---

## 3. Detailed Audit Findings by Category

### Category A: npm Publishing & Distribution

| Dimension                  | Inspection Result                                        | Analysis                                                                                                                                                               |
| :------------------------- | :------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Package Name**           | `create-rovixjs`                                         | Standard initializer naming compatible with `npm create rovixjs` and `npx create-rovixjs`.                                                                             |
| **Private Field**          | `"private": true`                                        | Currently marked private. Must be toggled to public upon Phase 13 release, but protects against premature release during development.                                  |
| **Binary Configuration**   | `"bin": { "create-rovixjs": "./bin/create-rovixjs.js" }` | Correct executable mapping with `#!/usr/bin/env node` shebang.                                                                                                         |
| **File Permissions**       | Git mode `100644`                                        | **Finding 10 (P2):** `bin/create-rovixjs.js` lacks the executable bit (`100755`) in Git. On Unix platforms, this may cause `EACCES: permission denied`.                |
| **Tarball Inclusion**      | 75 files, 44.1 kB packed, 208.0 kB unpacked              | All dist JavaScript, TypeScript definitions, source maps, README, and bin files included.                                                                              |
| **Engine Requirements**    | Missing `"engines"` field                                | **Finding 11 (P3):** Relies on `node:readline/promises` (Node >= 17) and `node:util.parseArgs` (Node >= 18.3.0) without declaring `"engines": { "node": ">=18.3.0" }`. |
| **Generated Dependencies** | `@rovixjs-internal/*: "^0.0.0"`                          | **Finding 1 (P0):** Generated projects depend on unpublished internal monorepo packages. External consumers cannot install them.                                       |

---

### Category B: Generated Project Compilation & Framework Contracts

All four starter templates were scaffolded into isolated temporary directories and compiled with TypeScript (`tsc --noEmit`):

#### 1. Out-of-the-Box Compilation Failure (`error TS6059`)

Every starter template generates:

- `tsconfig.json`: `"rootDir": "./src"`, `"include": ["src/**/*", "tests/**/*"]`
- Test files: `tests/app.test.ts` (outside `src/`)

Executing `tsc` fails with:

```
error TS6059: File '.../tests/app.test.ts' is not under 'rootDir' '.../src'.
'rootDir' is expected to contain all source files.
```

#### 2. Non-Existent Interface: `RouterBuilder`

Across all four templates, feature route registration files import `RouterBuilder`:

```ts
import type { RouterBuilder } from "@rovixjs-internal/router";
export function registerHealthRoutes(routes: RouterBuilder<NodeHttpRequest>): void;
```

In `@rovixjs-internal/router`, the interface is `RouteRegistry<TRequest>`. `RouterBuilder` does not exist. TypeScript fails with:

```
error TS2305: Module '"@rovixjs-internal/router"' has no exported member 'RouterBuilder'.
```

#### 3. Invalid `securityPreset` and `rateLimit` Options

In `src/app.ts` across all templates:

```ts
routes.use(
  securityPreset({
    cors: { credentials: true, origin: config.corsOrigin },
    rateLimit: { max: 100, windowMs: 60_000 },
    timeout: 30_000,
  }),
);
```

- In `@rovixjs-internal/security`, `RateLimitOptions` uses `maxRequests`, NOT `max`.
- `SecurityPresetOptions` does not accept `timeout` (`requestTimeout` is an independent middleware).
  TypeScript fails with `error TS2353: Object literal may only specify known properties`.

#### 4. Implicit `any` in Application Configuration

In `src/app.ts` for database starters:

```ts
configuration: { input: config, validate: (v) => v },
```

In strict mode, `(v) => v` fails with:

```
error TS7006: Parameter 'v' implicitly has an 'any' type.
```

---

### Category C: Filesystem Security

| Scenario                               | Tested Behavior                                           | Result                                                                                                                                   |
| :------------------------------------- | :-------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------- |
| **Path Traversal (`..`, `/`, `\`)**    | `validateProjectName("../escaped")`                       | **PASS**: Rejected with clear error.                                                                                                     |
| **Windows Reserved Devices**           | `CON`, `PRN`, `AUX`, `NUL`, `COM1-9`, `LPT1-9`, `con.txt` | **PASS**: All case-insensitive variants rejected.                                                                                        |
| **Null Bytes (`\0`)**                  | `test\0bad`                                               | **PASS**: Rejected by validator and path resolver.                                                                                       |
| **Absolute Paths**                     | `--plan` with absolute `targetDirectory`                  | **PASS**: Handled cleanly by `resolveProjectPath`.                                                                                       |
| **Existing Non-Empty Directory**       | Target directory with existing files                      | **PASS**: Generation immediately aborted. Zero user files overwritten.                                                                   |
| **Existing Empty Directory (Windows)** | Target directory created empty beforehand                 | **FAIL (Finding 5, P1)**: `staging.publish()` invokes `fs.rename`, which fails on Windows with `EPERM: operation not permitted, rename`. |
| **Symlink Boundary**                   | Symlink pointing outside root                             | **PASS**: Detected via `lstat` and `realpath`.                                                                                           |
| **Concurrent Execution**               | Two CLI instances generating in same parent               | **PASS**: Staging uses `randomUUID().slice(0, 8)` preventing folder collision.                                                           |
| **Process Interruption**               | `SIGINT` (Ctrl+C) / `SIGTERM` during staging              | **PASS**: Registered signal handlers clean up staging directory before exit code 130.                                                    |

---

### Category D: Package Manager Execution

- **Detection**: Accurately reads `process.env["npm_config_user_agent"]` with priority for `pnpm`, `yarn`, and `npm`, falling back to binary detection.
- **Subprocess Security**: Command binaries are restricted to `"npm" | "pnpm" | "yarn"`. Arguments are fixed `["install"]`. No user input is concatenated into the command string.
- **Windows Resolution**: Explicitly sets `shell: process.platform === "win32"` to resolve Windows `.cmd` batch scripts without shell injection risks.
- **Decoupled Failure**: When `pnpm install` fails (e.g. offline or missing packages), `staging.publish()` has already completed. Project files remain intact, and actionable manual recovery commands are printed.

---

### Category E: Framework & Security Integration

- **Liveness Invariant**: In all templates, `/health/live` only returns `{ status: "ok", timestamp }` without touching database connections, preventing Kubernetes restart cascades.
- **Readiness Probes**: Database starters correctly verify connectivity in `/health/ready` and return HTTP 503 on degradation.
- **Centralized Error Handling**: In all templates, `createHttpErrorHandler` is mounted on `http: { handleRequestError }` in `createNodeHttpApplication`, ensuring RFC 7807 Problem Details serialization.
- **Secret Redaction**: Environment variables use `.env.example` with generic default connection strings and no hardcoded credentials.

---

### Category F: Database-Specific Verification

#### 1. Drizzle ORM Dialect Divergence

When a user selects `--starter database --database drizzle --dialect mysql` or `--dialect sqlite`:

- `package.json` installs `pg` and `@types/pg` instead of `mysql2` or `better-sqlite3`.
- `schema.ts` generates `pgTable` from `drizzle-orm/pg-core` instead of `mysqlTable` or `sqliteTable`.
- `connection.ts` imports `Pool` from `pg` and `node-postgres` from `drizzle-orm`.
- `drizzle.config.ts` declares `dialect: "mysql"`, creating an immediate mismatch with the schema.

#### 2. Drizzle Health Check Runtime Crash

`health.feature.ts` for Drizzle executes:

```ts
await db.execute("SELECT 1");
```

In Drizzle ORM, `db.execute()` requires a `SQL` query object (`sql\`SELECT 1\``from`drizzle-orm`). Passing a string throws `TypeError: query.getSQL is not a function`.

#### 3. Database Starter Test Suite Absence

Unlike the Minimal Starter (which generates `tests/app.test.ts`), the Prisma, Drizzle, and Mongoose starters generate **zero test files**. Running `pnpm test` (`vitest run`) in any freshly scaffolded database project immediately fails with exit code 1.

---

## 4. Empirical Performance Measurements

Measured on Windows 11, Node.js v24.20.0, 64-bit:

| Metric                                | Documented Budget | Measured Result                                           | Verdict       |
| :------------------------------------ | :---------------- | :-------------------------------------------------------- | :------------ |
| **CLI Startup Latency** (`--version`) | < 100 ms          | **92.05 ms** (Avg of 5 runs; Min: 88.68ms, Max: 103.51ms) | **PASSED**    |
| **Scaffolding Memory (RSS)**          | < 50 MB RSS       | **39.25 MB RSS** (Heap: 7.07 MB)                          | **PASSED**    |
| **Scaffold Duration (Minimal)**       | Unspecified       | **39.21 ms**                                              | **EXCELLENT** |
| **Unpacked Package Size**             | < 250 KB          | **208.0 KB** (Compressed tarball: 44.1 kB)                | **PASSED**    |

---

## 5. Finding Classification Matrix

### P0 — Critical (Distribution Blocker)

#### Finding 1: Generated Projects Depend on Unpublished Internal Packages

- **Severity**: P0
- **Location**: `packages/create-rovixjs/src/templates/renderer.ts:14-21, 40-60`
- **Defect**: Generated `package.json` specifies `"@rovixjs-internal/*": "^0.0.0"`. These packages are private monorepo packages that do not exist on the public npm registry. An external consumer running `npx create-rovixjs my-app && cd my-app && npm install` fails with fatal registry errors.
- **Remediation**: Establish a clear distribution strategy: either reference official public package names (e.g. `@rovixjs/core`, `@rovixjs/node`) with release versions, or configure a local packaging/linking mechanism for development smoke testing until Phase 13.
- **Blocks Approval**: **YES**.

---

### P1 — High (Compilation, Platform & Runtime Defects)

#### Finding 2: Generated `tsconfig.json` Fails Compilation (`error TS6059`)

- **Severity**: P1
- **Location**: `packages/create-rovixjs/src/templates/base.ts:16-18`
- **Defect**: `"rootDir": "./src"` conflicts with `"include": ["src/**/*", "tests/**/*"]` because `tests/` is a sibling of `src/`. Running `tsc` or `npm run build` fails with TS6059 across all starters.
- **Remediation**: Remove `"rootDir": "./src"` or set `"rootDir": "./"` in the generated `tsconfig.json`.
- **Blocks Approval**: **YES**.

#### Finding 3: Non-Existent `RouterBuilder` Type Import Across All Templates

- **Severity**: P1
- **Location**:
  - `packages/create-rovixjs/src/templates/minimal.ts:53, 59, 114, 120`
  - `packages/create-rovixjs/src/templates/prisma.ts:68, 76, 90, 97`
  - `packages/create-rovixjs/src/templates/drizzle.ts:90, 97, 107, 114`
  - `packages/create-rovixjs/src/templates/mongoose.ts:90, 97, 107, 114`
- **Defect**: All templates import `RouterBuilder` from `@rovixjs-internal/router`. The exported interface is `RouteRegistry<TRequest>`. Fails TypeScript compilation with `error TS2305`.
- **Remediation**: Change import to `import type { RouteRegistry } from "@rovixjs-internal/router";` and type parameters as `RouteRegistry<NodeHttpRequest>`.
- **Blocks Approval**: **YES**.

#### Finding 4: Invalid Properties in `rateLimit` and `securityPreset`

- **Severity**: P1
- **Location**:
  - `packages/create-rovixjs/src/templates/minimal.ts:23, 26`
  - `packages/create-rovixjs/src/templates/prisma.ts:152, 155`
  - `packages/create-rovixjs/src/templates/drizzle.ts:172, 175`
  - `packages/create-rovixjs/src/templates/mongoose.ts:165, 168`
- **Defect**: In all templates, `rateLimit` uses `max` instead of `maxRequests`, and `securityPreset` passes `timeout` which is not a recognized property. Fails TypeScript compilation with `error TS2353`.
- **Remediation**: Use `maxRequests: 100`, and remove `timeout: 30_000` from `securityPreset`.
- **Blocks Approval**: **YES**.

#### Finding 5: Atomic Rename Fails with `EPERM` on Windows in Existing Empty Directory

- **Severity**: P1
- **Location**: `packages/create-rovixjs/src/staging.ts:81`
- **Defect**: `evaluateDestinationDirectory` allows scaffolding into an existing empty directory. However, on Windows, `fs.rename(staging, destination)` throws `EPERM` if the destination directory exists. Scaffolding into any empty folder on Windows crashes and rolls back.
- **Remediation**: In `staging.publish()`, if `destinationDirectory` already exists and is confirmed empty, remove it (`await rm(destinationDirectory, { recursive: true })`) immediately before `fs.rename`.
- **Blocks Approval**: **YES**.

#### Finding 6: Drizzle Starter Hardcodes PostgreSQL for MySQL and SQLite Dialects

- **Severity**: P1
- **Location**:
  - `packages/create-rovixjs/src/templates/drizzle.ts:25-50`
  - `packages/create-rovixjs/src/templates/renderer.ts:50-54`
- **Defect**: Selecting `--dialect mysql` or `--dialect sqlite` with Drizzle generates a PostgreSQL schema (`pgTable`, `node-postgres`, `pg`) while setting `dialect: "mysql"` in `drizzle.config.ts`.
- **Remediation**: Branch template generation in `drizzle.ts` and `renderer.ts` based on `plan.dialect` to output appropriate schema tables (`mysqlTable` / `sqliteTable`) and drivers (`mysql2` / `better-sqlite3`).
- **Blocks Approval**: **YES**.

#### Finding 7: Drizzle Health Check Passes Raw String to `db.execute`

- **Severity**: P1
- **Location**: `packages/create-rovixjs/src/templates/drizzle.ts:127`
- **Defect**: `/health/ready` executes `await db.execute("SELECT 1")`. In Drizzle ORM, `db.execute` requires a `SQL` object from `sql\`SELECT 1\``, throwing `TypeError: query.getSQL is not a function` at runtime.
- **Remediation**: Import `sql` from `drizzle-orm` and execute `await db.execute(sql\`SELECT 1\`);`.
- **Blocks Approval**: **YES**.

---

### P2 — Medium (Tooling, Compatibility & Test Quality)

#### Finding 8: Database Starters Lack Tests, Causing `npm test` Failure

- **Severity**: P2
- **Location**: `packages/create-rovixjs/src/templates/prisma.ts`, `drizzle.ts`, `mongoose.ts`
- **Defect**: No test files are generated for database starters. `vitest run` fails with exit code 1 (`No test files found`).
- **Remediation**: Generate a basic integration test (`tests/app.test.ts`) for each starter, or set `passWithNoTests: true` in generated `vitest.config.ts`.

#### Finding 9: Script `"generate": "rovix"` References Missing Executable

- **Severity**: P2
- **Location**: `packages/create-rovixjs/src/templates/renderer.ts:33`
- **Defect**: Generated `package.json` contains `"scripts": { "generate": "rovix" }`, but `rovix` / `@rovixjs/cli` is not in `devDependencies`. Running `npm run generate` fails with executable not found.
- **Remediation**: Omit the `"generate"` script until `@rovixjs/cli` is implemented in Phase 09.3.

#### Finding 10: Executable Bit Missing on `bin/create-rovixjs.js`

- **Severity**: P2
- **Location**: `packages/create-rovixjs/bin/create-rovixjs.js`
- **Defect**: Tracked in Git with mode `100644`. On Unix-like systems, direct execution may fail with `EACCES`.
- **Remediation**: Run `git update-index --chmod=+x packages/create-rovixjs/bin/create-rovixjs.js`.

---

### P3 — Low (Documentation & Quality Improvements)

#### Finding 11: Missing `"engines"` Field in Package Manifest

- **Severity**: P3
- **Location**: `packages/create-rovixjs/package.json`
- **Defect**: Uses Node 18 built-in features (`parseArgs`) without declaring engine compatibility.
- **Remediation**: Add `"engines": { "node": ">=18.3.0" }`.

---

## 6. Required Actions for Phase 09.2 Approval

Before Phase 09.2 can be approved:

1. **Remediate P1 Contract Defects in Templates:**
   - Update `base.ts` to fix `tsconfig.json` (`rootDir: "./"`).
   - Update `minimal.ts`, `prisma.ts`, `drizzle.ts`, `mongoose.ts` to replace `RouterBuilder` with `RouteRegistry<NodeHttpRequest>`.
   - Update `securityPreset` calls to use `maxRequests: 100` and remove `timeout: 30_000`.
   - Update `v => v` in `prisma.ts`, `drizzle.ts`, and `mongoose.ts` to `(v: AppConfig) => v`.
2. **Remediate P1 Platform Defect on Windows:**
   - In `staging.ts`, ensure existing empty destination directories are cleared prior to `fs.rename` so atomic rename succeeds on Windows.
3. **Remediate P1 Drizzle Defects:**
   - Branch `drizzle.ts` on `plan.dialect` for MySQL and SQLite dependencies/schemas.
   - Use `sql\`SELECT 1\`` in Drizzle readiness health check.
4. **Resolve P0 Public Dependency Architecture:**
   - Record an explicit decision on public package mapping (`@rovixjs/core` vs `@rovixjs-internal/core`) or configure appropriate staging aliases for development.
5. **Add Comprehensive Compilation Tests:**
   - Add a test that actually executes `tsc --noEmit` on all four generated project directories.
