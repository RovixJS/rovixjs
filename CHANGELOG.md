# Changelog

All notable releases of the RovixJS ecosystem are documented in this file.

## [Unreleased]

## [0.1.2] - 2026-12-05

- Phase 13 Real-World Integration & Compatibility (`create-rovixjs` `0.1.4`): auto-registration of class constructors from `feature.controllers` and `feature.routes.controller` in `@rovixjs/core`, lazy per-request DI scope resolution (`ctx.container`) and missing-DI startup guard in `@rovixjs/router`, `createApp({ gracefulShutdown: true })` OS signal target fix and `securityPreset -> requestTimeout -> bodyParser -> middleware` ordering in `@rovixjs/node`, PostgreSQL Todo REST API consumer fixture, comprehensive Phase 13 integration matrix, and real-world/functional/class-based application guides.

## [0.1.1] - 2026-12-05

- Minimal + Flexible `createApp()` composition root in `@rovixjs/node` (`ADR-040`), zero-cast DI constructors & typed factory/class overrides, compile-time controller action checks, end-to-end route schema & param inference, AST-token `rovix inspect`, deep secret redaction (`@rovixjs/http`, `@rovixjs/logger-pino`, `@rovixjs/observability`), distributed atomic `RedisRateLimitStore` & bounded `MemoryRateLimitStore`, pagination & explicit-timezone date utilities, and redesigned `rovixjs` (`0.1.3`) starter templates & `@rovixjs/cli` generators.

### Changed

- Renamed the maintained project initializer package from `create-rovixjs` to `rovixjs` (ADR-039). The first publishable replacement version is `rovixjs@0.1.1` because the unpublished `rovixjs@0.1.0` name/version cannot be reused.

## [0.1.0] - 2026-12-04

Initial public pre-release of the RovixJS 15-package ecosystem on npm under MIT license (`engines.node >= 20.18.0`, pure ESM).

### Published Packages

- **Core & HTTP Runtime**
  - `@rovixjs/core@0.1.0`: Six-state application lifecycle (`created -> initializing -> ready -> shuttingDown -> stopped | failed`), zero-decorator hybrid DI (`static readonly inject`, `defineProvider`, `defineFeature`), immutable/redacted configuration snapshots, and reverse resource cleanup.
  - `@rovixjs/http@0.1.0`: Transport-neutral `HttpRequest` / `HttpResponse`, RFC 7807 `ProblemDetails`, `HttpError` hierarchy, middleware pipeline, and streaming body parser (`json`, `text`, `urlencoded`, `multipart`).
  - `@rovixjs/router@0.1.0`: Precompiled method-specific radix tries, route groups, `defineController` / `registerController`, 405 negotiation, auto `HEAD`/`OPTIONS`, and compile-time parameter inference.
  - `@rovixjs/node@0.1.0`: `node:http` server adapter, `createApplication` / `createNodeHttpApplication`, graceful socket drain, and Core lifecycle integration.
- **Validation & Security**
  - `@rovixjs/validation@0.1.0`: Standard Schema v1 (`~standard`) engine, custom validator functions, `createValidationMiddleware`, and `ValidationError`.
  - `@rovixjs/security@0.1.0`: Security headers preset, strict CORS, `timingSafeEqual` double-submit CSRF, CIDR proxy trust, streaming body limits, prototype pollution protection, and sliding-window rate limiter.
- **Database Adapters**
  - `@rovixjs/database@0.1.0`: Database contracts, branded tokens, `DatabaseRegistry`, health checks, and secret redaction.
  - `@rovixjs/db-prisma@0.1.0`: Native `PrismaClient` lifecycle & transaction adapter.
  - `@rovixjs/db-drizzle@0.1.0`: Driver-agnostic Drizzle ORM adapter (PostgreSQL, MySQL, SQLite) with automated pool teardown.
  - `@rovixjs/db-mongoose@0.1.0`: Isolated `mongoose.createConnection()` and model registration adapter.
- **Logging, Observability & Testing**
  - `@rovixjs/logger-pino@0.1.0`: Pino structured logger wrapper with request correlation and secret redaction.
  - `@rovixjs/observability@0.1.0`: Zero-dependency W3C Trace Context, `Tracer`/`Span`, `MetricsRegistry`, and Prometheus text exposition.
  - `@rovixjs/testing@0.1.0`: Runner-agnostic test harness (`createTestApplication`, `withTestApplication`, `withTestServer`, `injectRequest`, fakes, and conformance suites).
- **CLI & Initializer**
  - `@rovixjs/cli@0.1.0`: Official `rovix` CLI (`rovix start` with `--watch`/`--debug`/`--prod`, `rovix build`, `rovix generate`, `rovix doctor`, `rovix inspect`, `rovix protocol`).
  - `create-rovixjs@0.1.0`: Zero-dependency interactive & CI project initializer supporting Minimal, Prisma, Drizzle, and Mongoose starters across `npm`, `pnpm`, and `yarn`.
