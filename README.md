# RovixJS

RovixJS is an independent, TypeScript-first backend framework built specifically for **Node.js**. It uses a **feature-oriented, function-first hybrid architecture** without mandatory NestJS-style decorators, `reflect-metadata`, or synthetic database abstractions (`ADR-017`).

When design trade-offs arise, RovixJS follows a strict value hierarchy (`VISION-008`):

$$\text{Performance} \succ \text{Security} \succ \text{Developer Experience} \succ \text{Scalability} \succ \text{Maintainability} \succ \text{Reliability}$$

> [!NOTE]
> **Release Status (`0.1.0`)**: RovixJS publishes 15 official pure-ESM packages under `@rovixjs/*` (plus `create-rovixjs`) on npm. Quick-start with `npm create rovixjs@latest my-app` or see [Project Status](./PROJECT_STATUS.md).

---

## Quick Start

Create a new project:

```sh
npm create rovixjs@latest my-app
cd my-app
npm install
npm run start:dev
```

Or install directly in an existing Node.js (`>= 20.18.0`) TypeScript project:

```sh
npm install @rovixjs/core @rovixjs/http @rovixjs/router @rovixjs/node
npm install -D @rovixjs/cli typescript tsx @types/node
```

**File:** `src/server.ts`

```ts
import { createApplication } from "@rovixjs/node";

const app = createApplication({
  bodyParser: true,
});

app.get("/health", (ctx) => {
  return ctx.json({ status: "ok", timestamp: new Date().toISOString() });
});

app.post("/greeting", async (ctx) => {
  const payload = await ctx.readJson<{ name?: string }>();
  const name =
    typeof payload?.name === "string" && payload.name.length > 0 ? payload.name : "world";
  return ctx.json({ message: `Hello, ${name}!` }, 201);
});

const address = await app.listen(3000, "127.0.0.1");
console.log(`Listening on http://${address.host}:${String(address.port)}`);
```

New to RovixJS? Start with the [Getting Started Guide](./docs/guides/getting-started.md) or browse the full [Documentation Hub](./docs/README.md).

---

## Core Design Principles

- **Zero-Ceremony Hybrid Architecture**: Author endpoints with concise functions (`defineFeature`, `app.get(...)`) or class controllers (`defineController`) and constructor DI (`static readonly inject`) with zero decorators or runtime reflection (`ADR-001`, `ADR-029`).
- **Precompilation Over Request-Time Reflection**: Route radix tries, dependency graphs, middleware chains, and header compilers resolve at startup.
- **Transactional Lifecycle State Machine**: Explicit `created -> initializing -> ready -> shuttingDown -> stopped | failed` states with reverse rollback on startup errors and bounded graceful drain (`ADR-023`).
- **Transport Neutrality**: `packages/http` defines transport-free contracts (`HttpRequest`, `HttpResponse`, RFC 7807 `createHttpErrorHandler`), while `packages/node` bridges native Node.js sockets (`ADR-026`, `ADR-027`).
- **Secure by Default**: Built-in security headers, strict CORS, `timingSafeEqual` CSRF protection, CIDR-verified proxy trust, streaming body limits, prototype-pollution stripping, and secret redaction (`ADR-030`).
- **Native ORM Freedom (`ADR-017`)**: Connect Prisma, Drizzle, or Mongoose with native client access, lifecycle ownership, health checks, and credential redaction.

---

## Workspace Package Overview

| Package                   | Package Name             | Responsibility                                                 | Docs                                          |
| :------------------------ | :----------------------- | :------------------------------------------------------------- | :-------------------------------------------- |
| `packages/core`           | `@rovixjs/core`          | Lifecycle state machine, DI containers, features, config       | [README](./packages/core/README.md)           |
| `packages/http`           | `@rovixjs/http`          | Transport-neutral HTTP contracts, response helpers, RFC 7807   | [README](./packages/http/README.md)           |
| `packages/router`         | `@rovixjs/router`        | Precompiled radix tries, `RouteContext`, middleware, 405/HEAD  | [README](./packages/router/README.md)         |
| `packages/node`           | `@rovixjs/node`          | `node:http` server adapter, socket drain, `createApplication`  | [README](./packages/node/README.md)           |
| `packages/validation`     | `@rovixjs/validation`    | Standard Schema v1 & custom validation middleware              | [README](./packages/validation/README.md)     |
| `packages/security`       | `@rovixjs/security`      | Headers, CORS, CSRF, CIDR proxy trust, rate limit, timeout     | [README](./packages/security/README.md)       |
| `packages/database`       | `@rovixjs/database`      | Database contracts, registry, health checks, mock adapter      | [README](./packages/database/README.md)       |
| `packages/db-prisma`      | `@rovixjs/db-prisma`     | Prisma native client adapter, health checks, transactions      | [README](./packages/db-prisma/README.md)      |
| `packages/db-drizzle`     | `@rovixjs/db-drizzle`    | Drizzle native client adapter & automated pool teardown        | [README](./packages/db-drizzle/README.md)     |
| `packages/db-mongoose`    | `@rovixjs/db-mongoose`   | Mongoose `createConnection()` adapter & model registration     | [README](./packages/db-mongoose/README.md)    |
| `packages/logger-pino`    | `@rovixjs/logger-pino`   | Pino child loggers, request correlation, deep secret redaction | [README](./packages/logger-pino/README.md)    |
| `packages/observability`  | `@rovixjs/observability` | W3C tracing, AsyncLocalStorage spans, Prometheus metrics       | [README](./packages/observability/README.md)  |
| `packages/testing`        | `@rovixjs/testing`       | Test app harness, request injection, fakes, conformance suites | [README](./packages/testing/README.md)        |
| `packages/create-rovixjs` | `create-rovixjs`         | Zero-dependency interactive & CI starter generator CLI         | [README](./packages/create-rovixjs/README.md) |
| `packages/cli`            | `@rovixjs/cli`           | Application runner (`rovix start`), build, generators & doctor | [README](./packages/cli/README.md)            |

---

## Documentation Learning Paths

Explore the structured learning system in the **[Documentation Hub](./docs/README.md)**:

- **Start Building**: [Getting Started](./docs/guides/getting-started.md) · [CLI & Starters](./docs/architecture/cli.md)
- **Core Concepts**: [Application & Lifecycle](./docs/guides/application-and-lifecycle.md) · [Configuration](./docs/guides/configuration.md) · [DI & Features](./docs/guides/dependency-injection-and-features.md)
- **Web & Security**: [HTTP & Error Handling](./docs/guides/http-and-error-handling.md) · [Routing & Middleware](./docs/guides/routing-and-middleware.md) · [Request Body Parsing](./docs/architecture/body-parsing.md) · [Validation](./docs/guides/validation.md) · [Security](./docs/guides/security.md)
- **Data & Operations**: [Database Integration](./docs/guides/database.md) · [Logging & Observability](./docs/guides/logging-and-observability.md) · [Testing](./docs/guides/testing.md) · [Deployment](./docs/guides/deployment.md)
- **Ecosystem**: [Official Website](https://rovixjs.dev) · [RovixJS VS Code Extension](https://github.com/RovixJS/rovixjs-vscode)
- **Standards & Governance**: [Documentation Standard](./docs/development/documentation-standards.md) · [Documentation Audit](./docs/development/documentation-audit.md) · [AGENTS.md](./AGENTS.md) · [DECISIONS.md](./docs/architecture/DECISIONS.md) · [PROJECT_STATUS.md](./PROJECT_STATUS.md)

---

## Monorepo Commands

```sh
pnpm install --frozen-lockfile   # Install workspace dependencies
pnpm validate                    # Format, lint, typecheck, build, test, package verification
pnpm test                        # Build and execute Vitest suites + contract checks
pnpm typecheck                   # Run strict TypeScript project references check
pnpm lint                        # Run ESLint with --max-warnings 0
pnpm format:check                # Check Prettier formatting
```

See [Monorepo Conventions](./docs/development/monorepo.md) and [Toolchain Reference](./docs/development/toolchain.md) for workspace development details.
