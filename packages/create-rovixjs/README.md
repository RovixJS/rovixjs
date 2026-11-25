# create-rovixjs

Official standalone project initializer and scaffolding CLI for **RovixJS**, a performance-first, lightweight, production-oriented Node.js backend framework.

`create-rovixjs` scaffolds complete, runnable RovixJS applications with zero runtime dependencies. It provides an interactive terminal wizard, deterministic non-interactive CLI flags, declarative JSON plan files, transactional parent-filesystem staging, and decoupled package manager and Git initialization.

For a complete step-by-step walkthrough—including file-by-file explanations, database setup, and building a full feature with `@rovixjs/cli` (`rovix`)—see [CLI Documentation & Practical Tutorials](../../docs/architecture/cli.md).

---

## Quick Start

### Interactive Wizard

Run the interactive wizard without installing anything globally:

```sh
npm create rovixjs@latest
# or
pnpm create rovixjs@latest
# or
yarn create rovixjs
```

Or pass a project directory name directly:

```sh
pnpm create rovixjs my-api
```

> **Prerequisites**: Node.js `>= 18.3.0` (Node.js 20+ or 22+ LTS recommended). The positional project name must be a valid lowercase npm package name (no `/`, `\`, or `..`). To scaffold into another folder, `cd` into that parent directory first or use `--plan`.

---

## Non-Interactive & Automated Usage

`create-rovixjs` supports headless and scripted environments (CI/CD, automated templates, containers).

### CLI Options

| Flag                              | Short | Values / Type                       | Default                                                       | Description                                             |
| :-------------------------------- | :---- | :---------------------------------- | :------------------------------------------------------------ | :------------------------------------------------------ |
| `--starter <type>`                | `-s`  | `minimal` \| `database`             | `minimal`                                                     | Starter archetype                                       |
| `--database <orm>`                | `-d`  | `prisma` \| `drizzle` \| `mongoose` | `prisma` _(with `--starter database`)_                        | Database ORM/ODM                                        |
| `--dialect <dialect>`             | —     | `postgresql` \| `mysql` \| `sqlite` | `postgresql` _(for Prisma/Drizzle)_                           | SQL database dialect                                    |
| `--package-manager <pm>`          | `-p`  | `pnpm` \| `npm` \| `yarn`           | Auto-detected                                                 | Package manager for install and README commands         |
| `--install`                       | —     | boolean                             | `true`                                                        | Run `<pm> install` after scaffolding                    |
| `--skip-install` / `--no-install` | —     | boolean                             | —                                                             | Skip dependency installation                            |
| `--git`                           | —     | boolean                             | `true`                                                        | Initialize Git and create initial commit                |
| `--skip-git` / `--no-git`         | —     | boolean                             | —                                                             | Skip Git initialization                                 |
| `--plan <file.json>`              | —     | file path                           | —                                                             | Load declarative JSON plan (runs non-interactively)     |
| `--yes`                           | `-y`  | boolean                             | `false`                                                       | Accept flag/default answers without interactive prompts |
| `--dry-run`                       | —     | boolean                             | `false`                                                       | Simulate scaffolding without writing files              |
| `--package-scope <scope>`         | —     | `@rovixjs` \| `@rovixjs-internal`   | `@rovixjs-internal` _(unless `ROVIXJS_PUBLIC_PACKAGES=true`)_ | Override package import scope                           |
| `--help`                          | `-h`  | boolean                             | —                                                             | Display help message                                    |
| `--version`                       | `-v`  | boolean                             | —                                                             | Display version (`create-rovixjs v0.0.0`)               |

### Examples

```sh
# Minimal starter with pnpm
pnpm create rovixjs my-service --starter minimal --package-manager pnpm --yes

# Database starter with Drizzle ORM and PostgreSQL
pnpm create rovixjs my-drizzle-api --starter database --database drizzle --dialect postgresql --yes

# Database starter with Prisma ORM and SQLite
pnpm create rovixjs my-prisma-api --starter database --database prisma --dialect sqlite --yes

# Database starter with Mongoose (MongoDB)
pnpm create rovixjs my-mongo-api --starter database --database mongoose --yes

# Scaffold without installing dependencies or initializing git
pnpm create rovixjs custom-app --starter minimal --skip-install --skip-git --yes

# Dry run (verify plan without writing to disk)
pnpm create rovixjs test-app --starter minimal --dry-run --yes
```

### JSON Plan File (`--plan`)

For repeatable scaffolding across environments, define a declarative plan file:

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

Invoke with:

```sh
pnpm create rovixjs --plan ./billing-service.plan.json
```

---

## Available Starter Templates

All starters generate `tsconfig.json` (`NodeNext` ESM, `strict: true`), `vitest.config.ts`, `.gitignore`, `.prettierrc`, `.env.example`, `src/config.ts`, `src/server.ts`, `src/app.ts`, `tests/app.test.ts`, and include `observability()`, `@rovixjs-internal/logger-pino` (or `@rovixjs/logger-pino`), `securityPreset`, `createHttpErrorHandler`, `bodyParser: true`, and `@rovixjs-internal/cli` (`"generate": "rovix"`).

### 1. Minimal Starter (`--starter minimal`)

Recommended for microservices, gateways, stateless APIs, and serverless compute.

- **Zero database dependencies** — fast startup, minimal footprint.
- Health probes: `/health/live` (liveness) and `/health/ready` (readiness).
- Example feature (`src/features/greeting/greeting.feature.ts`) with `GET /api/greeting` and `POST /api/greeting`.
- Unit and HTTP E2E tests (`src/features/health/health.test.ts`, `src/features/greeting/greeting.test.ts`, `tests/app.test.ts`).

### 2. Database Starter (`--starter database`)

Recommended for data-backed backends. Requires configuring `.env` / environment variables and running the selected database service before executing migrations or database-backed endpoints.

- **Prisma (`--starter database --database prisma`)**:
  - Generates `prisma/schema.prisma`, `src/database/prisma.ts`, `src/features/users/users.service.ts`, and `src/features/users/users.feature.ts`.
  - Injects native `PrismaClient` via `getPrismaToken()`.
  - Adds scripts: `db:generate`, `db:migrate`, `db:studio`.
- **Drizzle ORM (`--starter database --database drizzle`)**:
  - Supports `--dialect postgresql` (`pg`), `mysql` (`mysql2`), and `sqlite` (`better-sqlite3`).
  - Generates `drizzle.config.ts`, `src/database/schema.ts`, `src/database/connection.ts`, `src/features/users/users.service.ts`, and `src/features/users/users.feature.ts`.
  - Injects native Drizzle database client via `getDrizzleToken()`.
  - Adds scripts: `db:generate`, `db:migrate`, `db:studio`.
- **Mongoose (`--starter database --database mongoose`)**:
  - Generates `src/database/models/user.model.ts`, `src/database/connection.ts`, `src/features/users/users.service.ts`, and `src/features/users/users.feature.ts`.
  - Injects native `Connection` and `Model` via `getMongooseToken()` and `getMongooseModelToken("User")`.

---

## Architectural Guarantees & Safety

### Transactional Filesystem Staging

`create-rovixjs` guarantees that partial generations or process interruptions never leave half-written projects:

1. **Sibling Staging**: Templates are written to `.rovixjs-staging-<uuid>` inside the destination's parent directory (same filesystem volume, avoiding `EXDEV` cross-device errors).
2. **Integrity Verification**: Critical files (`package.json`, `tsconfig.json`, `src/server.ts`, `src/app.ts`) are validated before publishing.
3. **Atomic Publish**: Staged files move to the destination via `fs.rename`.
4. **Signal Cleanup**: `SIGINT`, `SIGTERM`, and errors remove staging directories safely.

### Existing Directory Protection

- New or empty directories are allowed.
- Non-empty directories abort immediately—`create-rovixjs` **never** merges or overwrites existing files.

### Decoupled Tooling

- Filesystem scaffolding is decoupled from `<pm> install` and `git init`. If installation fails (for example, offline environment), generated source files remain intact and manual recovery commands are printed.

---

## Programmatic API

```ts
import { generateProject, compileProjectPlan, validateProjectName } from "create-rovixjs";

const validation = validateProjectName("my-api");
if (!validation.valid) {
  throw new Error(validation.error);
}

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

## Troubleshooting

- **Path error on project name**: Passing `./apps/my-api` fails validation because `/` and `\` are disallowed in package names. `cd` into `./apps` first or use `--plan`.
- **`.env` variables not loaded**: `src/config.ts` reads `process.env` directly. Export variables in your shell or run Node.js 20.6+ with `NODE_OPTIONS="--env-file=.env"`.

---

## Related Documentation

- [RovixJS CLI Documentation & Practical Tutorials](../../docs/architecture/cli.md)
- [`@rovixjs/cli` (`rovix`) README](../cli/README.md)

## License

MIT
