# RovixJS CLI Documentation & Practical Tutorials

This guide documents the official RovixJS command-line tools—**`create-rovixjs`** (project initializer) and **`@rovixjs/cli`** (`rovix`, developer generators and diagnostics)—and walks you through building real RovixJS applications step by step.

> **Authority & Workspace Note**
>
> Architectural decisions and specifications for the CLI live in [Phase 09 CLI & Project Generator Design](./phase-09-cli-project-generator-design.md), [ADR-032](./adr/adr-032-phase-09-cli-architecture.md), [ADR-036](./adr/adr-036-phase-09-cli-starter-generator-modernization.md), and [ADR-038](./adr/adr-038-official-cli-application-startup-and-build.md).
>
> RovixJS packages are currently unpublished at version `0.0.0`. Inside the workspace, `create-rovixjs` defaults to the private `@rovixjs-internal/*` package scope unless `--package-scope @rovixjs` or `ROVIXJS_PUBLIC_PACKAGES=true` is set, while `rovix generate` automatically detects the scope declared in your project's `package.json`.

---

## Table of Contents

- [CLI Overview](#cli-overview)
- [Installation and Usage](#installation-and-usage)
- [Creating a Project](#creating-a-project)
- [CLI Options and Flags](#cli-options-and-flags)
- [Available Commands](#available-commands)
- [Code Generators](#code-generators)
- [Project Structure](#project-structure)
- [Practical Tutorials](#practical-tutorials)
  - [Tutorial 1 — Create Your First RovixJS Project](#tutorial-1--create-your-first-rovixjs-project)
  - [Tutorial 2 — Create a Database-Ready Application](#tutorial-2--create-a-database-ready-application)
  - [Tutorial 3 — Generate Application Components](#tutorial-3--generate-application-components)
  - [Tutorial 4 — Build a Small Feature Step by Step](#tutorial-4--build-a-small-feature-step-by-step)
  - [Tutorial 5 — CLI Help, Diagnostics and Troubleshooting](#tutorial-5--cli-help-diagnostics-and-troubleshooting)
- [Troubleshooting](#troubleshooting)
- [Frequently Asked Questions](#frequently-asked-questions)

---

## CLI Overview

RovixJS separates initial project creation from ongoing in-project developer tooling using two zero-dependency packages:

| Package | Executable | Purpose |
| :--- | :--- | :--- |
| `create-rovixjs` | `create-rovixjs` | Standalone project initializer. Runs an interactive wizard or non-interactive flags/JSON plans, stages files safely in the destination parent directory, and optionally installs dependencies and initializes Git. |
| `@rovixjs/cli` (`@rovixjs-internal/cli`) | `rovix` | Project-level developer CLI installed as a `devDependency` in generated projects. Runs and builds applications (`rovix start`, `rovix build`), generates typed TypeScript components (`rovix generate`), statically inspects workspaces (`rovix inspect`), and audits project health (`rovix doctor`). |

### Key Design Principles

1. **Zero third-party runtime dependencies**: Both CLIs use only Node.js built-in modules (`node:fs/promises`, `node:path`, `node:readline/promises`, `node:util`, `node:child_process`, `node:crypto`).
2. **Unified application startup & build lifecycle (`ADR-038`)**: Standard project scripts (`start`, `start:dev`, `start:debug`, `start:prod`, `build`) delegate directly to the single official `rovix` CLI (`rovix start`, `rovix build`), with zero shell-command concatenation and safe `SIGINT`/`SIGTERM` child-process cleanup.
3. **No mandatory decorators or runtime reflection**: Generated code follows RovixJS's feature-oriented, function-first hybrid architecture with optional constructor injection via `static readonly inject = [...] as const`.
4. **Transactional safety**: `create-rovixjs` never merges into non-empty directories, and `rovix generate` never overwrites existing files unless you explicitly pass `--overwrite`.

---

## Installation and Usage

### Prerequisites

- **Node.js**: `>= 18.3.0` (Node.js 20 LTS or 22+ LTS recommended).
- **Package manager**: `pnpm` (recommended), `npm`, or `yarn`.

### Running `create-rovixjs` (No Global Install Needed)

You do not install `create-rovixjs` permanently. Invoke it directly with your package manager:

```bash
# npm
npx create-rovixjs@latest my-api
# or
npm create rovixjs@latest my-api

# pnpm
pnpm create rovixjs my-api

# yarn
yarn create rovixjs my-api
```

> **Note for `npm create` with flags**: When passing flags with `npm create`, place `--` before the flags so npm forwards them to `create-rovixjs`:
> ```bash
> npm create rovixjs@latest -- my-api --starter minimal --yes
> ```

### Running `rovix` Inside a Project

Projects scaffolded by `create-rovixjs` already include `@rovixjs-internal/cli` (or `@rovixjs/cli`) in `devDependencies` and a `"generate": "rovix"` script in `package.json`. Global installation is not required.

If you are adding the CLI manually to an existing RovixJS project:

```bash
pnpm add -D @rovixjs/cli
# or: npm install --save-dev @rovixjs/cli
# or: yarn add -D @rovixjs/cli
```

Run `rovix` locally with your package manager:

```bash
# pnpm
pnpm exec rovix <command> [options]

# npm
npm exec -- rovix <command> [options]

# yarn
yarn rovix <command> [options]
```

Or use the generated `package.json` script:

```bash
pnpm run generate -- generate feature users
npm run generate -- generate feature users
yarn generate generate feature users
```

---

## Creating a Project

You can create a RovixJS project in three ways:

### 1. Interactive Terminal Wizard

Run `create-rovixjs` without `--yes` in an interactive terminal to step through the guided prompts:

```bash
npx create-rovixjs@latest
```

The wizard prompts for:

1. **Project name** (default: `my-app`) — validated against npm package naming rules.
2. **Starter template**:
   - `1) Minimal Starter` (`minimal`) — stateless HTTP service, zero database dependencies.
   - `2) Database Starter` (`database`) — includes ORM/ODM integration and database-aware health checks.
3. **Database integration** *(only when `database` starter is selected)*:
   - `1) Prisma` (`prisma`)
   - `2) Drizzle ORM` (`drizzle`)
   - `3) Mongoose` (`mongoose`)
4. **SQL dialect** *(only when `prisma` or `drizzle` is selected)*:
   - `1) PostgreSQL` (`postgresql`)
   - `2) MySQL` (`mysql`)
   - `3) SQLite` (`sqlite`)
5. **Package manager**: auto-detects `pnpm`, `yarn`, or `npm` from the active user agent or installed binaries.
6. **Install dependencies now?** (`Y/n`).
7. **Initialize git repository?** (`Y/n`).

### 2. Non-Interactive CLI Flags

Pass `--yes` (`-y`) with explicit flags for reproducible scripts or CI/CD:

```bash
npx create-rovixjs my-api --starter minimal --package-manager pnpm --yes
```

```bash
npx create-rovixjs my-db-api \
  --starter database \
  --database drizzle \
  --dialect postgresql \
  --package-manager pnpm \
  --yes
```

### 3. Declarative JSON Plan (`--plan`)

Store project choices in a JSON file (for example, `project.plan.json`):

```json
{
  "projectName": "billing-service",
  "targetDirectory": "./billing-service",
  "starter": "database",
  "database": "drizzle",
  "dialect": "postgresql",
  "packageManager": "pnpm",
  "installDependencies": true,
  "initializeGit": true
}
```

Then execute:

```bash
npx create-rovixjs --plan ./project.plan.json
```

You can combine `--plan ./project.plan.json --dry-run` to preview the file count and plan summary without writing to disk.

---

## CLI Options and Flags

### `create-rovixjs` Options

> **Important distinction**: `--starter` selects the application archetype (`minimal` or `database`). When `--starter database` is selected, `--database` selects the ORM/ODM (`prisma`, `drizzle`, or `mongoose`), and `--dialect` selects the SQL dialect (`postgresql`, `mysql`, or `sqlite`) for Prisma and Drizzle.

| Flag | Short | Values / Type | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `--starter <type>` | `-s` | `minimal` \| `database` | `minimal` | Starter template archetype |
| `--database <orm>` | `-d` | `prisma` \| `drizzle` \| `mongoose` | `prisma` *(when `--starter database`)* | Database ORM/ODM integration |
| `--dialect <dialect>` | — | `postgresql` \| `mysql` \| `sqlite` | `postgresql` *(for `prisma` / `drizzle`)* | SQL database dialect |
| `--package-manager <pm>` | `-p` | `pnpm` \| `npm` \| `yarn` | Auto-detected | Package manager for `install` and `README.md` scripts |
| `--install` | — | boolean | `true` | Run `<pm> install` after scaffolding |
| `--skip-install` / `--no-install` | — | boolean | — | Skip dependency installation |
| `--git` | — | boolean | `true` | Run `git init`, `git add -A`, and initial commit |
| `--skip-git` / `--no-git` | — | boolean | — | Skip Git initialization |
| `--plan <file.json>` | — | file path | — | Load a declarative JSON `ProjectPlan` (runs non-interactively) |
| `--yes` | `-y` | boolean | `false` | Skip interactive wizard and accept flag/default choices |
| `--dry-run` | — | boolean | `false` | Validate and simulate scaffolding without writing to disk |
| `--package-scope <scope>` | — | `@rovixjs` \| `@rovixjs-internal` | `@rovixjs-internal` *(unless `ROVIXJS_PUBLIC_PACKAGES=true`)* | Override framework package import scope |
| `--help` | `-h` | boolean | — | Display help message |
| `--version` | `-v` | boolean | — | Display `create-rovixjs` version |

### `rovix generate` (`rovix g`) Options

| Flag | Short | Values / Type | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `--style <style>` | `-s` | `functional` \| `class` | Varies by generator | Select functional or class-based template |
| `--directory <path>` | `-d` | relative path | Varies by generator | Custom output directory inside the project root |
| `--cwd <path>` | — | directory path | Current working directory | Target project directory |
| `--overwrite` | — | boolean | `false` | Overwrite destination file if it already exists |
| `--dry-run` | — | boolean | `false` | Preview files that would be generated without writing |
| `--package-scope <scope>` | — | `@rovixjs` \| `@rovixjs-internal` | Auto-detected from `package.json` | Override framework package import scope |
| `--help` | `-h` | boolean | — | Display `rovix generate` help |

### `rovix doctor` Options

| Flag | Short | Description |
| :--- | :--- | :--- |
| `--cwd <path>` | — | Inspect a target directory instead of the current working directory |
| `--json` | — | Emit machine-readable JSON diagnostics report |
| `--help` | `-h` | Display `rovix doctor` help |

---

## Available Commands

### `create-rovixjs`

```text
create-rovixjs [project-directory] [options]
```

Creates a new RovixJS project in a new or empty directory using sibling-directory staging and atomic directory rename.

### `rovix`

| Command | Alias | Description |
| :--- | :--- | :--- |
| `rovix start [options]` | — | Start the application in development, watch (`--watch`), debug (`--debug`), or production (`--prod`) mode |
| `rovix build [options]` | — | Compile the TypeScript project to `dist/` (or execute configured `rovix.buildScripts`) |
| `rovix generate <type> <name> [options]` | `rovix g <type> <name> [options]` | Generate a typed RovixJS component (`controller`, `route`, `service`, `repository`, `middleware`, `guard`, `validator`, or `feature`) |
| `rovix doctor [options]` | — | Run read-only diagnostics on project root, dependencies, `tsconfig.json`, `.env` files, directory layout, and Node.js runtime |
| `rovix inspect [options]` | — | Statically scan workspace routes, features, DI tokens, and diagnostics without executing code |
| `rovix protocol [options]` | — | Output CLI protocol version (`v1.0.0`) and capabilities |
| `rovix help` | `--help`, `-h` | Display main CLI help |
| `rovix version` | `--version`, `-v` | Display installed `rovix` CLI version |

### `rovix start` Options

| Flag | Short | Values / Type | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `--watch` | `-w` | boolean | `false` | Watch source files and restart cleanly on changes |
| `--debug` | — | `[port\|host:port]` | `127.0.0.1:9229` | Enable Node.js inspector bound to loopback by default |
| `--inspect` | — | `[port\|host:port]` | `127.0.0.1:9229` | Enable Node.js inspector (alias for `--debug`) |
| `--inspect-brk` | — | `[port\|host:port]` | `127.0.0.1:9229` | Enable Node.js inspector and break before user code |
| `--prod` | — | boolean | `false` | Execute compiled production build and set `NODE_ENV=production` |
| `--port` | `-p` | `0..65535` | — | Override `PORT` environment variable for the application |
| `--host` | `-H` | hostname / IP | — | Override `HOST` environment variable for the application |
| `--entry` | `-e` | relative path | Auto-detected | Explicit entry point (`src/server.ts`, `src/main.ts`, etc.) |
| `--tsconfig` | — | relative path | `tsconfig.json` | Custom TypeScript configuration file |
| `--cwd` | — | directory path | Current directory | Target project directory |
| `--help` | `-h` | boolean | — | Display `rovix start` help |

### `rovix build` Options

| Flag | Short | Values / Type | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `--clean` | — | boolean | `false` | Remove configured `outDir` before compiling |
| `--tsconfig` | `-p` | relative path | `tsconfig.json` | Custom TypeScript configuration file |
| `--cwd` | — | directory path | Current directory | Target project directory |
| `--verbose` | — | boolean | `false` | Print resolved compiler details |
| `--help` | `-h` | boolean | — | Display `rovix build` help |

### Running Both Functional and Class-Based Applications with `rovix start`

Both architectural styles work identically with `rovix start`, `rovix build`, and `rovix start --prod`:

```ts
// Functional entry pattern (e.g., src/functional-entry.ts)
import assert from "node:assert/strict";
import { createApplication } from "@rovixjs-internal/node";

const app = createApplication({ bodyParser: true });
app.get("/health/live", (ctx) => ctx.json({ mode: "functional", ok: true }));

const addr = await app.listen(0, "127.0.0.1");
const res = await fetch(`http://${addr.host}:${String(addr.port)}/health/live`);
assert.equal(res.status, 200);
await app.shutdown();
```

```ts
// Class-based controller + constructor DI pattern (e.g., src/class-entry.ts)
import assert from "node:assert/strict";
import { defineFeature } from "@rovixjs-internal/core";
import { createApplication, type NodeHttpRequest } from "@rovixjs-internal/node";
import type { RouteContext } from "@rovixjs-internal/router";

class GreetingService {
  getGreeting(): string {
    return "Hello from class-based DI!";
  }
}

class GreetingController {
  static readonly inject = [GreetingService] as const;
  readonly #service: GreetingService;

  constructor(service: GreetingService) {
    this.#service = service;
  }

  index(ctx: RouteContext<NodeHttpRequest>) {
    return ctx.json({ message: this.#service.getGreeting() });
  }
}

const greetingFeature = defineFeature({
  name: "greeting",
  providers: [GreetingService, GreetingController],
  routes: {
    controller: GreetingController,
    prefix: "/api/greeting",
    routes: {
      "GET /": "index",
    },
  },
});

const app = createApplication({
  features: [greetingFeature],
});

const addr = await app.listen(0, "127.0.0.1");
const res = await fetch(`http://${addr.host}:${String(addr.port)}/api/greeting`);
assert.equal(res.status, 200);
await app.shutdown();
```

### Cross-Platform Compatibility (Windows, Linux, macOS)

- **Windows (PowerShell, CMD, Git Bash)**: Uses `process.execPath` directly with `pathToFileURL()` for ESM loaders (`tsx/esm`) and `ComSpec` without unsafe shell interpolation, while enforcing path-traversal boundaries on Windows backslashes and drive paths.
- **Linux & macOS**: Uses recursive `fs.watch` with automatic per-directory fallback on older kernels, debounced restarts, and clean `SIGINT`/`SIGTERM` forwarding with `SIGKILL` fallback so zero orphan processes remain.

---

## Code Generators

`rovix generate` supports 8 generator types. Every generator validates the component name against path-traversal sequences (`..`, `/`, `\`), null bytes, and Windows reserved device names (`CON`, `PRN`, `AUX`, `NUL`, `COM1`–`COM9`, `LPT1`–`LPT9`), and converts names into kebab-case filenames and PascalCase/camelCase TypeScript symbols.

| Type | Aliases | Default Style | Supported Styles | Default Output Path |
| :--- | :--- | :--- | :--- | :--- |
| `controller` | `c` | `class` | `class`, `functional` | `src/features/<name>/<name>.controller.ts` |
| `route` | `rt` | `functional` | `functional`, `class` | `src/features/<name>/<name>.route.ts` |
| `service` | `s` | `class` | `class`, `functional` | `src/features/<name>/<name>.service.ts` |
| `repository` | `r`, `repo` | `class` | `class`, `functional` | `src/features/<name>/<name>.repository.ts` |
| `middleware` | `m` | `functional` | `functional`, `class` | `src/middleware/<name>.middleware.ts` |
| `guard` | — | `functional` | `functional`, `class` | `src/guards/<name>.guard.ts` |
| `validator` | `v` | `functional` | `functional`, `class` | `src/validators/<name>.validator.ts` |
| `feature` | `f` | single template | single (`defineFeature`) | `src/features/<name>/<name>.feature.ts` |

---

## Project Structure

### Minimal Starter (`--starter minimal`)

```text
my-api/
├── .env.example
├── .gitignore
├── .prettierrc
├── package.json
├── README.md
├── tsconfig.json
├── vitest.config.ts
├── src/
│   ├── app.ts
│   ├── config.ts
│   ├── server.ts
│   └── features/
│       ├── greeting/
│       │   ├── greeting.feature.ts
│       │   └── greeting.test.ts
│       └── health/
│           ├── health.feature.ts
│           └── health.test.ts
└── tests/
    └── app.test.ts
```

### Database Starter (`--starter database`)

All database starters share the same base files (`src/server.ts`, `src/config.ts`, `src/app.ts`, `src/features/health/health.feature.ts`, `tests/app.test.ts`, `.env.example`, `tsconfig.json`, `vitest.config.ts`) and add ORM/ODM-specific database and user feature files:

- **Drizzle (`--database drizzle`)**: adds `drizzle.config.ts`, `src/database/schema.ts`, `src/database/connection.ts`, `src/features/users/users.service.ts`, `src/features/users/users.feature.ts`.
- **Prisma (`--database prisma`)**: adds `prisma/schema.prisma`, `src/database/prisma.ts`, `src/features/users/users.service.ts`, `src/features/users/users.feature.ts`.
- **Mongoose (`--database mongoose`)**: adds `src/database/models/user.model.ts`, `src/database/connection.ts`, `src/features/users/users.service.ts`, `src/features/users/users.feature.ts`.

---

## Practical Tutorials

---

### Tutorial 1 — Create Your First RovixJS Project

#### What You Will Build

A stateless RovixJS HTTP API (`my-api`) with:

- Centralized security headers, CORS, and rate limiting (`securityPreset`).
- Streaming request body parsing (`bodyParser: true`).
- W3C distributed tracing and metrics middleware (`observability()`).
- RFC 7807 Problem Details error handling (`createHttpErrorHandler`).
- Health check endpoints (`GET /health/live`, `GET /health/ready`) and a greeting feature (`GET /api/greeting`, `POST /api/greeting`).
- Preconfigured Vitest unit and HTTP end-to-end tests.

#### Commands

1. **Scaffold the Minimal Starter**:

```bash
pnpm create rovixjs my-api --starter minimal --package-manager pnpm --yes
```

- `--starter minimal`: creates a stateless application with zero database dependencies.
- `--package-manager pnpm`: configures scripts and README instructions for `pnpm` and runs `pnpm install`.
- `--yes`: skips interactive prompts and accepts the specified flags.

2. **Enter the project directory**:

```bash
cd my-api
```

3. **Run the test suite and start the dev server**:

```bash
pnpm test
pnpm run dev
```

#### Expected Generated Files

`create-rovixjs` prints the plan and generates 15 files:

```text
my-api/
├── .env.example
├── .gitignore
├── .prettierrc
├── package.json
├── README.md
├── tsconfig.json
├── vitest.config.ts
├── src/
│   ├── app.ts
│   ├── config.ts
│   ├── server.ts
│   └── features/
│       ├── greeting/
│       │   ├── greeting.feature.ts
│       │   └── greeting.test.ts
│       └── health/
│           ├── health.feature.ts
│           └── health.test.ts
└── tests/
    └── app.test.ts
```

#### Key Generated Files Explained

##### `package.json`

```json
{
  "description": "A RovixJS application built with the minimal starter",
  "name": "my-api",
  "private": true,
  "scripts": {
    "build": "tsc",
    "dev": "tsx watch src/server.ts",
    "generate": "rovix",
    "start": "node dist/src/server.js",
    "test": "vitest run",
    "typecheck": "tsc --noEmit"
  },
  "type": "module",
  "version": "0.0.0",
  "dependencies": {
    "@rovixjs-internal/core": "^0.0.0",
    "@rovixjs-internal/http": "^0.0.0",
    "@rovixjs-internal/node": "^0.0.0",
    "@rovixjs-internal/router": "^0.0.0",
    "@rovixjs-internal/security": "^0.0.0",
    "@rovixjs-internal/validation": "^0.0.0",
    "@rovixjs-internal/observability": "^0.0.0",
    "@rovixjs-internal/logger-pino": "^0.0.0"
  },
  "devDependencies": {
    "@rovixjs-internal/cli": "^0.0.0",
    "@types/node": "^24.0.0",
    "tsx": "^4.19.0",
    "typescript": "^5.6.0",
    "vitest": "^2.1.0"
  }
}
```

- `"type": "module"` configures pure Node.js ESM.
- `"generate": "rovix"` lets you run `pnpm run generate -- ...` without installing `rovix` globally.
- `"start": "node dist/src/server.js"` matches `tsconfig.json`'s `rootDir: "./"` and `outDir: "./dist"`.

##### `tsconfig.json`

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true,
    "outDir": "./dist",
    "rootDir": "./",
    "declaration": true,
    "types": ["node"]
  },
  "include": ["src/**/*", "tests/**/*"]
}
```

- `"moduleResolution": "NodeNext"` requires explicit `.js` extensions on relative TypeScript imports (for example, `import { createApp } from "./app.js"`).

##### `src/config.ts`

```ts
export interface AppConfig {
  readonly host: string;
  readonly port: number;
  readonly corsOrigin: string;
  readonly environment: string;
  readonly isDevelopment: boolean;
  readonly databaseUrl?: string | undefined;
  readonly mongoUri?: string | undefined;
}

export function loadConfiguration(): AppConfig {
  const port = Number(process.env["PORT"] ?? "3000");
  const host = process.env["HOST"] ?? "127.0.0.1";
  const corsOrigin = process.env["CORS_ORIGIN"] ?? "http://localhost:3000";
  const environment = process.env["NODE_ENV"] ?? "development";
  const isDevelopment = environment === "development";

  return Object.freeze({
    corsOrigin,
    databaseUrl: process.env["DATABASE_URL"],
    environment,
    host,
    isDevelopment,
    mongoUri: process.env["MONGODB_URI"],
    port: Number.isNaN(port) ? 3000 : port,
  });
}
```

- Reads configuration from `process.env` with safe local defaults (`127.0.0.1:3000`) and freezes the returned object (`Object.freeze`) to prevent accidental runtime mutation.

##### `src/app.ts`

```ts
import { createHttpErrorHandler, type HttpRequest } from "@rovixjs-internal/http";
import { createNodeHttpApplication, type NodeHttpRequest } from "@rovixjs-internal/node";
import { observability } from "@rovixjs-internal/observability";
import type { RouteRegistry } from "@rovixjs-internal/router";
import { securityPreset } from "@rovixjs-internal/security";
import type { AppConfig } from "./config.js";
import { greetingFeature, registerGreetingRoutes } from "./features/greeting/greeting.feature.js";
import { healthFeature, registerHealthRoutes } from "./features/health/health.feature.js";

export function createApp(config: AppConfig) {
  const errorHandler = createHttpErrorHandler({
    environment: config.isDevelopment ? "development" : "production",
  });

  return createNodeHttpApplication({
    bodyParser: true,
    configuration: { input: config, validate: (v: unknown): AppConfig => v as AppConfig },
    features: [healthFeature, greetingFeature],
    http: {
      handleRequestError: errorHandler,
      host: config.host,
      port: config.port,
    },
    observability: observability<{ readonly request: HttpRequest }>(),
    routes: (routes: RouteRegistry<NodeHttpRequest>) => {
      // 1. Centralized security preset (CORS, security headers, rate limiting)
      routes.use(
        securityPreset({
          cors: {
            credentials: true,
            origin: config.corsOrigin,
          },
          rateLimit: {
            maxRequests: 100,
            windowMs: 60_000,
          },
        }),
      );

      // 2. Mount domain feature routes
      registerHealthRoutes(routes);
      registerGreetingRoutes(routes);
    },
  });
}
```

- `createNodeHttpApplication` integrates Core's lifecycle, Router, streaming body parser (`bodyParser: true`), observability (`observability()`), and Node's HTTP server.
- `securityPreset` wires CORS, security headers, and single-process sliding-window rate limiting (`100` requests per `60_000` ms).
- `createHttpErrorHandler` converts thrown errors into `application/problem+json` (RFC 7807) responses and redacts stack traces when `environment === "production"`.

##### `src/server.ts`

```ts
import { loadConfiguration } from "./config.js";
import { createApp } from "./app.js";

async function main(): Promise<void> {
  const config = loadConfiguration();
  const app = createApp(config);

  const shutdown = async (signal: string): Promise<void> => {
    console.log(`Received ${signal}. Shutting down application...`);
    await app.shutdown();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  // initialize() registers HTTP server into Core lifecycle and calls server.listen()
  await app.initialize();
  console.log(`Server listening at http://${config.host}:${config.port}`);
}

main().catch((err: unknown) => {
  console.error("Fatal startup error:", err);
  process.exit(1);
});
```

- `app.initialize()` validates config, starts features, binds the Node HTTP server, and transitions the application state to `ready`.
- `SIGINT` and `SIGTERM` handlers trigger `app.shutdown()`, which drains active HTTP connections before closing resources.

##### `src/features/health/health.feature.ts` and `src/features/greeting/greeting.feature.ts`

`src/features/health/health.feature.ts`:

```ts
import { defineFeature } from "@rovixjs-internal/core";
import type { NodeHttpRequest } from "@rovixjs-internal/node";
import type { RouteRegistry } from "@rovixjs-internal/router";

export const healthFeature = defineFeature({
  name: "health",
});

export function registerHealthRoutes(routes: RouteRegistry<NodeHttpRequest>): void {
  // Liveness probe: checks event-loop responsiveness only. Must NOT check external services!
  routes.get("/health/live", () => ({
    body: JSON.stringify({ status: "ok", timestamp: Date.now() }),
    headers: { "content-type": "application/json" },
    statusCode: 200,
  }));

  // Readiness probe: indicates whether application is ready to accept traffic.
  routes.get("/health/ready", () => ({
    body: JSON.stringify({ status: "ready", timestamp: Date.now() }),
    headers: { "content-type": "application/json" },
    statusCode: 200,
  }));
}
```

`src/features/greeting/greeting.feature.ts`:

```ts
import { defineFeature } from "@rovixjs-internal/core";
import type { NodeHttpRequest } from "@rovixjs-internal/node";
import type { RouteRegistry } from "@rovixjs-internal/router";

export const greetingFeature = defineFeature({
  name: "greeting",
});

export function registerGreetingRoutes(routes: RouteRegistry<NodeHttpRequest>): void {
  routes.get("/api/greeting", () => ({
    body: JSON.stringify({
      message: "Hello from RovixJS!",
      timestamp: Date.now(),
    }),
    headers: { "content-type": "application/json" },
    statusCode: 200,
  }));

  routes.post("/api/greeting", async (context) => {
    const rawBody =
      typeof context.body === "object" && context.body !== null
        ? context.body
        : { received: context.body ?? null };
    return {
      body: JSON.stringify({
        data: rawBody,
        message: "Greeting received!",
        timestamp: Date.now(),
      }),
      headers: { "content-type": "application/json" },
      statusCode: 201,
    };
  });
}
```

#### Verify the Application

In one terminal, start the server:

```bash
pnpm run dev
```

Expected console output:

```text
Server listening at http://127.0.0.1:3000
```

In a second terminal, query the endpoints:

```bash
curl http://127.0.0.1:3000/health/live
# {"status":"ok","timestamp":...}

curl http://127.0.0.1:3000/api/greeting
# {"message":"Hello from RovixJS!","timestamp":...}

curl -X POST http://127.0.0.1:3000/api/greeting \
  -H "Content-Type: application/json" \
  -d '{"name":"Ada"}'
# {"data":{"name":"Ada"},"message":"Greeting received!","timestamp":...}
```

To verify type checking, production build, and tests:

```bash
pnpm run typecheck
pnpm run build
pnpm start
pnpm test
```

#### Common Mistakes and Solutions

- **Passing a path with slashes as the project name** (e.g., `create-rovixjs ./apps/my-api`): `create-rovixjs` validates the positional argument as an npm package name and rejects `/`, `\`, and `..`. `cd` into the parent directory first (`cd apps && pnpm create rovixjs my-api`) or use `--plan` with an explicit `targetDirectory`.
- **Running inside a non-empty folder**: `create-rovixjs` aborts if the destination folder already contains files. Target a new directory name or an empty directory.
- **Using `--template` or `--pm`**: Those flags do not exist. Use `--starter` and `--package-manager`.

#### Related Documentation

- [packages/create-rovixjs/README.md](../../packages/create-rovixjs/README.md)
- [Core Design](./core-design.md)
- [Routing Design](./routing-design.md)

---

### Tutorial 2 — Create a Database-Ready Application

#### What You Will Build

A database-backed RovixJS API (`my-drizzle-api`) using **`--starter database`** with **Drizzle ORM** and **PostgreSQL**, including:

- Declarative Drizzle table schema (`src/database/schema.ts`) and Drizzle Kit config (`drizzle.config.ts`).
- Database connection pool feature (`createDrizzleFeature`) with automatic teardown on shutdown.
- Constructor-injected `UserService` using `getDrizzleToken()`.
- `GET /api/users` and `POST /api/users` routes.
- Database-aware readiness probe (`GET /health/ready`) executing `SELECT 1`.

> **Important Prerequisite**: Scaffolding generates your database schema, adapter wiring, and migration scripts, **not** a running database server. Before running migrations (`db:migrate`) or calling `/api/users` and `/health/ready`, you must start a PostgreSQL instance (or switch to SQLite/MySQL/MongoDB) and configure `DATABASE_URL` in your environment.

#### Commands

```bash
pnpm create rovixjs my-drizzle-api \
  --starter database \
  --database drizzle \
  --dialect postgresql \
  --package-manager pnpm \
  --yes

cd my-drizzle-api
```

- `--starter database`: selects the database-backed starter archetype.
- `--database drizzle`: selects `@rovixjs-internal/db-drizzle` + `drizzle-orm` + `drizzle-kit`.
- `--dialect postgresql`: installs `pg` + `@types/pg` and generates PostgreSQL table definitions. (Supported alternatives: `--dialect mysql` with `mysql2`, or `--dialect sqlite` with `better-sqlite3`.)

If you prefer **Prisma** or **Mongoose**, use:

```bash
# Prisma with PostgreSQL (also supports --dialect mysql or --dialect sqlite)
pnpm create rovixjs my-prisma-api --starter database --database prisma --dialect postgresql --yes

# Mongoose with MongoDB (no --dialect flag needed)
pnpm create rovixjs my-mongo-api --starter database --database mongoose --yes
```

#### Expected Generated Files (Drizzle + PostgreSQL)

```text
my-drizzle-api/
├── .env.example
├── .gitignore
├── .prettierrc
├── drizzle.config.ts
├── package.json
├── README.md
├── tsconfig.json
├── vitest.config.ts
├── src/
│   ├── app.ts
│   ├── config.ts
│   ├── server.ts
│   ├── database/
│   │   ├── connection.ts
│   │   └── schema.ts
│   └── features/
│       ├── health/
│       │   └── health.feature.ts
│       └── users/
│           ├── users.feature.ts
│           └── users.service.ts
└── tests/
    └── app.test.ts
```

#### Generated Database & Application Files Explained

##### `.env.example`

```dotenv
# Server Configuration
PORT=3000
HOST=127.0.0.1
CORS_ORIGIN=http://localhost:3000
NODE_ENV=development

# Database Connection
DATABASE_URL="postgresql://postgres:postgres@localhost:5432/mydb"
```

Create your local `.env` file (ignored by `.gitignore`) and update `DATABASE_URL` to match your local or container PostgreSQL credentials:

```bash
cp .env.example .env
```

##### `drizzle.config.ts`

```ts
import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: "./src/database/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url: process.env["DATABASE_URL"] ?? "postgresql://postgres:postgres@localhost:5432/mydb",
  },
});
```

##### `src/database/schema.ts`

```ts
import { pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

export const users = pgTable("users", {
  id: uuid("id").defaultRandom().primaryKey(),
  email: text("email").notNull().unique(),
  name: text("name"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
```

##### `src/database/connection.ts`

```ts
import { createDrizzleFeature } from "@rovixjs-internal/db-drizzle";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema.js";

const pool = new Pool({
  connectionString:
    process.env["DATABASE_URL"] ?? "postgresql://postgres:postgres@localhost:5432/mydb",
});

export const db = drizzle(pool, { schema });

export const databaseFeature = createDrizzleFeature({
  db: { db, client: pool },
  name: "default",
});
```

- `createDrizzleFeature` registers the native `db` instance into the RovixJS DI container and hooks `pool` into Core's `ResourceManager` so connections drain and close cleanly during `app.shutdown()`.
- In accordance with ADR-017, RovixJS exposes the real Drizzle `db` client rather than wrapping queries in a generic framework abstraction.

##### `src/features/users/users.service.ts`

```ts
import { getDrizzleToken } from "@rovixjs-internal/db-drizzle";
import { eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import * as schema from "../../database/schema.js";

export class UserService {
  static readonly inject = [getDrizzleToken()] as const;
  private readonly db: NodePgDatabase<typeof schema>;

  constructor(db: NodePgDatabase<typeof schema>) {
    this.db = db;
  }

  async findAll() {
    return this.db.select().from(schema.users);
  }

  async findById(id: string) {
    const [user] = await this.db
      .select()
      .from(schema.users)
      .where(eq(schema.users["id"], id));
    return user ?? null;
  }

  async create(data: { email: string; name?: string | undefined }) {
    const [user] = await this.db.insert(schema.users).values(data).returning();
    return user;
  }
}
```

- `static readonly inject = [getDrizzleToken()] as const;` tells RovixJS's DI container what token to inject into `UserService`'s constructor at startup—no decorators or `reflect-metadata` required.

##### `src/features/users/users.feature.ts`

```ts
import { defineFeature } from "@rovixjs-internal/core";
import type { NodeHttpRequest } from "@rovixjs-internal/node";
import type { RouteRegistry } from "@rovixjs-internal/router";
import { UserService } from "./users.service.js";

export const usersFeature = defineFeature({
  name: "users",
  providers: [UserService],
});

export function registerUserRoutes(
  routes: RouteRegistry<NodeHttpRequest>,
  getUserService: () => UserService | undefined,
): void {
  routes.get("/api/users", async () => {
    const userService = getUserService();
    if (!userService) {
      return {
        body: JSON.stringify({ error: "Service unavailable" }),
        headers: { "content-type": "application/json" },
        statusCode: 503,
      };
    }
    const users = await userService.findAll();
    return {
      body: JSON.stringify(users),
      headers: { "content-type": "application/json" },
      statusCode: 200,
    };
  });

  routes.post("/api/users", async (context) => {
    const userService = getUserService();
    if (!userService) {
      return {
        body: JSON.stringify({ error: "Service unavailable" }),
        headers: { "content-type": "application/json" },
        statusCode: 503,
      };
    }
    const payload = (typeof context.body === "object" && context.body !== null
      ? context.body
      : {}) as { email?: string; name?: string };
    if (!payload.email) {
      return {
        body: JSON.stringify({ error: "Email is required" }),
        headers: { "content-type": "application/json" },
        statusCode: 400,
      };
    }
    const created = await userService.create({
      email: payload.email,
      ...(payload.name !== undefined ? { name: payload.name } : {}),
    });
    return {
      body: JSON.stringify(created),
      headers: { "content-type": "application/json" },
      statusCode: 201,
    };
  });
}
```

##### `src/features/health/health.feature.ts`

```ts
import { defineFeature } from "@rovixjs-internal/core";
import type { NodeHttpRequest } from "@rovixjs-internal/node";
import type { RouteRegistry } from "@rovixjs-internal/router";
import { sql } from "drizzle-orm";
import { db } from "../../database/connection.js";

export const healthFeature = defineFeature({
  name: "health",
});

export function registerHealthRoutes(routes: RouteRegistry<NodeHttpRequest>): void {
  // Liveness probe: checks event loop responsiveness only. Must NOT check external services!
  routes.get("/health/live", () => ({
    body: JSON.stringify({ status: "ok", timestamp: Date.now() }),
    headers: { "content-type": "application/json" },
    statusCode: 200,
  }));

  // Readiness probe: verifies database reachability before accepting traffic.
  routes.get("/health/ready", async () => {
    try {
      await db.execute(sql`SELECT 1`);
      return {
        body: JSON.stringify({ database: "healthy", status: "ready", timestamp: Date.now() }),
        headers: { "content-type": "application/json" },
        statusCode: 200,
      };
    } catch {
      return {
        body: JSON.stringify({ database: "unhealthy", status: "degraded", timestamp: Date.now() }),
        headers: { "content-type": "application/json" },
        statusCode: 503,
      };
    }
  });
}
```

- Notice the separation: `/health/live` always returns `200` if the Node.js event loop is alive, whereas `/health/ready` pings PostgreSQL and returns `503` with `{ "database": "unhealthy", "status": "degraded" }` (never exposing raw connection strings or passwords) when the database is unreachable.

##### `src/app.ts`

```ts
import { createHttpErrorHandler, type HttpRequest } from "@rovixjs-internal/http";
import { createNodeHttpApplication, type NodeHttpRequest } from "@rovixjs-internal/node";
import { observability } from "@rovixjs-internal/observability";
import { createRouter } from "@rovixjs-internal/router";
import { securityPreset } from "@rovixjs-internal/security";
import { databaseFeature } from "./database/connection.js";
import { healthFeature, registerHealthRoutes } from "./features/health/health.feature.js";
import { usersFeature, registerUserRoutes } from "./features/users/users.feature.js";
import { UserService } from "./features/users/users.service.js";
import type { AppConfig } from "./config.js";

export function createApp(config: AppConfig) {
  const errorHandler = createHttpErrorHandler({
    environment: config.isDevelopment ? "development" : "production",
  });

  const router = createRouter<NodeHttpRequest>((routes) => {
    routes.use(
      securityPreset({
        cors: {
          credentials: true,
          origin: config.corsOrigin,
        },
        rateLimit: {
          maxRequests: 100,
          windowMs: 60_000,
        },
      }),
    );

    registerHealthRoutes(routes);
    registerUserRoutes(routes, () => application.container?.get(UserService));
  });

  const application: ReturnType<typeof createNodeHttpApplication> = createNodeHttpApplication({
    bodyParser: true,
    configuration: { input: config, validate: (v: unknown): AppConfig => v as AppConfig },
    features: [databaseFeature, healthFeature, usersFeature],
    handler: (req) => router.handle(req),
    http: {
      handleRequestError: errorHandler,
      host: config.host,
      port: config.port,
    },
    observability: observability<{ readonly request: HttpRequest }>(),
  });

  return application;
}
```

#### Migrations and Running the Application

1. Ensure PostgreSQL is running and `DATABASE_URL` is configured (export it in your shell, or pass `--env-file=.env` on Node.js 20.6+).
2. Generate SQL migration files from `src/database/schema.ts` and apply them:

```bash
pnpm run db:generate
pnpm run db:migrate
```

3. Start the development server:

```bash
# If DATABASE_URL is exported in your shell:
pnpm run dev

# Or pass .env explicitly on Node.js 20.6+:
NODE_OPTIONS="--env-file=.env" pnpm run dev
```

4. Verify endpoints with a live database:

```bash
curl http://127.0.0.1:3000/health/ready
# 200 OK: {"database":"healthy","status":"ready","timestamp":...}

curl -X POST http://127.0.0.1:3000/api/users \
  -H "Content-Type: application/json" \
  -d '{"email":"ada@example.com","name":"Ada Lovelace"}'
# 201 Created: {"id":"...","email":"ada@example.com","name":"Ada Lovelace",...}

curl http://127.0.0.1:3000/api/users
# 200 OK: [{"id":"...","email":"ada@example.com","name":"Ada Lovelace",...}]
```

> **If you run without a live database**: `tests/app.test.ts` tests `GET /health/live` (which succeeds without a database), whereas `GET /health/ready` returns `503 Service Unavailable` (`{"database":"unhealthy","status":"degraded",...}`) until PostgreSQL is reachable.

#### Prisma & Mongoose Differences at a Glance

| Aspect | Drizzle (`--database drizzle`) | Prisma (`--database prisma`) | Mongoose (`--database mongoose`) |
| :--- | :--- | :--- | :--- |
| Schema / Model files | `drizzle.config.ts`, `src/database/schema.ts` | `prisma/schema.prisma` | `src/database/models/user.model.ts` |
| Feature wiring | `src/database/connection.ts` (`createDrizzleFeature`) | `src/database/prisma.ts` (`createPrismaFeature`) | `src/database/connection.ts` (`createMongooseFeature`) |
| DI token in service | `getDrizzleToken()` | `getPrismaToken()` | `getMongooseToken()`, `getMongooseModelToken("User")` |
| Env variable | `DATABASE_URL` | `DATABASE_URL` | `MONGODB_URI` |
| Database scripts | `db:generate`, `db:migrate`, `db:studio` | `db:generate`, `db:migrate`, `db:studio` | *(No SQL migrations)* |

#### Common Mistakes and Solutions

- **Using `--starter drizzle` or `--starter prisma`**: `drizzle`, `prisma`, and `mongoose` are `--database` values, not `--starter` values. Always pass `--starter database --database <orm>`.
- **Expecting `.env` to auto-load in `src/config.ts`**: Generated projects do not install `dotenv`. `drizzle-kit` and `prisma` read `.env`, while Node.js reads `process.env` directly unless you export variables in your shell or pass `--env-file=.env` (Node.js 20.6+).
- **Running `db:migrate` before starting the database service**: Migrations require an active PostgreSQL/MySQL server (except SQLite file databases).

#### Related Documentation

- [Phase 08 Database Integration Design](./phase-08-database-integration-design.md)
- [Drizzle Adapter README](../../packages/db-drizzle/README.md)
- [Prisma Adapter README](../../packages/db-prisma/README.md)
- [Mongoose Adapter README](../../packages/db-mongoose/README.md)

---

### Tutorial 3 — Generate Application Components

#### What You Will Build & Learn

How to use all 8 `rovix generate` (alias `rovix g`) component generators, inspect what each one creates on disk, preview changes with `--dry-run`, and understand both `functional` and `class` styles.

> **Package scope in snippets**: Inside a project created in this workspace, `rovix` reads `package.json` and emits `@rovixjs-internal/*` imports. In a published project using `@rovixjs/*`, it automatically emits `@rovixjs/*` imports. You can override this with `--package-scope`.

#### Preview Before Writing (`--dry-run`)

Always preview where files will be placed before writing:

```bash
pnpm exec rovix generate feature billing --dry-run
```

Output:

```text
[DRY RUN] Would generate the following files:
  + src/features/billing/billing.feature.ts
```

#### 1. `feature` (Alias: `f`)

**Command:**

```bash
pnpm exec rovix generate feature billing
```

**Generated file:** `src/features/billing/billing.feature.ts`

```ts
import { defineFeature } from "@rovixjs-internal/core";
import type { HttpResponse } from "@rovixjs-internal/http";
import type { NodeHttpRequest } from "@rovixjs-internal/node";
import type { RouteRegistry } from "@rovixjs-internal/router";

export const billingFeature = defineFeature({
  name: "billing",
});

export function registerBillingRoutes(routes: RouteRegistry<NodeHttpRequest>): void {
  routes.get("/api/billing", async (): Promise<HttpResponse> => {
    return {
      body: JSON.stringify({ feature: "billing", status: "ok", timestamp: Date.now() }),
      headers: { "content-type": "application/json" },
      statusCode: 200,
    };
  });
}
```

**How it fits:** Declares a domain boundary (`defineFeature`) and an accompanying route registration helper you can call inside `routes: (routes) => { ... }` in `src/app.ts` (and pass `billingFeature` in `features: [...]`).

#### 2. `route` (Alias: `rt`)

**Command (default `functional` style):**

```bash
pnpm exec rovix generate route orders
```

**Generated file:** `src/features/orders/orders.route.ts`

```ts
import type { HttpResponse } from "@rovixjs-internal/http";
import type { NodeHttpRequest } from "@rovixjs-internal/node";
import type { RouteRegistry } from "@rovixjs-internal/router";

export function registerOrdersRoutes(
  routes: RouteRegistry<NodeHttpRequest>,
): void {
  routes.get("/api/orders", async (): Promise<HttpResponse> => {
    return {
      body: JSON.stringify({ message: "List orders items", timestamp: Date.now() }),
      headers: { "content-type": "application/json" },
      statusCode: 200,
    };
  });

  routes.get("/api/orders/:id", async (context): Promise<HttpResponse> => {
    return {
      body: JSON.stringify({ id: context.params["id"], message: "Get orders by id" }),
      headers: { "content-type": "application/json" },
      statusCode: 200,
    };
  });

  routes.post("/api/orders", async (context): Promise<HttpResponse> => {
    return {
      body: JSON.stringify({ message: "Created orders", received: context.body ?? null }),
      headers: { "content-type": "application/json" },
      statusCode: 201,
    };
  });
}
```

Pass `--style class` to generate `OrdersRoute` with `static readonly prefix = "/api/orders"` and `static readonly routes = { "GET /": "list", "GET /:id": "getById", "POST /": "create" } as const;`.

#### 3. `controller` (Alias: `c`)

**Command (default `class` style):**

```bash
pnpm exec rovix generate controller users
```

**Generated file:** `src/features/users/users.controller.ts`

```ts
import type { HttpResponse } from "@rovixjs-internal/http";
import type { NodeHttpRequest } from "@rovixjs-internal/node";
import type { RouteContext } from "@rovixjs-internal/router";

export class UsersController {
  async list(context: RouteContext<NodeHttpRequest>): Promise<HttpResponse> {
    void context;
    return {
      body: JSON.stringify({ message: "List users items", timestamp: Date.now() }),
      headers: { "content-type": "application/json" },
      statusCode: 200,
    };
  }

  async getById(context: RouteContext<NodeHttpRequest>): Promise<HttpResponse> {
    const id = context.params["id"];

    return {
      body: JSON.stringify({ id, message: "Get users by id" }),
      headers: { "content-type": "application/json" },
      statusCode: 200,
    };
  }
}
```

**How it fits:** Class controllers can be wired into `defineFeature({ routes: { prefix, controller, routes } })` or `app.registerController(UsersController, { prefix, routes })`, and can receive services via constructor DI (`static readonly inject = [...] as const`). Pass `--style functional` to generate `registerUsersController(routes)` instead.

#### 4. `service` (Alias: `s`)

**Command (default `class` style):**

```bash
pnpm exec rovix generate service users
```

**Generated file:** `src/features/users/users.service.ts`

```ts
export interface UsersItem {
  readonly id: string;
  readonly name: string;
}

export class UsersService {
  async findAll(): Promise<readonly UsersItem[]> {
    return [];
  }

  async findById(id: string): Promise<UsersItem | undefined> {
    return undefined;
  }

  async create(data: { readonly name: string }): Promise<UsersItem> {
    return {
      id: "item-" + Date.now().toString(),
      name: data.name,
    };
  }
}
```

Pass `--style functional` to generate `createUsersService(): UsersService`.

#### 5. `repository` (Aliases: `r`, `repo`)

**Command (default `class` style):**

```bash
pnpm exec rovix generate repository users
```

**Generated file:** `src/features/users/users.repository.ts`

```ts
export interface UsersEntity {
  readonly createdAt: Date;
  readonly id: string;
}

export class UsersRepository {
  async findById(id: string): Promise<UsersEntity | null> {
    void id;
    return null;
  }

  async save(
    entity: Omit<UsersEntity, "createdAt" | "id">,
  ): Promise<UsersEntity> {
    return {
      createdAt: new Date(),
      id: "entity-" + Date.now().toString(),
      ...entity,
    };
  }

  async delete(id: string): Promise<boolean> {
    void id;
    return true;
  }
}
```

**How it fits:** Encapsulates persistence operations cleanly for your domain feature. Pass `--style functional` to generate `createUsersRepository()`.

#### 6. `middleware` (Alias: `m`)

**Command (default `functional` style):**

```bash
pnpm exec rovix generate middleware request-logger
```

**Generated file:** `src/middleware/request-logger.middleware.ts`

```ts
import type { HttpMiddleware, HttpResponse } from "@rovixjs-internal/http";
import type { NodeHttpRequest } from "@rovixjs-internal/node";
import type { RouteContext } from "@rovixjs-internal/router";

export function createRequestLoggerMiddleware(): HttpMiddleware<
  RouteContext<NodeHttpRequest>,
  HttpResponse
> {
  return async (context, next) => {
    void context;
    // Pre-handler logic
    const start = Date.now();

    const response = await next();

    // Post-handler logic
    const duration = Date.now() - start;
    void duration;

    return response;
  };
}
```

**How it fits:** Transport-neutral middleware mounted globally via `routes.use(...)` or per-route/per-group. Pass `--style class` for `RequestLoggerMiddleware`.

#### 7. `guard`

**Command (default `functional` style):**

```bash
pnpm exec rovix generate guard auth
```

**Generated file:** `src/guards/auth.guard.ts`

```ts
import { UnauthorizedError, type HttpMiddleware, type HttpResponse } from "@rovixjs-internal/http";
import type { NodeHttpRequest } from "@rovixjs-internal/node";
import type { RouteContext } from "@rovixjs-internal/router";

export interface AuthGuardOptions {
  readonly requiredRole?: string;
}

/**
 * Auth Guard
 *
 * IMPORTANT: This guard provides a structural authentication template.
 * Replace the placeholder token extraction with your verified identity provider.
 */
export function createAuthGuard(
  options: AuthGuardOptions = {},
): HttpMiddleware<RouteContext<NodeHttpRequest>, HttpResponse> {
  return async (context, next) => {
    const authHeader = context.request.headers["authorization"];

    if (typeof authHeader !== "string" || !authHeader.startsWith("Bearer ")) {
      throw new UnauthorizedError("Missing or invalid authorization header.");
    }

    const token = authHeader.slice(7).trim();
    if (token.length === 0) {
      throw new UnauthorizedError("Bearer token must not be empty.");
    }

    // Role verification hook
    if (options.requiredRole !== undefined) {
      // Validate role claims against decoded token
    }

    return next();
  };
}
```

**How it fits:** Guards are specialized HTTP middleware that throw typed `HttpError` instances (`UnauthorizedError`, `ForbiddenError`) before route handlers execute. Pass `--style class` for `AuthGuard`.

#### 8. `validator` (Alias: `v`)

**Command (default `functional` style vs `--style class`):**

```bash
pnpm exec rovix generate validator create-user
```

**Generated file:** `src/validators/create-user.validator.ts`

```ts
import { ValidationError } from "@rovixjs-internal/validation";

export interface CreateUserInput {
  readonly email?: string | undefined;
  readonly name?: string | undefined;
}

/**
 * Functional validator for CreateUser payloads.
 * Conforms to standard function validation contracts in RovixJS.
 */
export function validateCreateUser(value: unknown): CreateUserInput {
  if (typeof value !== "object" || value === null) {
    throw new ValidationError([{ message: "Payload must be a non-null object." }]);
  }

  const record = value as Record<string, unknown>;

  if (record["email"] !== undefined && typeof record["email"] !== "string") {
    throw new ValidationError([
      { message: "Field 'email' must be a string.", path: ["email"] },
    ]);
  }

  if (record["name"] !== undefined && typeof record["name"] !== "string") {
    throw new ValidationError([
      { message: "Field 'name' must be a string.", path: ["name"] },
    ]);
  }

  return {
    email: record["email"] as string | undefined,
    name: record["name"] as string | undefined,
  };
}
```

Pass `--style class` to generate `CreateUserValidator implements ValidationSchema<unknown, CreateUserInput>`, which integrates directly with `createValidationMiddleware({ body: new CreateUserValidator() })` while preserving field-level `issues` paths (`["body", "email"]`).

#### Common Mistakes and Solutions

- **Expecting `rovix generate` to edit `src/app.ts` automatically**: Generators create isolated files and do not rewrite your application bootstrap file. You explicitly wire the generated feature, middleware, or controller into `src/app.ts`.
- **Re-running a generator without `--overwrite`**: `rovix` protects existing files and exits with `Conflict: File(s) already exist ... Use --overwrite to replace.`
- **Using unsupported generator types like `module`, `dto`, or `resource`**: RovixJS uses features (`feature`), routes (`route`), controllers (`controller`), services (`service`), repositories (`repository`), middleware (`middleware`), guards (`guard`), and validators (`validator`).

#### Related Documentation

- [packages/cli/README.md](../../packages/cli/README.md)
- [Validation Contracts](../../packages/validation/src/contracts.ts)

---

### Tutorial 4 — Build a Small Feature Step by Step

#### What You Will Build

Using the `my-api` project from Tutorial 1, you will generate and wire a complete **`users`** feature with:

- Request validation (`CreateUserValidator` + `createValidationMiddleware`).
- Bearer-token route guard (`createAuthGuard`) on `POST /api/users`.
- Request logging middleware (`createRequestLoggerMiddleware`).
- Zero-decorator constructor dependency injection connecting `UsersRepository` → `UsersService` → `UsersController` inside `usersFeature`.
- Endpoints:
  - `GET /api/users` — list users
  - `GET /api/users/:id` — fetch a user by ID (throws `NotFoundError` → HTTP 404 RFC 7807)
  - `POST /api/users` — protected by `createAuthGuard()` and validated by `CreateUserValidator`

#### Step 1: Generate All Components

From inside `my-api`:

```bash
pnpm exec rovix generate validator create-user --style class
pnpm exec rovix generate repository users
pnpm exec rovix generate service users
pnpm exec rovix generate guard auth
pnpm exec rovix generate middleware request-logger
pnpm exec rovix generate controller users
pnpm exec rovix generate feature users
```

What each command creates:

- `src/validators/create-user.validator.ts` (`CreateUserValidator` class implementing `ValidationSchema`)
- `src/features/users/users.repository.ts` (`UsersRepository` class)
- `src/features/users/users.service.ts` (`UsersService` class)
- `src/guards/auth.guard.ts` (`createAuthGuard` middleware)
- `src/middleware/request-logger.middleware.ts` (`createRequestLoggerMiddleware` middleware)
- `src/features/users/users.controller.ts` (`UsersController` class)
- `src/features/users/users.feature.ts` (`usersFeature` via `defineFeature`)

#### Step 2: Implement Validation (`src/validators/create-user.validator.ts`)

Require a valid `email` string and optional `name` string:

```ts
import type { ValidationResult, ValidationSchema } from "@rovixjs-internal/validation";

export interface CreateUserInput {
  readonly email: string;
  readonly name?: string | undefined;
}

export class CreateUserValidator implements ValidationSchema<unknown, CreateUserInput> {
  validate(value: unknown): ValidationResult<CreateUserInput> {
    if (typeof value !== "object" || value === null) {
      return {
        issues: [{ message: "Payload must be a non-null object.", path: [] }],
        success: false,
      };
    }

    const record = value as Record<string, unknown>;

    if (typeof record["email"] !== "string" || !record["email"].includes("@")) {
      return {
        issues: [{ message: "Field 'email' must be a valid email address.", path: ["email"] }],
        success: false,
      };
    }

    if (record["name"] !== undefined && typeof record["name"] !== "string") {
      return {
        issues: [{ message: "Field 'name' must be a string.", path: ["name"] }],
        success: false,
      };
    }

    return {
      data: {
        email: record["email"].trim(),
        name: record["name"],
      },
      success: true,
    };
  }
}
```

#### Step 3: Implement the Repository (`src/features/users/users.repository.ts`)

For this stateless Minimal Starter tutorial, store users in an in-memory `Map` (for persistent database storage, see [Tutorial 2](#tutorial-2--create-a-database-ready-application)):

```ts
export interface UserEntity {
  readonly createdAt: Date;
  readonly email: string;
  readonly id: string;
  readonly name?: string | undefined;
}

export class UsersRepository {
  readonly #records = new Map<string, UserEntity>();

  async findAll(): Promise<readonly UserEntity[]> {
    return Array.from(this.#records.values());
  }

  async findById(id: string): Promise<UserEntity | null> {
    return this.#records.get(id) ?? null;
  }

  async save(entity: Omit<UserEntity, "createdAt" | "id">): Promise<UserEntity> {
    const created: UserEntity = {
      createdAt: new Date(),
      email: entity.email,
      id: crypto.randomUUID(),
      name: entity.name,
    };
    this.#records.set(created.id, created);
    return created;
  }

  async delete(id: string): Promise<boolean> {
    return this.#records.delete(id);
  }
}
```

#### Step 4: Wire Constructor DI in the Service (`src/features/users/users.service.ts`)

Declare `static readonly inject = [UsersRepository] as const;` so Core's DI container injects `UsersRepository` into `UsersService`:

```ts
import { UsersRepository, type UserEntity } from "./users.repository.js";

export class UsersService {
  static readonly inject = [UsersRepository] as const;
  private readonly repository: UsersRepository;

  constructor(repository: UsersRepository) {
    this.repository = repository;
  }

  async findAll(): Promise<readonly UserEntity[]> {
    return this.repository.findAll();
  }

  async findById(id: string): Promise<UserEntity | null> {
    return this.repository.findById(id);
  }

  async create(data: {
    readonly email: string;
    readonly name?: string | undefined;
  }): Promise<UserEntity> {
    return this.repository.save(data);
  }
}
```

#### Step 5: Implement the Controller (`src/features/users/users.controller.ts`)

Inject `UsersService`, use `context.json(...)` and `NotFoundError`, and read validated input with `getValidatedData`:

```ts
import { NotFoundError, type HttpResponse } from "@rovixjs-internal/http";
import type { NodeHttpRequest } from "@rovixjs-internal/node";
import type { RouteContext } from "@rovixjs-internal/router";
import { getValidatedData } from "@rovixjs-internal/validation";
import type { CreateUserInput } from "../../validators/create-user.validator.js";
import { UsersService } from "./users.service.js";

export class UsersController {
  static readonly inject = [UsersService] as const;
  private readonly usersService: UsersService;

  constructor(usersService: UsersService) {
    this.usersService = usersService;
  }

  async list(context: RouteContext<NodeHttpRequest>): Promise<HttpResponse> {
    const users = await this.usersService.findAll();
    return context.json({ users });
  }

  async getById(context: RouteContext<NodeHttpRequest>): Promise<HttpResponse> {
    const id = context.params["id"];
    if (!id) {
      throw new NotFoundError("User ID is required.");
    }

    const user = await this.usersService.findById(id);
    if (!user) {
      throw new NotFoundError(`User "${id}" was not found.`);
    }

    return context.json({ user });
  }

  async create(context: RouteContext<NodeHttpRequest>): Promise<HttpResponse> {
    const { body } = getValidatedData<{ readonly body: CreateUserInput }>(context);
    const created = await this.usersService.create(body);
    return context.json({ user: created }, 201);
  }
}
```

#### Step 6: Compose the Feature (`src/features/users/users.feature.ts`)

Register providers and declarative feature routes, attaching `createAuthGuard()` and `createValidationMiddleware()` to `POST /`:

```ts
import { defineFeature } from "@rovixjs-internal/core";
import { createValidationMiddleware } from "@rovixjs-internal/validation";
import { createAuthGuard } from "../../guards/auth.guard.js";
import { CreateUserValidator } from "../../validators/create-user.validator.js";
import { UsersController } from "./users.controller.js";
import { UsersRepository } from "./users.repository.js";
import { UsersService } from "./users.service.js";

export const usersFeature = defineFeature({
  name: "users",
  providers: [UsersRepository, UsersService, UsersController],
  routes: {
    controller: UsersController,
    prefix: "/api/users",
    routes: {
      "GET /": "list",
      "GET /:id": "getById",
      "POST /": {
        action: "create",
        middleware: [
          createAuthGuard(),
          createValidationMiddleware({ body: new CreateUserValidator() }),
        ],
      },
    },
  },
});
```

- When `createNodeHttpApplication` initializes `features`, `compileFeatureRoutes` resolves `UsersController` from the DI container (automatically resolving `UsersService` and `UsersRepository`) and mounts `/api/users` and `/api/users/:id` onto the application router.

#### Step 7: Mount the Feature and Middleware in `src/app.ts`

```ts
import { createHttpErrorHandler, type HttpRequest } from "@rovixjs-internal/http";
import { createNodeHttpApplication, type NodeHttpRequest } from "@rovixjs-internal/node";
import { observability } from "@rovixjs-internal/observability";
import type { RouteRegistry } from "@rovixjs-internal/router";
import { securityPreset } from "@rovixjs-internal/security";
import { createRequestLoggerMiddleware } from "./middleware/request-logger.middleware.js";
import { healthFeature, registerHealthRoutes } from "./features/health/health.feature.js";
import { greetingFeature, registerGreetingRoutes } from "./features/greeting/greeting.feature.js";
import { usersFeature } from "./features/users/users.feature.js";
import type { AppConfig } from "./config.js";

export function createApp(config: AppConfig) {
  const errorHandler = createHttpErrorHandler({
    environment: config.isDevelopment ? "development" : "production",
  });

  return createNodeHttpApplication({
    bodyParser: true,
    configuration: { input: config, validate: (v: unknown): AppConfig => v as AppConfig },
    features: [healthFeature, greetingFeature, usersFeature],
    http: {
      handleRequestError: errorHandler,
      host: config.host,
      port: config.port,
    },
    observability: observability<{ readonly request: HttpRequest }>(),
    routes: (routes: RouteRegistry<NodeHttpRequest>) => {
      routes.use(createRequestLoggerMiddleware());
      routes.use(
        securityPreset({
          cors: {
            credentials: true,
            origin: config.corsOrigin,
          },
          rateLimit: {
            maxRequests: 100,
            windowMs: 60_000,
          },
        }),
      );

      registerHealthRoutes(routes);
      registerGreetingRoutes(routes);
    },
  });
}
```

#### Verify the Feature

1. Run typechecking and start the dev server:

```bash
pnpm run typecheck
pnpm run dev
```

2. Test every path with `curl`:

```bash
# 1. List users (empty initially) -> 200 OK
curl http://127.0.0.1:3000/api/users
# {"users":[]}

# 2. Create user without Authorization header -> 401 Unauthorized (RFC 7807)
curl -X POST http://127.0.0.1:3000/api/users \
  -H "Content-Type: application/json" \
  -d '{"email":"ada@example.com"}'
# {"code":"ROVIX_HTTP_UNAUTHORIZED","detail":"Missing or invalid authorization header.","status":401,"title":"Unauthorized","type":"https://rovixjs.dev/errors/401",...}

# 3. Create user with invalid email -> 400 Bad Request (ValidationError)
curl -X POST http://127.0.0.1:3000/api/users \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer dev-token" \
  -d '{"email":"invalid"}'
# {"code":"ROVIX_VALIDATION_ERROR","detail":"Validation failed at 'body.email': Field 'email' must be a valid email address.","invalidParams":[{"message":"Field 'email' must be a valid email address.","path":["body","email"]}],"status":400,"title":"Bad Request","type":"https://rovixjs.dev/errors/400",...}

# 4. Create valid user -> 201 Created
curl -X POST http://127.0.0.1:3000/api/users \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer dev-token" \
  -d '{"email":"ada@example.com","name":"Ada Lovelace"}'
# {"user":{"createdAt":"...","email":"ada@example.com","id":"<uuid>","name":"Ada Lovelace"}}

# 5. Fetch missing user -> 404 Not Found
curl http://127.0.0.1:3000/api/users/missing-id
# {"code":"ROVIX_HTTP_NOT_FOUND","detail":"User \"missing-id\" was not found.","status":404,"title":"Not Found","type":"https://rovixjs.dev/errors/404",...}
```

#### Common Mistakes and Solutions

- **Forgetting `static readonly inject = [...] as const` on `UsersService` or `UsersController`**: Without `inject`, the DI container invokes `new UsersController()` with zero arguments and `this.usersService` becomes `undefined`.
- **Forgetting to list `UsersRepository`, `UsersService`, and `UsersController` in `providers`**: Core DI only resolves providers registered in the feature (or global `providers`).
- **Passing a custom `handler` alongside `features[].routes`**: `createNodeHttpApplication` automatically compiles `features[].routes` when using its built-in router (as in the Minimal Starter). If you define a custom `handler: (req) => router.handle(req)`, register routes directly on that router.
- **Omitting `.js` in relative imports**: Under `"moduleResolution": "NodeNext"`, `import { UsersService } from "./users.service"` fails typechecking; always write `"./users.service.js"`.

#### Related Documentation

- [Phase 06 DI & Features](./phase-06-di-features.md)
- [ADR-029 Feature & DI System](./adr/adr-029-phase-06-di-feature-system.md)
- [ADR-033 Application & Controller API](./adr/adr-033-phase-06-controller-application-api.md)

---

### Tutorial 5 — CLI Help, Diagnostics and Troubleshooting

#### What You Will Learn

How to inspect CLI commands and versions, run `rovix doctor` in human-readable and `--json` modes, and diagnose common errors.

#### Commands and Observed Output

##### 1. Help and Version Commands

```bash
# Initializer help and version
npx create-rovixjs --help
npx create-rovixjs --version
# Output: create-rovixjs v0.0.0

# Developer CLI help and version
pnpm exec rovix --help
pnpm exec rovix generate --help
pnpm exec rovix doctor --help
pnpm exec rovix --version
# Output: rovix v0.0.0
```

##### 2. Healthy Project Audit (`rovix doctor`)

Run inside a scaffolded RovixJS project (or target another folder with `--cwd`):

```bash
pnpm exec rovix doctor
```

Observed output on a Minimal Starter project:

```text
RovixJS Doctor — Project Health & Configuration Audit

  Project Root: /path/to/my-api

  [PASS] Project Root Detection
         Identified project root at "/path/to/my-api".
         File: /path/to/my-api/package.json

  [PASS] RovixJS Project Verification
         RovixJS framework dependencies detected (scope: "@rovixjs-internal").
         File: /path/to/my-api/package.json
  ...
  [PASS] TypeScript Strictness
         TypeScript compiler options enforce strict type safety ('strict': true).
  [PASS] TypeScript Module Target
         TypeScript module target is compatible with modern Node.js ESM ("module": "NodeNext").
  [PASS] Environment Template
         Environment template '.env.example' is present.
  [PASS] Source Directory
         Standard application source directory 'src/' exists.
  [PASS] Application Entrypoint
         Recognized application entrypoint at "/path/to/my-api/src/server.ts".
  [PASS] Features Directory
         Feature-oriented modular directory 'src/features/' is present.
  [PASS] Node.js Runtime Version
         Node.js runtime version v24.20.0 satisfies engine requirement (>= 18.3.0).
  [INFO] Package Manager
         Active package manager detected: pnpm.
  [PASS] TypeScript Compiler Availability
         TypeScript compiler tooling is declared in project dependencies.

Summary:
  18 passed, 0 warnings, 0 errors, 1 informational

✔ Project configuration is healthy!
```

For CI pipelines or tooling, output structured JSON (`--json`):

```bash
pnpm exec rovix doctor --json
```

Exit code is `0` when `errorCount === 0`, and `1` when any `[ERROR]` diagnostic is reported.

##### 3. Broken Project Audit

Running `rovix doctor` in a directory missing RovixJS dependencies or `tsconfig.json` reports actionable `[ERROR]` and `[WARN]` items with `Remediation:` instructions:

```text
  [ERROR] RovixJS Project Verification
         The project does not declare any @rovixjs dependencies in package.json.
         Remediation: Install RovixJS core dependencies (e.g. '@rovixjs/core', '@rovixjs/node', '@rovixjs/router').

  [WARN] TypeScript Configuration File
         Missing tsconfig.json in project root.
         Remediation: Create a valid tsconfig.json configured with strict mode and NodeNext module resolution.
```

##### 4. Security & Input Validation Errors

```bash
# Path traversal rejected
pnpm exec rovix generate service ../escape
# Error: Service name must not contain path separators or path traversal ("..") sequences.

# Windows reserved device name rejected
pnpm exec rovix generate service CON
# Error: Service name "CON" is a Windows reserved device name and cannot be used.

# Overwrite protection
pnpm exec rovix generate service users
# Generation failed: Conflict: File(s) already exist: src/features/users/users.service.ts. Use --overwrite to replace.
```

#### Related Documentation

- [packages/cli/README.md](../../packages/cli/README.md)

---

## Troubleshooting

| Symptom / Error | Cause | Fix |
| :--- | :--- | :--- |
| `Invalid project name: Project name must not contain path separators...` | Passed a path like `./apps/my-api` to `create-rovixjs` | `cd` into the parent directory first (`cd apps && pnpm create rovixjs my-api`) or use `--plan`. |
| `Target directory "..." exists and is not empty.` | Destination already has files | Choose a new directory name or an empty directory. `create-rovixjs` never merges into existing files. |
| `Warning: Dependency installation failed` | Offline network, private registry, or missing package manager | Files on disk are intact. `cd <project>` and run `<pm> install` manually once connectivity/registry access is fixed. |
| `Error: Unknown generator type "..."` | Unsupported generator name (e.g., `module`, `dto`) | Run `rovix generate --help` to see the 8 supported types (`controller`, `route`, `service`, `repository`, `middleware`, `guard`, `validator`, `feature`). |
| `Mixed package scopes detected` in `rovix doctor` | Mixing `@rovixjs/*` and `@rovixjs-internal/*` packages | Align all RovixJS packages in `package.json` to a single scope. |
| `503 Service Unavailable` on `/health/ready` in Database Starter | Database server is stopped, unreachable, or `DATABASE_URL` / `MONGODB_URI` is wrong | Start your database service, verify `.env` / environment variables, and run migrations if needed. |
| `Error: Compiled production entry point was not found.` | Running `rovix start --prod` before compiling TypeScript output | Run `rovix build` first to compile `dist/`, then run `rovix start --prod`. |
| `Error: Cannot execute TypeScript entry ... without "tsx" or "typescript"` | Missing both `tsx` and `typescript` devDependencies | Install `tsx` and `typescript` (`pnpm add -D tsx typescript`). |
| `Cannot combine "--prod" with "--watch"` | Passed both `--prod` and `--watch` to `rovix start` | Use `rovix start --watch` for development or `rovix build && rovix start --prod` for production. |

---

## Frequently Asked Questions

**Do I need to install `create-rovixjs` or `@rovixjs/cli` globally?**

No. Run `create-rovixjs` via `npx` / `pnpm create` / `npm create` / `yarn create`, and run `rovix` locally inside your project via `pnpm exec rovix`, `npm exec -- rovix`, `yarn rovix`, or `pnpm run generate -- ...`.

**What is the difference between `--starter` and `--database`?**

`--starter` chooses the application template (`minimal` vs `database`). Only when `--starter database` is chosen does `--database` select your ORM/ODM (`prisma`, `drizzle`, or `mongoose`), and `--dialect` selects your SQL engine (`postgresql`, `mysql`, or `sqlite`).

**Does `rovix` support application startup and builds directly?**

Yes. Per [ADR-038](./adr/adr-038-official-cli-application-startup-and-build.md), `rovix start` (with `--watch`, `--debug`, `--prod`, `--port`, `--host`) and `rovix build` (with `--clean`, `--tsconfig`) are first-class commands of the single official `rovix` executable. Generated `package.json` scripts (`start`, `start:dev`, `start:debug`, `start:prod`, `build`) invoke them automatically.

**Can I mix functional routes and class-based controllers?**

Yes. RovixJS gives full parity to both styles. You can use `registerXRoutes(routes)` for lightweight functional endpoints and class-based controllers with `static readonly inject` when constructor dependency injection helps structure larger features.

**Does `rovix doctor` expose secrets from `.env`?**

No. `rovix doctor` only checks whether `.env.example` and `.env` exist; it never reads, prints, or transmits secret values or connection strings.

---

## Related Documentation

- [Documentation Hub](../README.md)
- [Getting Started with RovixJS](../guides/getting-started.md)
- [Routing and Middleware](../guides/routing-and-middleware.md)
- [Database Integration](../guides/database.md)
