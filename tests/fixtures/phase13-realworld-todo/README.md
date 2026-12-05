# RovixJS Real-World Todo REST API (Phase 13 Consumer Fixture)

An isolated, production-oriented Todo REST API consuming official `@rovixjs/*` public package exports (`@rovixjs/core`, `@rovixjs/http`, `@rovixjs/node`, `@rovixjs/router`, `@rovixjs/security`, `@rovixjs/validation`, `@rovixjs/database`, `@rovixjs/db-drizzle`, `@rovixjs/db-prisma`, `@rovixjs/logger-pino`, `@rovixjs/observability`, `@rovixjs/testing`, and `@rovixjs/cli`).

## Features

- **Authentication & Authorization**: User registration (`POST /api/auth/register`), login (`POST /api/auth/login`), authenticated profile (`GET /api/auth/me`), scrypt password hashing with `crypto.timingSafeEqual`, HMAC-SHA256 bearer tokens, and per-user Todo ownership enforcement (`403 Forbidden`).
- **Todo CRUD**: Create, list, fetch by ID, update (`PUT` / `PATCH`), completion toggling, and delete (`DELETE`).
- **Querying**: Pagination (`page`, `pageSize`, `limit` via `parsePaginationQuery` and `paginate`), filtering (`completed`, `priority`, `search`), and sorting (`sortBy`, `sortOrder`).
- **Functional & Class Parity**: Supports both functional (`createFunctionalTodosFeature`) and class-based (`createClassTodosFeature` + `TodosController` + `TodoService` constructor DI) architectures.
- **PostgreSQL Database Integration**: Uses `@rovixjs/db-drizzle` (`createDrizzleFeature`) with PostgreSQL schema DDL (`db/migrations/0001_init.sql`), Prisma schema parity (`prisma/schema.prisma`), transaction rollback, health checks (`/health/live`, `/health/ready`), and an isolated test store so automated tests require no external database daemon.
- **Production Hardening**: Security headers, CORS, sliding-window rate limiting, streaming body limits, Standard Schema v1 validation, Pino secret redaction, OpenTelemetry spans & Prometheus `/metrics`, RFC 7807 Problem Details redaction in production, and graceful `SIGINT`/`SIGTERM` shutdown.

## Setup & Environment

1. Copy the environment template:

   ```bash
   cp .env.example .env
   ```

2. Edit `.env` with your PostgreSQL connection string (`DATABASE_URL`) and a strong `AUTH_SECRET`.

## Database Migrations & Seeding (PostgreSQL)

Apply the SQL migration to a PostgreSQL database:

```bash
psql "$DATABASE_URL" -f db/migrations/0001_init.sql
```

Or if using Prisma:

```bash
npx prisma migrate dev --schema prisma/schema.prisma
```

Run the seed script:

```bash
pnpm run db:seed
```

## Development, Build & Production Startup

```bash
# Development server with watch mode
pnpm run start:dev

# Typecheck
pnpm run typecheck

# Production build
pnpm run build

# Production startup (NODE_ENV=production)
pnpm run start:prod

# Run tests
pnpm run test

# CLI diagnostics & route inspection
pnpm run doctor
pnpm run inspect
```
