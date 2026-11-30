# @rovixjs/cli (`rovix`)

Official developer tooling, code generators, and project diagnostics CLI for **RovixJS**, a performance-first, lightweight, production-oriented Node.js backend framework.

`@rovixjs/cli` provides the `rovix` executable for typed TypeScript code generation (`rovix generate` / `rovix g`) and read-only project diagnostics (`rovix doctor`), preserving RovixJS's function-first, feature-oriented architecture with zero runtime dependencies.

For step-by-step end-to-end tutorials (scaffolding, database setup, building a complete `users` feature, and diagnostics), see [CLI Documentation & Practical Tutorials](../../docs/architecture/cli.md).

---

## 1. Installation

Scaffolded projects created by [`create-rovixjs`](../create-rovixjs/README.md) already include `@rovixjs/cli` (or `@rovixjs-internal/cli`) in `devDependencies` and a `"generate": "rovix"` script.

To install it manually in an existing project:

```bash
# pnpm
pnpm add -D @rovixjs/cli

# npm
npm install --save-dev @rovixjs/cli

# yarn
yarn add -D @rovixjs/cli
```

---

## 2. Invocation Conventions

Global installation is not required. Invoke `rovix` locally via your package manager:

```bash
# pnpm
pnpm exec rovix <command> [options]

# npm
npm exec -- rovix <command> [options]

# yarn
yarn rovix <command> [options]
```

Or use the convenience script generated in `package.json`:

```bash
pnpm run generate -- <command> [options]
npm run generate -- <command> [options]
yarn generate <command> [options]
```

---

## 3. Available Commands

| Command                                  | Alias                             | Description                                                                                               |
| :--------------------------------------- | :-------------------------------- | :-------------------------------------------------------------------------------------------------------- |
| `rovix start [options]`                  | —                                 | Start the application in development, watch, debug, or production (`--prod`) mode                         |
| `rovix build [options]`                  | —                                 | Compile the application for production via TypeScript (`tsc`) or configured `buildScripts`                |
| `rovix generate <type> <name> [options]` | `rovix g <type> <name> [options]` | Scaffold a controller, route, service, repository, middleware, guard, validator, or feature               |
| `rovix doctor [options]`                 | —                                 | Audit project root, dependencies, `tsconfig.json`, environment templates, directory layout, and runtime   |
| `rovix inspect [options]`                | —                                 | Statically scan workspace routes, features, DI tokens, components, and diagnostics without executing code |
| `rovix protocol [options]`               | —                                 | Output CLI protocol version (`v1.0.0`), commands, generator types, and IDE integration capabilities       |
| `rovix help`                             | `--help`, `-h`                    | Display main CLI help                                                                                     |
| `rovix version`                          | `--version`, `-v`                 | Display installed CLI version (`rovix v0.0.0`)                                                            |

---

## 4. Code Generators (`rovix generate`)

`rovix generate` scaffolds strictly typed ESM TypeScript files without decorators or runtime reflection. It auto-detects `@rovixjs` vs `@rovixjs-internal` from your project's `package.json`.

### Generator Matrix

| Type         | Aliases     | Default Style   | Default Output Path                        |
| :----------- | :---------- | :-------------- | :----------------------------------------- |
| `controller` | `c`         | `class`         | `src/features/<name>/<name>.controller.ts` |
| `route`      | `rt`        | `functional`    | `src/features/<name>/<name>.route.ts`      |
| `service`    | `s`         | `class`         | `src/features/<name>/<name>.service.ts`    |
| `repository` | `r`, `repo` | `class`         | `src/features/<name>/<name>.repository.ts` |
| `middleware` | `m`         | `functional`    | `src/middleware/<name>.middleware.ts`      |
| `guard`      | —           | `functional`    | `src/guards/<name>.guard.ts`               |
| `validator`  | `v`         | `functional`    | `src/validators/<name>.validator.ts`       |
| `feature`    | `f`         | single template | `src/features/<name>/<name>.feature.ts`    |

### 4.1 Controllers (`controller`, `c`)

```bash
# Class-based controller (default)
pnpm exec rovix generate controller users

# Functional route registration
pnpm exec rovix generate controller users --style functional
```

Default class output (`src/features/users/users.controller.ts`):

```ts
import type { HttpResponse } from "@rovixjs/http";
import type { NodeHttpRequest } from "@rovixjs/node";
import type { RouteContext } from "@rovixjs/router";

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

### 4.2 Routes (`route`, `rt`)

```bash
# Functional route registration (default)
pnpm exec rovix generate route orders

# Class-based route declaration
pnpm exec rovix generate route orders --style class
```

Default functional output (`src/features/orders/orders.route.ts`):

```ts
import type { HttpResponse } from "@rovixjs/http";
import type { NodeHttpRequest } from "@rovixjs/node";
import type { RouteRegistry } from "@rovixjs/router";

export function registerOrdersRoutes(routes: RouteRegistry<NodeHttpRequest>): void {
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

### 4.3 Services (`service`, `s`)

```bash
# Class-based service (default)
pnpm exec rovix generate service users

# Functional factory service
pnpm exec rovix generate service users --style functional
```

Creates `src/features/users/users.service.ts` with `UsersService` (or `createUsersService` in functional style), ready for constructor injection via `static readonly inject = [...] as const`.

### 4.4 Repositories (`repository`, `r`, `repo`)

```bash
# Class-based repository (default)
pnpm exec rovix generate repository users

# Functional repository
pnpm exec rovix generate repository users --style functional
```

Creates `src/features/users/users.repository.ts` with `findById`, `save`, and `delete` methods decoupled from HTTP handlers.

### 4.5 Middleware (`middleware`, `m`)

```bash
# Functional middleware (default)
pnpm exec rovix generate middleware request-logger

# Class-based middleware
pnpm exec rovix generate middleware request-logger --style class
```

Creates `src/middleware/request-logger.middleware.ts` implementing transport-neutral `HttpMiddleware<RouteContext<NodeHttpRequest>, HttpResponse>`.

### 4.6 Guards (`guard`)

```bash
# Functional guard (default)
pnpm exec rovix generate guard auth

# Class-based guard
pnpm exec rovix generate guard auth --style class
```

Creates `src/guards/auth.guard.ts`, validating Bearer authorization headers and throwing `UnauthorizedError` from `@rovixjs/http`.

### 4.7 Validators (`validator`, `v`)

```bash
# Functional validator (default)
pnpm exec rovix generate validator create-user

# Class-based ValidationSchema
pnpm exec rovix generate validator create-user --style class
```

Creates `src/validators/create-user.validator.ts` exporting `validateCreateUser` (throws `ValidationError`) or `CreateUserValidator` (`implements ValidationSchema<unknown, CreateUserInput>`).

### 4.8 Features (`feature`, `f`)

```bash
pnpm exec rovix generate feature billing
```

Creates `src/features/billing/billing.feature.ts`:

```ts
import { defineFeature } from "@rovixjs/core";
import type { HttpResponse } from "@rovixjs/http";
import type { NodeHttpRequest } from "@rovixjs/node";
import type { RouteRegistry } from "@rovixjs/router";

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

### 4.9 Generator Options

- `--style, -s <functional|class>`: Select generation style (default varies by generator).
- `--directory, -d <path>`: Specify custom target directory inside the project root.
- `--cwd <path>`: Run against a target project directory instead of the current working directory.
- `--overwrite`: Overwrite destination file if it already exists (aborts safely by default).
- `--dry-run`: Preview generated file paths without modifying disk.
- `--package-scope <@rovixjs|@rovixjs-internal>`: Override package scope (auto-detected from `package.json`).
- `--help, -h`: Display `rovix generate` help.

---

## 5. Project Diagnostics (`rovix doctor`)

`rovix doctor` inspects an existing RovixJS project and reports actionable health diagnostics without modifying files or making network requests:

```bash
pnpm exec rovix doctor
pnpm exec rovix doctor --cwd ./my-api
pnpm exec rovix doctor --json
```

### Inspection Checks

1. **Project Detection:** Validates `package.json`, project root, RovixJS dependencies, and `tsconfig.json` presence.
2. **Dependency Consistency:** Checks required runtime packages (`core`, `node`, `router`), scope consistency (`@rovixjs` vs `@rovixjs-internal`), optional database adapters (`db-prisma`, `db-drizzle`, `db-mongoose`), observability (`observability`), logging (`logger-pino` + `pino`), security, and validation.
3. **Configuration:** Validates `tsconfig.json` (`strict: true`, `NodeNext`/`Node16`/`ESNext` module target) and presence of `.env.example` / `.env` without reading secret values.
4. **Project Structure:** Checks for `src/`, an application entry point (`src/server.ts`, `src/app.ts`, or `src/index.ts`), and `src/features/`.
5. **Runtime Environment:** Checks Node.js version compatibility (`>= 18.3.0`), active package manager, and TypeScript dependency declaration.

### Output Categories & Exit Codes

- `[PASS]`: Healthy and compliant configuration.
- `[INFO]`: Informational context and environment details.
- `[WARN]`: Sub-optimal or optional configuration recommendations.
- `[ERROR]`: Critical issues requiring action before execution.
- Exit code `0` when zero errors are found (`isHealthy: true`); exit code `1` when one or more `[ERROR]` diagnostics are found.

---

## 6. Static Workspace Inspection & JSON Protocol (`rovix inspect`, `rovix protocol`)

`rovix inspect` statically scans `.ts`, `.mts`, `.js`, and `.mjs` source files under `src/` (falling back to the project root when `src/` does not exist) without importing or executing any application code:

```bash
pnpm exec rovix inspect
pnpm exec rovix inspect --cwd ./my-api --max-files 500 --json
pnpm exec rovix protocol --json
```

### Inspection & Protocol Capabilities

- **Zero Code Execution:** Reads source files statically; ignores `node_modules`, `dist`, `.git`, `coverage`, `.artifacts`, and symbolic links.
- **Discovered Metadata:** Extracts functional routes (`routes.get`, `routes.group`, `app.post`), `defineController` action maps, `defineFeature` definitions, `class XRoute` declarations, `createToken(...)` DI tokens, and `static readonly inject` dependencies.
- **Versioned Handshake (`v1.0.0`):** `rovix protocol --json` emits `protocolVersion`, `supportedProtocolVersions`, `cliVersion`, `commands`, `generators`, `styles`, and `capabilities` for safe integration with the standalone RovixJS VS Code extension ([RovixJS/rovixjs-vscode](https://github.com/RovixJS/rovixjs-vscode)).

---

## 7. Security & Safety

- **Read-Only Diagnostics:** `rovix doctor` never mutates files or executes network calls.
- **No Secret Leakage:** `rovix doctor` only checks file existence for `.env` and `.env.example` and never reads or prints credential values.
- **Path Traversal Protection:** All generators reject path traversal sequences (`..`, `/`, `\`), null bytes (`\0`), and Windows reserved device names (`CON`, `PRN`, `AUX`, `NUL`, `COM1-9`, `LPT1-9`).
- **No Accidental Overwrite:** File generation aborts if target files already exist unless `--overwrite` is explicitly passed.
- **Zero Runtime Dependencies:** Built entirely with Node.js built-ins.

---

## 8. Application Startup & Build (`rovix start`, `rovix build`)

`rovix` manages both development and production application lifecycles cleanly across Windows (PowerShell, CMD, Git Bash), Linux, and macOS:

### Development, Watch, and Debug Modes

```bash
# Start development server
pnpm exec rovix start

# Start with debounced file watching & automatic restart
pnpm exec rovix start --watch

# Start with Node.js inspector bound safely to 127.0.0.1:9229
pnpm exec rovix start --debug
pnpm exec rovix start --debug --watch

# Override port, host, or entry file
pnpm exec rovix start --port 4000 --host 0.0.0.0
pnpm exec rovix start --inspect=127.0.0.1:9230 --entry src/server.ts
```

### Production Build & Startup

```bash
# Compile TypeScript source code to dist/ (add --clean to wipe outDir first)
pnpm exec rovix build
pnpm exec rovix build --clean

# Execute compiled production entry point (sets NODE_ENV=production)
pnpm exec rovix start --prod
```

### Custom Build & Entry Configuration (`package.json` `"rovix"` or `rovix.config.json`)

Projects using custom bundlers (such as Vite SSR) can declare optional `"rovix"` metadata in `package.json`:

```json
{
  "rovix": {
    "entry": "src/server/main.ts",
    "prodEntry": "dist/server/main.js",
    "buildScripts": ["build:client", "build:server"],
    "watchPaths": ["src"]
  }
}
```

---

## 9. Related Documentation

- [RovixJS CLI Documentation & Practical Tutorials](../../docs/architecture/cli.md)
- [`create-rovixjs` Initializer README](../create-rovixjs/README.md)
- [Phase 09 CLI Architecture (ADR-032)](../../docs/architecture/adr/adr-032-phase-09-cli-architecture.md)
- [Official CLI Startup & Build (ADR-038)](../../docs/architecture/adr/adr-038-official-cli-application-startup-and-build.md)
