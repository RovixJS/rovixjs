# create-rovixjs

Official standalone project initializer and scaffolding CLI for **RovixJS**, a performance-first, lightweight, production-oriented Node.js backend framework.

`create-rovixjs` scaffolds complete, production-ready RovixJS applications with zero runtime dependencies. It features an interactive terminal wizard, deterministic non-interactive CLI flags, declarative JSON plan files, transactional parent-filesystem staging, and automated package manager and Git integration.

---

## Quick Start

### Interactive Wizard

Scaffold a new project interactively:

```sh
npm create rovixjs@latest
# or
pnpm create rovixjs@latest
# or
yarn create rovixjs
```

Or pass a project name directly:

```sh
pnpm create rovixjs my-api
```

---

## Non-Interactive & Automated Usage

`create-rovixjs` fully supports headless and scripted environments (CI/CD, automated templates, container initialization).

### CLI Flags

```sh
# Minimal starter with pnpm
pnpm create rovixjs my-service --starter minimal --package-manager pnpm --yes

# Database starter with Drizzle ORM and PostgreSQL
pnpm create rovixjs my-drizzle-api --starter database --database drizzle --dialect postgresql --yes

# Database starter with Prisma ORM
pnpm create rovixjs my-prisma-api --starter database --database prisma --dialect postgresql --yes

# Database starter with Mongoose (MongoDB)
pnpm create rovixjs my-mongo-api --starter database --database mongoose --yes

# Scaffold without installing dependencies or initializing git
pnpm create rovixjs custom-app --starter minimal --skip-install --skip-git --yes

# Dry run (verify options and simulated file tree without writing to disk)
pnpm create rovixjs test-app --starter minimal --dry-run
```

### JSON Plan File (`--plan`)

For repeatable, version-controlled scaffolding across environments, you can define a declarative plan file:

```json
{
  "projectName": "billing-service",
  "targetDirectory": "/projects/billing-service",
  "starter": "database",
  "database": "drizzle",
  "dialect": "postgresql",
  "packageManager": "pnpm",
  "installDependencies": true,
  "initializeGit": true
}
```

Invoke with:

```sh
pnpm create rovixjs --plan ./billing-service.plan.json
```

---

## Available Starter Templates

### 1. Minimal Starter (Stateless)

Recommended for microservices, gateways, stateless APIs, and serverless compute.

- **Zero database dependencies** — fast startup, minimal footprint.
- Built-in centralized error handling with `createHttpErrorHandler`.
- Production security headers via `@rovixjs-internal/security` preset.
- Health checks:
  - `/health/live`: Unconditional liveness probe for Kubernetes/Docker.
  - `/health/ready`: Readiness probe.
- Example REST feature with input validation using `@rovixjs-internal/validation`.
- Comprehensive Vitest unit and HTTP integration test suite.

### 2. Database Starters

Recommended for data-backed applications, stateful APIs, and full-stack backends. Each starter includes real ORM/ODM integration, lifecycle management, connection health monitoring, and dependency-injected services.

- **Prisma (`--starter database --database prisma`)**:
  - Official `@rovixjs-internal/db-prisma` adapter integration.
  - Type-safe Prisma Client injected via `getPrismaToken()`.
  - Production `schema.prisma` configuration and migration scripts (`db:generate`, `db:migrate`, `db:studio`).
  - Read-write user repository feature and database-aware readiness health probe.
- **Drizzle ORM (`--starter database --database drizzle`)**:
  - Official `@rovixjs-internal/db-drizzle` adapter integration.
  - Supports PostgreSQL (`pg`), MySQL, and SQLite.
  - Declarative schema in `src/database/schema.ts` and `drizzle.config.ts`.
  - Type-safe Drizzle database client injected via `getDrizzleToken()`.
  - Read-write user service and database-aware readiness health probe.
- **Mongoose (`--starter database --database mongoose`)**:
  - Official `@rovixjs-internal/db-mongoose` adapter integration.
  - Document-oriented MongoDB connection lifecycle and graceful shutdown.
  - Type-safe Mongoose models injected via `getMongooseModelToken()`.
  - Read-write user feature and connection-state readiness health probe.

---

## Architectural Guarantees & Safety

### Transactional Filesystem Staging

`create-rovixjs` guarantees that partial generations, unhandled errors, or unexpected process terminations never leave half-written, broken projects in user directories:

1. **Sibling Staging**: Templates are staged inside a temporary sibling folder in the target destination's parent directory (`.rovixjs-staging-<uuid>`). Staging in the same filesystem prevents `EXDEV` cross-device link errors.
2. **Integrity Verification**: Critical files (`package.json`, `tsconfig.json`, `src/server.ts`, `src/app.ts`) are verified before anything is published.
3. **Atomic Publish**: Staged files are moved to the target directory via atomic directory rename (`fs.rename`).
4. **Signal Cleanup**: Process interruptions (`SIGINT`, `SIGTERM`, unhandled exceptions) trigger immediate cleanup of staging directories.

### Existing Directory Protection

- Target directories that do not exist or are completely empty are safely initialized.
- Target directories containing existing files will immediately abort scaffolding with an actionable diagnostic message. `create-rovixjs` will **never** merge, overwrite, or clobber user files.

### Decoupled Tooling

- Filesystem generation is strictly decoupled from package manager execution and Git initialization.
- If package manager installation or Git setup fails (e.g., due to temporary network failure or missing local binary), the scaffolded files remain completely intact and valid, and actionable manual recovery commands are printed to the terminal.

---

## Programmatic API

`create-rovixjs` exports a programmatic TypeScript API for programmatic embedding:

```ts
import { generateProject, compileProjectPlan, validateProjectName } from "create-rovixjs";

// Validate project name
const validation = validateProjectName("my-api");
if (!validation.valid) {
  throw new Error(validation.error);
}

// Scaffold project programmatically
const plan = compileProjectPlan({
  projectName: "my-api",
  starter: "minimal",
  packageManager: "pnpm",
  install: false,
  git: false,
});

const result = await generateProject(plan);
console.log(`Created ${result.filesCreated.length} files in ${result.targetDirectory}`);
```

---

## License

MIT
