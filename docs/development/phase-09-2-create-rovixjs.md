# Phase 09.2 Standalone Initializer (`create-rovixjs`)

Status: Implemented and locally validated  
Date: 2026-11-11  
Authority: `ROVIXJS_MASTER_SPEC.md` (`CLI-001`, `CLI-002`, `CLI-005`, `CLI-006`, `CLI-007`, `CLI-008`), `docs/architecture/DECISIONS.md` (`ADR-017`, `ADR-032`), `docs/architecture/adr/adr-032-phase-09-cli-architecture.md`, `docs/architecture/phase-09-cli-project-generator-design.md`.

## Scope

Phase 09.2 delivers the standalone project initializer and scaffolding package `create-rovixjs` (`packages/create-rovixjs`). The package enables developers to rapidly bootstrap complete, production-ready, runnable RovixJS applications with zero runtime dependencies. It supports interactive prompts via built-in `node:readline/promises`, deterministic CLI flags, JSON plan files, transactional parent-filesystem staging, existing directory safety guards, automated package manager detection and invocation, Git repository initialization, and diagnostic reporting.

In strict adherence to ADR-032, `create-rovixjs` is solely an initializer and scaffolding engine. Developer tooling commands (`rovix generate ...`, `rovix doctor`) remain in the future scope of Phase 09.3 (`@rovixjs/cli`).

---

## Requirement Checklist

| Requirement | Description                                      | Implementation                                                                                                                                                                                                                                                                                                             | Verification                                                             |
| :---------- | :----------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------- |
| **CLI-001** | Zero-dependency standalone initializer           | Package `create-rovixjs` has zero runtime `dependencies` in `package.json`, relying entirely on Node.js built-ins (`node:fs/promises`, `node:path`, `node:readline/promises`, `node:child_process`, `node:util`).                                                                                                          | Verified by manifest inspection and `pnpm validate:packages`.            |
| **CLI-002** | Interactive terminal wizard                      | `runInteractiveWizard` provides step-by-step interactive prompts for project name, starter template, database ORM, SQL dialect, package manager, dependency installation, and Git initialization with Ctrl+C safety.                                                                                                       | Verified via programmatic CLI options and wizard tests.                  |
| **CLI-005** | Starter templates (Minimal vs Database)          | Generates complete, runnable applications: Minimal Starter (stateless, zero DB packages) and Database Starters (Prisma, Drizzle, Mongoose). All generated code strictly adheres to RovixJS contracts (RFC 7807 error handling, `securityPreset`, lifecycle shutdown).                                                      | Verified in `tests/cli-rendering.test.ts` and `tests/cli-smoke.test.ts`. |
| **CLI-006** | Deterministic non-interactive flags & JSON plans | Full support for automated CI/CD and scripted environments via `--yes`, `-y`, `--starter`, `--database`, `--dialect`, `--package-manager`, `--install`/`--skip-install`, `--git`/`--skip-git`, `--dry-run`, and declarative `--plan <file.json>`.                                                                          | Verified in `tests/cli-unit.test.ts`.                                    |
| **CLI-007** | Transactional parent-filesystem staging          | Generates templates into a sibling temporary folder (`.rovixjs-staging-<uuid>`) within the target's parent directory, verifies integrity (`package.json`, `tsconfig.json`, `src/server.ts`, `src/app.ts`), and atomically publishes via `fs.rename`. Automatic cleanup on failure or process signal (`SIGINT`, `SIGTERM`). | Verified in `tests/cli-staging.test.ts`.                                 |
| **CLI-008** | Decoupled package manager & Git integration      | Detects active package manager (`npm_config_user_agent` -> pnpm > yarn > npm) and safely spawns install commands. Package manager or Git failures do not abort or roll back valid scaffolded files; actionable manual recovery steps are displayed.                                                                        | Verified in `tests/cli-unit.test.ts` and `package-manager.ts`.           |

---

## Architecture & Design Highlights

### 1. Zero Runtime Dependencies

`create-rovixjs` contains zero external dependencies in its runtime bundle. All operations are powered by standard Node.js APIs:

- CLI argument parsing via `node:util.parseArgs`.
- Interactive prompts via `node:readline/promises`.
- Subprocess execution via `node:child_process.execFile` and `spawnSync`.
- Cryptographic staging suffixes via `node:crypto.randomUUID`.
- Terminal color formatting via standard ANSI escape sequences with `NO_COLOR` and `isTTY` auto-detection.

### 2. Transactional Staging (`CLI-007`)

To guarantee zero partial writes or half-scaffolded projects:

1. **Sibling Staging**: A staging folder `.rovixjs-staging-<uuid>` is created inside `path.dirname(targetDirectory)`. Because staging and target reside on the same filesystem volume, `fs.rename` is an atomic inode pointer update rather than an expensive recursive cross-device copy.
2. **Integrity Gate**: Staged files are verified before publishing: critical entry points must exist, `package.json` must be valid JSON with `name` and `"type": "module"`, and `tsconfig.json` must be non-empty.
3. **Atomic Move**: Once verified, `fs.rename(staging, destination)` publishes the project in a single atomic filesystem step.
4. **Signal Handlers**: Handlers for `SIGINT` and `SIGTERM` ensure temporary staging directories are pruned if the process is terminated mid-generation.

### 3. Existing Directory Policy

`create-rovixjs` will **never** overwrite or merge into directories containing user files:

- If the directory does not exist: Allowed.
- If the directory exists and is empty: Allowed.
- If the directory exists and contains any files or directories: Immediately aborted with an actionable diagnostic message.

### 4. Starter Template Alignments

- **Minimal Starter**:
  - Stateless, zero database dependencies.
  - Production security headers and rate limiting via `@rovixjs-internal/security` preset (`securityPreset`).
  - Centralized RFC 7807 Problem Details error translation via `http.handleRequestError` (`createHttpErrorHandler`).
  - Isolated liveness probe (`/health/live`) and readiness probe (`/health/ready`).
  - Domain feature example (`/api/greeting`) with structured response.
- **Database Starters**:
  - **Prisma**: Configures `schema.prisma` with selected SQL dialect, registers `createPrismaFeature`, injects `getPrismaToken()`, provides migration scripts (`db:generate`, `db:migrate`, `db:studio`), and database-aware readiness health checks.
  - **Drizzle ORM**: Configures `drizzle.config.ts`, `schema.ts`, dialect driver (`pg`, `mysql2`, `better-sqlite3`), registers `createDrizzleFeature`, injects `getDrizzleToken()`, and provides migration scripts.
  - **Mongoose**: Configures document schema, registers `createMongooseFeature`, injects models via `getMongooseModelToken()`, and provides connection-state readiness health checks.

---

## Verification & Validation Evidence

### Test Suites

All tests pass with 100% success rate:

```sh
pnpm test
```

- `tests/cli-unit.test.ts`: 16 tests covering project name validation (npm naming rules, 214-char limit, null bytes, traversal, Windows reserved names), path resolution, package manager detection, CLI argument parsing, and plan compilation.
- `tests/cli-staging.test.ts`: 6 tests covering directory evaluation (absent, empty, non-empty abort), sibling staging path resolution, atomic publication, signal cleanup, and staging integrity verification.
- `tests/cli-rendering.test.ts`: 6 tests verifying Minimal, Prisma, Drizzle, and Mongoose template rendering, package manifest dependencies, scripts, configuration files, and dry-run execution.
- `tests/cli-smoke.test.ts`: 1 end-to-end integration test programmatically scaffolding the Minimal Starter, dynamically loading the generated application, booting the HTTP server on port 0, verifying `/health/live`, `/health/ready`, and `/api/greeting` JSON responses, and safely shutting down.

Total repository tests: **342 passed** across 29 test files.

### Workspace & Packaging Gates

- `pnpm format:check`: Passed with zero code style issues.
- `pnpm lint`: Passed with zero warnings and zero errors (`eslint . --max-warnings 0`).
- `pnpm typecheck`: Passed with zero errors (`tsc -b --pretty false`).
- `pnpm validate:packages`: Validated all 11 packed packages in an isolated ESM and TypeScript consumer.
- `pnpm validate:workspace`: Validated all 13 workspace projects.
