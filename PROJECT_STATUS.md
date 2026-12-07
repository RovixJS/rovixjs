# Project Status

Last verified: 2026-12-07 (Phase 18 Production Readiness, Live Infrastructure Verification & CI/CD)

Latest completed delivery: Phase 18 - Production Readiness, Live Infrastructure Verification & CI/CD (isolated `docker-compose.test.yml` Redis `8.10.1` + PostgreSQL `18.6` stack, strict `ROVIX_REQUIRE_INFRA_TESTS=1` mode eliminating all 5 previously skipped infra tests, GitHub Actions CI with real service containers and zero-skip JSON gate, `@rovixjs/node` HTTP/1.1 keep-alive shutdown drain, `@rovixjs/websocket` RFC 6455 minimal-length + room-leak + rate-limit hardening, `@rovixjs/jobs` cooperative shutdown job release, `@rovixjs/stream` payload redaction + instant-status SSE polling, `@rovixjs/security` / `@rovixjs/http` malformed header/cookie/length guards, `@rovixjs/storage-redis` / `@rovixjs/storage-postgres` close-coalescing + tx timeouts, and `ADR-045`)

Current active delivery: Phase 18 verified on `dev` (`ADR-045`); `@rovixjs/*` at `0.1.2` and `rovixjs` at `0.1.4`.

Phase 05 commit: `43a9deb0c036eb948d55c5bac20d198b93ffebe9` (`feat(router): implement routing and middleware engine`)
Phase 06 commit: `dfe12a7135ae4a4feeb1bd1092ab480ee9616d97` (`feat(core): implement phase 06 dependency injection and feature system`)
Phase 07 commit: `7b473ac534be01f7831fdbcf8e81881ae4262143` (`feat(security): implement phase 07 security validation and error hardening`)
Phase 08.4 commit: `de11dde5896a24446c7fc73ad417079234850fa3` (`feat(database): implement Mongoose adapter (Phase 08.4)`)
Phase 08 commit: `1587a6d` (`feat(observability): implement tracing and metrics foundation`)
Phase 09 commit: `d2539c4` (`feat(cli): modernize starters with observability and add route generator (Phase 09)`)
Phase 10 commit: `c51111c` (`perf(core): implement benchmarking and optimize framework hot paths`)
Phase 11 website progress commit: `4bbcf07` (`feat(docs): automated compilation and execution tests for documentation examples`) in the independent `rovixjs-website` repository
Phase 11 documentation & DX audit commit: `21c1712` (`docs(phase-12): record complete content and developer experience audit`, recorded in `docs/development/phase-12-content-dx-audit.md` — belongs to Phase 11 Documentation per `ROADMAP.md`)
Phase 12 VS Code extension & CLI protocol: Completed and extracted to standalone repository https://github.com/RovixJS/rovixjs-vscode (`packages/cli` protocol `v1.0.0` retained in-repo, `docs/development/phase-12-vscode-extension.md`, `ADR-037`)
Official CLI Startup & Build System: Implemented `rovix start` (`--watch`, `--debug`/`--inspect`, `--prod`, `--port`, `--host`, `--entry`) and `rovix build` (`--clean`, `--tsconfig`, `buildScripts`), updated initializer starter scripts, integrated with `rovixjs-website` backend (`ADR-038`); the initializer package identity is now `rovixjs` (`ADR-039`)

## Current state

RovixJS is a public pnpm monorepo with twenty-six package boundaries: Core, HTTP, Router, Node, Validation, Security, Auth, Auth JWT, Auth Session, Auth Testing, Cache, Storage Redis, Storage Postgres, Telemetry OpenTelemetry, Jobs, Stream, WebSocket, Database, Prisma Adapter, Drizzle Adapter, Mongoose Adapter, Pino Logger, Observability, Testing, `rovixjs`, and CLI.

Phase 09.4 concludes Phase 09 with ecosystem-wide stabilization, complete audit remediation, and end-to-end matrix validation (`tests/cli-e2e-matrix.test.ts`). It verifies: clean generation across all four starter templates (Minimal, Prisma, Drizzle, Mongoose); live HTTP socket request serving and graceful drain; multi-dialect Drizzle configurations (PostgreSQL, MySQL, SQLite); 100% manifest-driven runtime doctor diagnostics without dependency directory traversal; `--cwd` option consistency for developer generators; adversarial path traversal and Windows reserved device protection; and clean packed-package consumer distribution.

Phase 09.3 establishes the official developer CLI package `@rovixjs-internal/cli` (`@rovixjs/cli`), providing the standalone `rovix` command-line executable with zero runtime dependencies. It provides dual-style (functional and class-based) code generation for controllers, services, repositories, middleware, guards, validators, and features; strict path-traversal and reserved-device sanitization; live `tsc --noEmit` verified TypeScript compatibility; comprehensive project environment and configuration diagnostics (`rovix doctor`) with absolute secret and credential redaction; and seamless integration into scaffolded starter templates.

Phase 09.2 delivered the standalone initializer under its historical `create-rovixjs` name with zero runtime dependencies, interactive terminal wizard (`CLI-002`), deterministic CLI options and declarative JSON plans (`CLI-006`), sibling parent-filesystem transactional staging with atomic directory rename (`CLI-007`), existing-directory protection, complete Minimal and Database starters (Prisma, Drizzle, Mongoose) (`CLI-005`), and decoupled package-manager and Git automation (`CLI-008`). ADR-039 changes the current public identity to `rovixjs` without changing those behaviors.

Phase 08.4 establishes the official Mongoose adapter package `@rovixjs-internal/db-mongoose`, providing document-oriented MongoDB connectivity while exposing native Mongoose `Connection`, `Model`, schemas, queries, and `ClientSession` instances directly into the DI container and route contexts without synthetic query facades or relational/SQL abstractions (reaffirming ADR-017). It provides isolated `mongoose.createConnection()` instances, external connection ownership preservation (`manageConnection: false`), model overwrite prevention, health-check diagnostics with millisecond latency, credential secret redaction, resilient optional connection failure semantics (`optional: true`) with thenable-safe proxies, multi-document transactions (`session.withTransaction`), and complete functional and class-based DX parity.

Phase 05 remains complete for its assigned manual-engine scope. File-route discovery and the deterministic production route-manifest compiler remain owner-gated under `ROUTE-010` and `OPEN-004`.

The fourteen scoped framework packages (`@rovixjs/core`, `@rovixjs/http`, `@rovixjs/router`, `@rovixjs/node`, `@rovixjs/validation`, `@rovixjs/security`, `@rovixjs/database`, `@rovixjs/db-prisma`, `@rovixjs/db-drizzle`, `@rovixjs/db-mongoose`, `@rovixjs/logger-pino`, `@rovixjs/observability`, `@rovixjs/testing`, and `@rovixjs/cli`) are published at `0.1.0`. The replacement initializer `rovixjs` is configured at `0.1.1`. All use MIT licensing, `engines.node >= 20.18.0`, and public npm exports. Historical Phase 01–12 sections below retain their original names and prototype terminology as delivery evidence.

Phase 13 ADR-039 migration verification on 2026-12-05:

- `pnpm validate` passed formatting, lint, strict type checking, build, 631 Vitest tests across 46 files, 15 workspace ESM export contracts, 15 clean packed-package consumer checks, and recursive workspace validation.
- `pnpm verify:docs` passed across 35 files, 306 classified code blocks, 256 links/anchors, 127 TypeScript compilations, 109 runtime executions, 12 JSON blocks, 38 AST checks, and 23 CLI parity checks.
- Windows CLI process tests use bounded recursive-delete retries to tolerate delayed handle release without masking process-exit assertions.
- Public registry verification confirmed `@rovixjs/core@0.1.0`, `@rovixjs/cli@0.1.0`, and `create-rovixjs@0.1.0`; `rovixjs` remains unavailable until npm's post-unpublish hold clears.

Phase 13 Real-World Integration & Compatibility verification on 2026-12-05:

- Built isolated external-consumer PostgreSQL Todo REST API fixture (`tests/fixtures/phase13-realworld-todo/`) consuming published `@rovixjs/*` package exports across functional (`defineFeature` + `createApp`) and class-based (`static readonly inject` + controller classes) architectures, Drizzle/Prisma adapter flows, Standard Schema validation, HMAC auth/authz, and pagination.
- Resolved four integration gaps discovered during consumer verification without breaking public APIs:
  1. Auto-registered class constructors from `feature.controllers` and `feature.routes.controller` inside `packages/core/src/graph.ts` under owning feature boundaries.
  2. Added lazy per-request DI scope resolution (`ctx.container`) and automatic request-scope disposal in `packages/router/src/index.ts`, plus startup fail-fast validation (`RouteDefinitionError`) for controllers declaring constructor/static DI metadata that are missing from the DI container.
  3. Fixed `createApp({ gracefulShutdown: true })` in `packages/node/src/index.ts` so OS signal listeners target the lifecycle-capable `application` instance without duplicate handler registration.
  4. Reordered `createApp()` pipeline in `packages/node/src/index.ts` so `securityPreset` and `requestTimeout` execute before `bodyParser`, ensuring `400`/`413`/`415` body-parsing errors receive CORS and security headers.
- Added comprehensive integration test matrix (`tests/phase13-realworld-integration.test.ts`), real-world tutorial & functional/class guides (`docs/guides/real-world-todo-tutorial.md`, `docs/guides/functional-applications.md`, `docs/guides/class-based-applications.md`), and updated package/hub docs.
- `pnpm validate` passed formatting, lint, strict type checking, build, 679 Vitest tests across 50 files, 15 workspace ESM export contracts, 15 clean packed-package consumer checks, and recursive workspace validation.
- `pnpm verify:docs` passed across 38 files, 318 classified code blocks, 262 links/anchors, 131 TypeScript compilations, 113 runtime executions, 12 JSON blocks, 38 AST checks, and 23 CLI parity checks.

## Completed phases

| Phase                                             | Status                       | Delivered capability                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Evidence                                                                                                                                                                                                         |
| ------------------------------------------------- | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 01 - Specification and architecture               | Completed                    | Master requirement ledger, architecture proposals, decision registry, security/performance/testing/build/CLI designs, and thirteen-phase roadmap                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | `ROVIXJS_MASTER_SPEC.md`, `docs/architecture/`                                                                                                                                                                   |
| 02 - Monorepo and toolchain                       | Completed                    | Pinned pnpm workspace, strict TypeScript projects, ESM package boundaries, ESLint, Prettier, Vitest, Changesets configuration, CI, and linked/packed consumer validation                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `docs/development/monorepo.md`, `docs/development/toolchain.md`, ADR-021/022                                                                                                                                     |
| 03 - Core lifecycle                               | Completed                    | Isolated application lifecycle, transactional initialization, rollback, bounded reverse cleanup, immutable/redacted configuration, safe errors/diagnostics, logger boundary, and private provider graph                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `docs/development/phase-03-core-lifecycle.md`, ADR-023 through ADR-025                                                                                                                                           |
| 04 - HTTP integration                             | Completed                    | Transport-neutral HTTP contracts, streaming request boundary, cancellation, dependency-free `node:http` adapter, safe error boundary, graceful drain, and Core resource/lifecycle composition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | `docs/development/phase-04-http-integration.md`, ADR-026/027                                                                                                                                                     |
| 05 - Routing and middleware                       | Completed                    | Manual static/dynamic/catch-all matcher, conflicts and path safety, method-specific tries, compiled middleware, 400/404 behavior, and real Node/Core integration                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | `docs/development/phase-05-routing-middleware.md`, ADR-028                                                                                                                                                       |
| 06 - Dependency injection and feature system      | Completed                    | Branded typed tokens, hybrid constructor DI without decorators/reflection, functional context, controller binding, scopes, feature boundaries, cycle/scope validation, route compilation, and application/request container                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `docs/development/phase-06-di-features.md`, ADR-029                                                                                                                                                              |
| 06 - Controller & Application API Foundation      | Completed                    | Developer Application API (`createApplication`), functional and class-based controller foundation (`defineController`, `registerController`), prototype-based request context, response helpers (`json`, `text`, `html`, `empty`, `redirect`), CRLF & prototype pollution hardening, and RFC 7807 error integration                                                                                                                                                                                                                                                                                                                                                                                                                | `docs/development/phase-06-controller-application-api.md`, `tests/application-controller.test.ts`, ADR-033                                                                                                       |
| 07 - Request Body & Data Parsing Foundation       | Completed                    | Zero-dependency request body parsing foundation (JSON, Text, URL-encoded, Multipart/form-data), single-consumption stream caching, streaming body limits (413), media-type negotiation (415), prototype pollution defense, path traversal sanitization, HandlerContext integration, and validation middleware auto-parsing                                                                                                                                                                                                                                                                                                                                                                                                         | `docs/development/phase-07-request-body-parsing.md`, `tests/body-parser.test.ts`, ADR-034                                                                                                                        |
| 07 - Security, validation, and error hardening    | Completed                    | RFC 7807 Problem Details, typed HttpError hierarchy, correlation IDs, Standard Schema v1 / custom validation middleware, security headers, CORS, CSRF, CIDR proxy trust, streaming body limits, and sliding rate limiter                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `docs/development/phase-07-security-validation-errors.md`, ADR-030                                                                                                                                               |
| 07.1 - Security integration and production audit  | Completed                    | Production readiness audit: multi-byte CSRF timingSafeEqual fix, IPv4-mapped IPv6 CIDR normalization, serialization fallback, rate limit retry-after lower bound, error response header unwind, and 12 E2E socket scenarios                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `docs/development/phase-07-1-security-integration-audit.md`, `docs/architecture/phase-07-1-security-integration-audit.md`                                                                                        |
| 08.0 - Database integration architecture design   | Completed                    | Complete database integration architecture design: modular adapters (`@rovixjs-internal/database`, `@rovixjs-internal/db-*`), native client exposure (reaffirming ADR-017), isolated connection pools, reverse resource cleanup, branded multi-db tokens, zero mandatory decorators, CLI strategy, and implementation roadmap                                                                                                                                                                                                                                                                                                                                                                                                      | `docs/architecture/phase-08-database-integration-design.md`, ADR-031                                                                                                                                             |
| 08.1 - Database core contracts and infrastructure | Completed                    | Database core contracts (`@rovixjs-internal/database`), branded typed tokens, connection lifecycle management, bounded reverse resource disposal, health check engine, secret credential redaction, multi-connection registry, functional context and class constructor DI parity                                                                                                                                                                                                                                                                                                                                                                                                                                                  | `docs/development/phase-08-1-database-core-contracts.md`, ADR-031                                                                                                                                                |
| 08.2 - Prisma database adapter                    | Completed                    | Prisma database adapter (`@rovixjs-internal/db-prisma`), native PrismaClient DI exposure (ADR-017), instance/constructor/factory resolution, resilient optional failure proxy, transaction support, diagnostic ping, credential redaction, and multi-connection isolation                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `docs/development/phase-08-2-prisma-adapter.md`, ADR-031                                                                                                                                                         |
| 08.3 - Drizzle ORM adapter                        | Completed                    | Drizzle ORM adapter (`@rovixjs-internal/db-drizzle`), driver-agnostic support (PostgreSQL, MySQL, SQLite), native Drizzle/schema DI exposure (ADR-017), automated pool teardown (`end`, `close`, `destroy`), resilient optional failure proxy, transaction support, diagnostic ping, and credential redaction                                                                                                                                                                                                                                                                                                                                                                                                                      | `docs/development/phase-08-3-drizzle-adapter.md`, ADR-031                                                                                                                                                        |
| 08.4 - Mongoose adapter (MongoDB)                 | Completed                    | Mongoose adapter (`@rovixjs-internal/db-mongoose`), document-oriented MongoDB integration, native Model/Connection DI exposure (ADR-017), isolated `createConnection`, ownership preservation, model overwrite prevention, resilient optional failure proxy, session transactions, diagnostic ping, and credential redaction                                                                                                                                                                                                                                                                                                                                                                                                       | `docs/development/phase-08-4-mongoose-adapter.md`, ADR-031                                                                                                                                                       |
| 08 - Observability, Tracing & Metrics Foundation  | Completed                    | Zero-dependency observability foundation (`@rovixjs-internal/observability`), W3C Trace Context (`traceparent`, `tracestate`), OpenTelemetry semantic conventions, Tracer/Span API, Counter/Gauge/Histogram metrics, Prometheus text exposition (`/metrics`), Pino logger correlation (`traceId`, `spanId`), secret redaction, and cardinality protections                                                                                                                                                                                                                                                                                                                                                                         | `docs/development/phase-08-observability.md`, `docs/architecture/observability.md`, `tests/observability.test.ts`, ADR-035                                                                                       |
| 09.1 - CLI architecture and generator design      | Completed                    | Complete CLI architecture design: two-tier package design (`create-rovixjs` + `@rovixjs/cli`), dependency-light initializer, parent-filesystem transactional staging (`CLI-007`), deterministic existing-directory policy, differentiated database templates (Prisma, Drizzle, Mongoose, Minimal), standardized package-manager invocation, and developer command specification                                                                                                                                                                                                                                                                                                                                                    | `docs/architecture/phase-09-cli-project-generator-design.md`, ADR-032                                                                                                                                            |
| 09.2 - Standalone initializer (create-rovixjs)    | Completed                    | Standalone zero-dependency project initializer (`create-rovixjs`), interactive terminal wizard, non-interactive flags, JSON plan files, transactional sibling-filesystem staging, existing-directory safety, Minimal & Database starters (Prisma, Drizzle, Mongoose), package manager & Git integration, and full audit remediation                                                                                                                                                                                                                                                                                                                                                                                                | `docs/development/phase-09-2-create-rovixjs.md`, `docs/development/phase-09-2-remediation-report.md`, `tests/cli-*.test.ts`, ADR-032                                                                             |
| 09.3 - Developer CLI and feature generators       | Completed                    | Developer CLI package (`@rovixjs-internal/cli` / `@rovixjs/cli`) with executable `rovix`, zero runtime dependencies, dual-style generators (controller, service, repository, middleware, guard, validator, feature) with live tsc verification, project diagnostics (`rovix doctor`) with complete secret redaction, and create-rovixjs template integration                                                                                                                                                                                                                                                                                                                                                                       | `docs/development/phase-09-3-independent-audit.md`, `docs/development/phase-09-3-remediation-report.md`, `tests/cli-tooling-*.test.ts`, `tests/cli-generators.test.ts`, `tests/cli-doctor.test.ts`, ADR-032      |
| 09.4 - Final stabilization & release readiness    | Completed                    | Ecosystem-wide stabilization, multi-starter E2E matrix verification (Minimal, Prisma, Drizzle, Mongoose), live socket execution, cross-platform CI verification (Windows/Linux), 100% manifest-driven runtime checks, --cwd generator options, and comprehensive release readiness audit                                                                                                                                                                                                                                                                                                                                                                                                                                           | `docs/development/phase-09-4-final-audit-report.md`, `docs/development/phase-09-4-remediation-report.md`, `docs/development/phase-09-4-e2e-report.md`, `tests/cli-e2e-matrix.test.ts`, ADR-032                   |
| 09.5 - Starter & generator modernization          | Completed                    | Starter templates modernized with Phase 06/07/08 observability, Pino logger, and body parsing (`bodyParser: true`), route generator (`rovix generate route`), and expanded doctor diagnostics                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | `docs/development/phase-09-cli-project-generator.md`, `tests/cli-*.test.ts`, ADR-036                                                                                                                             |
| 10 - Testing, benchmarking and optimization       | Completed                    | Dedicated 9-category benchmark infrastructure (`benchmarks/`), Native Node.js comparative evidence, hot-path zero-tuple header & response optimizations, fast-path percent-decoding & single route-context allocation, cached DI singleton resolution, and automated performance regression test suite (`tests/performance-regression.test.ts`)                                                                                                                                                                                                                                                                                                                                                                                    | `docs/development/phase-10-benchmarking.md`, `docs/development/phase-10-optimization-report.md`, `tests/performance-regression.test.ts`, `benchmarks/results/`                                                   |
| 10 - Testing package (`PKG-027` / `TEST-001`)     | Completed                    | Official runner-agnostic testing package (`@rovixjs-internal/testing`) with zero third-party runtime dependencies: `createTestApplication`, `withTestApplication`, `withTestServer`, socket-free `injectRequest`, dual-mode `createTestClient`, `createFakeClock`, `createTestLogger`, typed override builders, `createResourceTracker`, `createLeakDetector`, assertion helpers, and HTTP/Database adapter conformance suites                                                                                                                                                                                                                                                                                                     | `packages/testing/`, `docs/development/phase-10-testing-package.md`, `tests/testing-unit.test.ts`, `tests/testing-integration.test.ts`, `tests/testing-consumer.test.ts`                                         |
| 11 - Documentation content & DX audit             | Completed                    | Complete documentation accuracy audit, Mongoose/HTTP import corrections, complete 13-section Users CRUD tutorial with Drizzle ORM, Zod Standard Schema, constructor DI, Vitest tests, database compatibility matrix, auth/pagination/error tutorials, and automated code verification (71 examples, 7 TS projects, 9 execution fixtures, 87 assertions)                                                                                                                                                                                                                                                                                                                                                                            | `docs/development/phase-12-content-dx-audit.md`, `docs/DOCUMENTATION_VERIFICATION.md`                                                                                                                            |
| 11 - Documentation reliability & examples         | Completed                    | In-repo automated documentation verification harness (`tooling/docs-verification/`, `scripts/verify-docs-examples.mjs`, `tests/docs-examples.test.ts`, CI gate) auditing 298 blocks across 35 active files (`0` unclassified, `253` links/anchors verified, `125/125` strict TS compilations, `107/107` runtime executions including functional, class, JS `.mjs`, and `@rovixjs-internal/testing` examples, `23/23` CLI parity checks); documentation versioning (`docs/VERSIONING.md`, `docs/versions.json`); synchronized website API contracts (`docs/website/`) & 15-package packer (`scripts/pack-for-website.mjs`); SSR/SEO/AI-search/deployment & bundle footprint test suite (`tests/phase11-ssr-seo-deployment.test.ts`) | `PHASE_11_COMPLETION_AUDIT.md`, `docs/VERSIONING.md`, `docs/versions.json`, `tooling/docs-verification/`, `tests/docs-examples.test.ts`, `tests/phase11-ssr-seo-deployment.test.ts`                              |
| 12 - VS Code extension & CLI JSON protocol        | Completed                    | Versioned CLI JSON protocol (`v1.0.0`) retained in `packages/cli` (`rovix protocol --json`, `rovix generate --json`, `rovix doctor --json`, and non-executing static `rovix inspect --json` supporting `routes.group`, `defineController`, `.ts`/`.mts`/`.js`/`.mjs` components, and JSON argument-error responses); official VS Code extension extracted into standalone repository [`RovixJS/rovixjs-vscode`](https://github.com/RovixJS/rovixjs-vscode)                                                                                                                                                                                                                                                                         | `PHASE_12_COMPLETION_AUDIT.md`, `docs/development/phase-12-vscode-extension.md`, `tests/cli-protocol-inspect.test.ts`, ADR-037                                                                                   |
| 13 - Release preparation & real-world integration | Completed (baseline release) | Published `@rovixjs/*` (`0.1.2`) and `rovixjs` (`0.1.4`), isolated PostgreSQL Todo REST API fixture, and lifecycle/DI/middleware compatibility fixes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `tests/phase13-realworld-integration.test.ts`, `tests/fixtures/phase13-realworld-todo/`                                                                                                                          |
| 14 - Authentication & authorization ecosystem     | Completed                    | Modular `@rovixjs/auth`, `@rovixjs/auth-jwt` (`jose` + refresh rotation), `@rovixjs/auth-session`, `@rovixjs/auth-testing`, `@rovixjs/http` secure cookie utilities, 15 developer guides, and isolated Phase 14 auth integration fixture                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `ADR-041`, `docs/development/phase-14-authentication-authorization.md`, `tests/phase14-auth-integration.test.ts`                                                                                                 |
| 15 - Distributed storage, cache & observability   | Completed                    | `@rovixjs/cache` (`MemoryCacheStore`, `CacheManager`, `httpCache`), `@rovixjs/storage-redis` (atomic Lua auth/rate-limit/cache/KV/lock + `InMemoryRedisServer`), `@rovixjs/storage-postgres` (`pg` transactional auth adapters), `@rovixjs/telemetry-opentelemetry` (optional `@opentelemetry/api` bridge), OTLP HTTP/JSON & `HealthCheckRegistry` in `@rovixjs/observability`, 20 developer guides, and multi-instance distributed integration fixture                                                                                                                                                                                                                                                                            | `ADR-042`, `docs/development/phase-15-distributed-storage-cache-observability.md`, `tests/phase15-distributed-integration.test.ts`                                                                               |
| 16 - Background jobs, queues, scheduler & SSE     | Completed                    | `@rovixjs/jobs`, `@rovixjs/storage-redis` (`RedisQueueStore`, `RedisSchedulerStore`), `@rovixjs/stream`, streaming `HttpResponse.stream`, workload metrics in `@rovixjs/observability`, CLI generators, 4 developer guides, and multi-instance fixture                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `ADR-043`, `docs/development/phase-16-jobs-queues-streaming.md`, `tests/phase16-jobs-integration.test.ts`                                                                                                        |
| 17 - Infra verification & WebSocket foundation    | Completed                    | `@rovixjs/websocket` (`NodeWebSocketAdapter`, `WebSocketGateway`, `MemoryWebSocketBroker`, `RedisWebSocketBroker`, `JobWebSocketBridge`), `@rovixjs/storage-redis` Lua payload/result isolation + cleanup + atomic family init, `@rovixjs/storage-postgres` pool error handling + rollback release hardening, `@rovixjs/http` & `@rovixjs/node` `beforeClose` lifecycle hook, WebSocket metrics in `@rovixjs/observability`, `websocket` (`ws`) CLI generator, 7 guides, WebSocket benchmarks, and integration suites (`ADR-044`); live external Redis/PostgreSQL integration checks gated by `ROVIX_REDIS_TEST_URL` / `POSTGRES_URL`                                                                                              | `ADR-044`, `docs/development/phase-17-websocket-infra-verification.md`, `tests/websocket-core.test.ts`, `tests/websocket-integration.test.ts`, `tests/infra-verification.test.ts`                                |
| 18 - Production readiness & live CI verification  | Completed                    | Isolated `docker-compose.test.yml` (`redis:8.10.1-alpine`, `postgres:18.6-alpine`), strict `ROVIX_REQUIRE_INFRA_TESTS=1` mode and `scripts/verify-infra-results.mjs` eliminating all 5 skipped infra tests, GitHub Actions service-container CI, HTTP/1.1 keep-alive shutdown drain (`@rovixjs/node`), cooperative shutdown job release (`@rovixjs/jobs`), RFC 6455 minimal-length + room cleanup + sync rate-limit hardening (`@rovixjs/websocket`), SSE redaction & polling fixes (`@rovixjs/stream`), security/HTTP header & cookie hardening (`@rovixjs/security`, `@rovixjs/http`), storage close/tx timeout hardening (`@rovixjs/storage-redis`, `@rovixjs/storage-postgres`), and `ADR-045`                                 | `ADR-045`, `docs/development/phase-18-production-readiness.md`, `.github/workflows/ci.yml`, `docker-compose.test.yml`, `tests/phase18-security-hardening.test.ts`, `tests/phase18-lifecycle-reliability.test.ts` |

Implementation of a proposed design records evidence; it does not automatically change the proposal or pending status in the master specification or decision registry.

## Current capabilities

### Core

- Six-state isolated application lifecycle with coalesced initialization and shutdown.
- Immutable validated configuration with safe cloning, freezing, explicit secret paths, and redacted serialization.
- Reverse-order, exactly-once resource cleanup under one deadline with aggregated failures.
- Stable Core error codes, preserved causes, metadata-only diagnostics, and a minimal structured logger boundary.
- Branded typed tokens (`createToken<T>`), constructor tokens, string/symbol tokens.
- Zero-decorator, zero-reflection hybrid constructor DI: `static readonly inject = [...] as const` on classes or `defineProvider({ useClass, inject })` for pure/external classes.
- Class, factory, value, and alias provider definitions with `singleton`, `transient`, and `request` scopes, lifecycle hooks (`initialize`, `dispose`), and `final` overrides protection.
- Type-safe functional feature context (`FeatureHandlerContext<T>`) exposing pristine feature context without unsafe casts or parameter duplication.
- Guaranteed controller instance method binding (`controllerInstance[action](context)`).
- Feature visibility boundaries: private-by-default providers, explicit `exports`, declared `dependencies`, and `global` features.
- Startup-time cycle detection (providers and features) and scope violation validation (singleton depending on request-scoped provider).
- Declarative `"METHOD /path"` route mapping and route compilation (`compileFeatureRoutes`).
- Isolated application containers, request-scoped containers with request-level lifecycle disposal, and explicit provider/feature overrides with final protection.

### HTTP and Node

- Transport-neutral request, response, handler, error-handler, middleware, server configuration, and adapter contracts.
- Streaming request bodies and cancellation without automatic buffering.
- Side-effect-free `node:http` adapter construction, asynchronous listen, real resolved addresses, retained startup causes, and idempotent/coalesced lifecycle operations.
- Safe fallback 500 behavior, customizable request error translation, and isolated error observation.
- Centralized HTTP error handling, RFC 7807 Problem Details serialization (`application/problem+json`), typed `HttpError` hierarchy, correlation IDs, and production detail/stack redaction.
- Graceful connection drain with abort-driven forced close under Core's shutdown deadline.

### Request Body & Data Parsing

- Zero-dependency request body parsing foundation supporting JSON, Text, URL-encoded forms, and Multipart/form-data.
- Single-consumption guarantee: stream reads are coordinated through WeakMap-backed promise coalescing, preventing double-read and stream exhaustion errors.
- Dynamic streaming body size limits (default 1 MB for JSON/text/forms, 10 MB for multipart): early fast-fail on `Content-Length` and per-chunk stream bounds throwing `413 Payload Too Large` (`ROVIX_BODY_TOO_LARGE`) without unbounded memory accumulation.
- Content-type negotiation and media-type parsing: RFC 7231 / RFC 2045 parameter parsing, structured JSON (`application/*+json`), case-insensitivity, and `415 Unsupported Media Type` (`ROVIX_UNSUPPORTED_MEDIA_TYPE`) enforcement.
- Character encoding negotiation: charset extraction (`utf-8`, `iso-8859-1`/`latin1`, `ascii`, `utf-16le`) and `400 Bad Request` (`ROVIX_UNSUPPORTED_ENCODING`) for invalid encodings.
- Form data and URL-encoded parsing: space decoding (`+` and `%20`), repeated keys as arrays, and protection against malformed percent-encoding (`400 Bad Request`).
- Multipart/form-data parsing: RFC 2046 boundary validation, text field extraction, and file uploads with metadata (`name`, `filename`, `contentType`, `size`, `data`, `headers`) and path-traversal sanitization (`sanitizeFilename`).
- Deep prototype-pollution defense: stripping `__proto__`, `constructor`, and `prototype` keys and constructing null-prototype dictionaries across JSON and form parsers.
- First-class developer API on `HandlerContext` (`ctx.body`, `ctx.readJson()`, `ctx.readText()`, `ctx.readUrlEncoded()`, `ctx.readMultipart()`, `ctx.readBody()`, `ctx.parseBody()`), pre-parsing middleware `bodyParser()`, application option `createApplication({ bodyParser: true })`, and seamless schema validation integration.

### Router and middleware

- Static, dynamic (`:param`), multi-parameter (`/users/:userId/posts/:postId`), and terminal catch-all (`*path`) routes with deterministic precedence independent of registration order.
- Root and nested group routes, one or many methods, `routes.all()` for all 7 standard HTTP methods, route IDs, metadata, and exact method matching.
- Construction-time structural conflict checks, duplicate-method validation, and route-definition validation.
- Safe request-target parsing, duplicate/trailing separator policy, once-decoded parameters, frozen null-prototype parameter records, and fixed malformed-target 400 behavior.
- Configurable HTTP method mismatch negotiation (`405 Method Not Allowed` with `Allow` header or custom handler) preserving 404 baseline by default.
- Opt-in automatic `HEAD` handling (`autoHead: true` executing GET handler with body stripped) and automatic `OPTIONS` handling (`autoOptions: true` emitting 204 with `Allow` header).
- Router introspection via `router.match(method, url)` and `router.findAllowedMethods(url)`.
- Compile-time route parameter type inference (`ExtractRouteParams<TPath>`) supporting clean TypeScript parameter autocomplete.
- Application, nested group, and route middleware compiled once with short-circuiting, reverse unwind, normal error recovery, and guarded continuation.
- An ordinary transport-neutral `router.handle` that works through the existing Node/Core application lifecycle.

### Validation

- Zero-dependency validation engine supporting the Standard Schema v1 (`~standard`) specification for ecosystem schema libraries (Zod, Valibot, ArkType).
- Plain function validator support with synchronous and asynchronous execution.
- Typed validation middleware (`createValidationMiddleware`) for request body, query, params, and headers.
- WeakMap-backed storage (`getValidatedData(context)`) guaranteeing non-destructive operation on frozen router contexts.
- Structured `ValidationError` (400 Bad Request) emitting RFC 7807 problem details with issue paths and codes.

### Security

- Configurable security headers middleware enforcing HSTS, CSP, X-Content-Type-Options, X-Frame-Options, Referrer-Policy, and Permissions-Policy.
- Strict CORS middleware with string, array, RegExp, and function origin allowlists, preflight 204 caching, and credentials safety invariants.
- CSRF protection via Double Submit Cookie pattern using timing-safe comparison and automatic exclusion of safe methods.
- Proxy trust resolution with CIDR subnet matching (`isIpInCidr`), hop-count limits, and loopback defaults.
- Streaming body size limit enforcement (413 Payload Too Large) without full payload buffering.
- Prototype pollution defense in JSON body reading via `Object.create(null)` sanitization.
- Request timeout middleware (408 Request Timeout).
- Sliding-window rate limiting with auto-swept `MemoryRateLimitStore`, distributed `RateLimitStore` contract, and standard rate-limit headers.
- Declarative `securityPreset` combining headers, CORS, body limits, and rate limiting in a single call.

### Database

- Strongly typed, generic adapter contracts (`DatabaseAdapter<TClient, TOptions>`, `DatabaseConnection<TClient>`, `DatabaseConnectionOptions`) exposing native ORM/ODM clients with original types (reaffirming ADR-017).
- Branded, collision-free dependency injection tokens (`getDatabaseToken<TClient>(name)` and `getDatabaseConnectionToken<TClient>(name)`) with deterministic caching.
- Native Core lifecycle integration: connections initialize in topological order; failures trigger transactional rollback; `application.shutdown()` executes bounded reverse topological cleanup.
- Resilient optional connections: `optional: true` allows startup to succeed when secondary/optional databases fail, returning `"unavailable"` health status without aborting startup.
- Multi-connection registration via `createDatabaseFeature` (and `defineDatabaseFeature`) and isolated `DatabaseRegistry` preventing duplicate connection names.
- Explicit health-check diagnostics (`DatabaseHealthCheck`, `createDatabaseHealthChecker`) supporting `"healthy"`, `"unhealthy"`, `"unavailable"`, and `"degraded"` states with millisecond latency tracking.
- Automatic secret credential redaction (`redactDatabaseSecrets`, `redactDatabaseUrl`, `redactDatabaseError`) preventing passwords and auth tokens from leaking into logs, health diagnostics, or error causes.
- Zero mandatory decorators: full DX parity for functional features (`ctx.context.db`) and class controllers/services (`static readonly inject = [getDatabaseToken()]`).

### Prisma Database Adapter

- Official Prisma database adapter package `@rovixjs-internal/db-prisma` providing typed adapter creation (`createPrismaAdapter`).
- Reaffirms ADR-017: exposes native `PrismaClient` directly into DI container and route contexts without query facades or synthetic repository layers.
- Client resolution: supports existing client instances, constructors (`new PrismaClient()`), or factories (`() => new PrismaClient()`) with preserved model autocomplete and transaction types.
- Branded tokens via `getPrismaToken<TClient>(name)` and `getPrismaConnectionToken<TClient>(name)` delegating to core database tokens.
- Lifecycle integration: connects during application startup (`$connect()`) and disconnects gracefully in reverse registration order (`$disconnect()`) during application shutdown.
- Resilient optional failure safety: `optional: true` allows startup to continue if database is down; property access throws actionable `DatabaseConnectionError`; proxy thenable traps prevent unhandled rejections during promise resolution.
- Transaction support: native support for interactive (`$transaction(async (tx) => ...)`) and sequential (`$transaction([p1, p2])`) transactions.
- Health checks: automated `$queryRawUnsafe("SELECT 1")`, MongoDB `$runCommandRaw({ ping: 1 })`, or custom ping callback with millisecond latency tracking.
- Secret redaction: connection URLs, credentials, and query tokens in error messages and health pings are automatically sanitized.
- Full DX parity: functional route handlers access client via `getPrismaClient(container)`, class controllers/services inject via `static readonly inject = [getPrismaToken()]`.

### Drizzle Database Adapter

- Official Drizzle ORM adapter package `@rovixjs-internal/db-drizzle` providing typed adapter creation (`createDrizzleAdapter`).
- Reaffirms ADR-017: exposes native Drizzle instance and schema query builders directly into DI container and route contexts without query facades or synthetic repository layers.
- Driver-agnostic flexibility: supports PostgreSQL (`pg`, `postgres-js`, Neon), MySQL (`mysql2`), and SQLite (`better-sqlite3`, `bun:sqlite`).
- Source resolution: supports existing Drizzle instance, descriptor `{ db, client?, close? }`, or synchronous/asynchronous factory function.
- Driver pool cleanup detection: automatically inspects and invokes driver teardown (`close` callback, `client.end()`, `client.close()`, `client.destroy()`, or `db.$client?.end/close/destroy()`) with `raceWithSignal` timeout/cancellation handling.
- Branded tokens via `getDrizzleToken<TDatabase>(name)` and `getDrizzleConnectionToken<TDatabase>(name)` delegating to core database tokens.
- Lifecycle integration: initializes during application startup and closes driver pools in reverse registration order during application shutdown.
- Resilient optional failure safety: `optional: true` allows startup to continue if database is down; property and query access throw actionable `DatabaseConnectionError`; proxy thenable traps prevent unhandled rejections during promise resolution.
- Transaction support: native support for interactive transactions (`db.transaction(async (tx) => ...)`) preserving dialect transaction context.
- Health checks: automated `db.execute("SELECT 1")` or raw driver query fallback with millisecond latency tracking.
- Secret redaction: connection URLs, credentials, and query tokens in factory errors and health check pings are automatically sanitized.
- Full DX parity: functional route handlers access client via `getDrizzleClient(container)`, class controllers/services inject via `static readonly inject = [getDrizzleToken()]`.

### Mongoose Database Adapter

- Official Mongoose adapter package `@rovixjs-internal/db-mongoose` providing typed adapter creation (`createMongooseAdapter`).
- Reaffirms ADR-017: exposes native Mongoose `Connection`, `Model`, schemas, and `ClientSession` directly into DI container and route contexts without query facades or synthetic repository layers.
- Application isolation: strictly uses `mongoose.createConnection()` instead of the global default connection singleton, preventing cross-tenant and cross-test state pollution.
- Source resolution: supports MongoDB connection URI string, pre-instantiated `Connection` instance, descriptor `{ connection, close?, manageConnection? }`, or synchronous/asynchronous factory function.
- Connection ownership: respects external ownership with `manageConnection: false`; external connections are not closed on application shutdown unless explicitly requested.
- Model registration & overwrite prevention: compiles models per-connection and safely reuses existing models in `connection.models[name]` to prevent `OverwriteModelError`.
- Branded tokens via `getMongooseToken(name)`, `getMongooseConnectionToken(name)`, and connection-scoped model tokens `getMongooseModelToken(model, conn)`.
- Lifecycle integration: connects during application startup and closes connections in reverse registration order during application shutdown, with emergency `destroy()` fallback.
- Resilient optional failure safety: `optional: true` allows startup to continue if MongoDB is down; client and model property access throw actionable `DatabaseConnectionError`; proxy thenable traps prevent unhandled rejections during promise resolution.
- Multi-document transactions: native support for interactive sessions and multi-document transactions (`connection.startSession()`, `session.withTransaction()`) with documented replica set requirement.
- Health checks: automated `connection.db.command({ ping: 1 })` or `admin().ping()` with millisecond latency tracking.
- Secret redaction: connection URIs with embedded passwords (`mongodb://user:pass@host/db`) and credentials in errors and health check pings are automatically sanitized.
- Full DX parity: functional route handlers access client and models via `getMongooseClient(container)` and `getMongooseModel(container, "User")`, class controllers/services inject via `static readonly inject = [getMongooseToken(), getMongooseModelToken("User")]`.

### Pino Logging (@rovixjs-internal/logger-pino)

- Official Pino structured logging integration package `@rovixjs-internal/logger-pino` providing `createLogger`, `requestLogger`, `createLoggingFeature`, and typed tokens.
- High-performance structured JSON logging with configurable log levels (`trace`, `debug`, `info`, `warn`, `error`, `fatal`, `silent`).
- First-class application lifecycle integration: directly implements `CoreLogger` to capture lifecycle events (`core.lifecycle.initialization.started`, `core.lifecycle.initialization.ready`, `core.lifecycle.shutdown.started`, `core.lifecycle.shutdown.stopped`).
- Request-scoped logging: automatic request ID generation/propagation, child loggers bound with `reqId`, and request completion logging (method, URL, status code, duration in milliseconds).
- Request deduplication: ensures idempotent request logging and prevents duplicate completion entries across nested or re-evaluated handlers.
- Comprehensive error serialization: serializes standard Error objects with preserved stack traces, recursive `cause` serialization, and first-class support for RovixJS framework errors (`RovixError` with `toDiagnostic()`, `HttpError`, `ValidationError`).
- Deep secret redaction: automated multi-layer redaction of passwords, API keys, tokens, auth headers, cookies, and database connection strings in objects, error messages, and stack traces without weakening safe defaults.
- Feature and DI integration: `createLoggingFeature` providing `LOGGER_TOKEN` and `REQUEST_LOGGER_TOKEN` with automatic resource disposal and asynchronous buffer flush on application shutdown.
- Environment-aware output: high-throughput JSON streaming in production, graceful optional development formatting without requiring `pino-pretty` as a mandatory production dependency.

### CLI and Project Initialization

- Official standalone project initializer and scaffolding package `rovixjs` (`packages/rovixjs`), renamed by ADR-039 from the historical `create-rovixjs` identity.
- Zero runtime dependencies: leverages Node.js built-ins (`node:fs/promises`, `node:path`, `node:readline/promises`, `node:child_process`, `node:util`).
- Interactive terminal wizard (`CLI-002`) with step-by-step prompts for project name, starter, ORM/ODM, SQL dialect, package manager, install, and Git initialization with signal/interrupt safety.
- Non-interactive automation (`CLI-006`): comprehensive flags (`--starter`, `--database`, `--dialect`, `--package-manager`, `--install`/`--skip-install`, `--git`/`--skip-git`, `--yes`, `--dry-run`) and declarative JSON plan files (`--plan <file.json>`).
- Transactional sibling-filesystem staging (`CLI-007`): templates are written to `.rovixjs-staging-<uuid>` in the destination's parent directory, verified for file integrity and valid manifests, and atomically published via `fs.rename`. Automatic cleanup on failure or `SIGINT`/`SIGTERM`.
- Deterministic existing directory policy: allows absent or empty directories; immediately aborts if target directory contains existing files to prevent user file clobbering.
- Composable starter templates (`CLI-005`):
  - Minimal Starter: stateless, zero DB packages, production security headers preset (`securityPreset`), centralized RFC 7807 error handling (`createHttpErrorHandler`), request body parsing (`bodyParser: true`), distributed tracing and Prometheus metrics (`observability: observability()`), Pino structured logging, independent liveness/readiness probes, and example domain feature with tests (`GET /api/greeting`, `POST /api/greeting`).
  - Prisma Database Starter: official `@rovixjs-internal/db-prisma` adapter integration, `schema.prisma`, type-safe `UserService` with `getPrismaToken()`, request body parsing, observability, database migration scripts, and database-aware readiness probe.
  - Drizzle Database Starter: official `@rovixjs-internal/db-drizzle` adapter integration, `drizzle.config.ts`, `schema.ts`, dialect driver (`pg`), type-safe `UserService` with `getDrizzleToken()`, request body parsing, observability, migration scripts, and readiness probe.
  - Mongoose Database Starter: official `@rovixjs-internal/db-mongoose` adapter integration, document models, type-safe `UserService` with `getMongooseModelToken()`, request body parsing, observability, and connection-state readiness probe.
- Decoupled tooling integration (`CLI-008`): auto-detects `pnpm`, `yarn`, and `npm` via user agent and binary presence; safely executes package installation and Git repository initialization without failing or rolling back valid generated project files.

### Developer CLI Tooling (@rovixjs/cli)

- Official developer CLI package `@rovixjs-internal/cli` (`@rovixjs/cli`) providing the standalone `rovix` command-line executable (`packages/cli`).
- Zero runtime dependencies: leverages Node.js built-ins (`node:fs/promises`, `node:path`, `node:util`, `node:child_process`).
- Fast, non-blocking execution: instant argument parsing via `node:util.parseArgs`, ANSI styling with `NO_COLOR` and `process.stdout.isTTY` detection, and sub-20ms startup.
- Dual-style feature generators (`CLI-009`):
  - `controller`: class style with `RouteContext<NodeHttpRequest>` and `HttpResponse`, or functional `registerXController(routes)`.
  - `route`: functional route declaration (`registerXRoutes(routes)`) or class route declaration (`XRoute`) with `RouteRegistry<NodeHttpRequest>`.
  - `service`: class domain service with constructor injection readiness, or functional domain functions.
  - `repository`: class data-access repository with constructor DI, or functional queries.
  - `middleware`: functional and class HTTP middleware strictly conforming to `@rovixjs/http` `Middleware<NodeHttpRequest>`.
  - `guard`: security guards throwing `UnauthorizedError` from `@rovixjs/http`.
  - `validator`: class implementing `ValidationSchema<T>` or functional `ValidatorFunction<T>` with `ValidationError` issues list from `@rovixjs/validation`.
  - `feature`: domain feature encapsulating route registration via `defineFeature` and `RouteRegistry<NodeHttpRequest>`.
- Filesystem & path traversal defense: identifier validation rejecting traversal sequences (`..`), slashes, null bytes, and Windows reserved device names (`CON`, `PRN`, `AUX`, `NUL`, `COM1-9`, `LPT1-9`); strict project root containment (`assertSafePathWithinRoot`); and overwrite protection (`--overwrite` / `--dry-run`).
- Project diagnostics engine (`rovix doctor`):
  - Project detection and framework package scope identification (`@rovixjs` vs `@rovixjs-internal`).
  - Core dependency integrity verification (`core`, `node`, `router`).
  - Observability and structured logging package detection (`observability`, `logger-pino`).
  - Database adapter and client pairing validation (Prisma, Drizzle, Mongoose).
  - TypeScript strictness and module resolution checking.
  - Absolute secret credential redaction in environment file inspections.
  - Structured machine-readable JSON output (`--json`) and deterministic exit codes.
- Template integration: generated starters include `${scope}/cli` in `devDependencies` and `"generate": "rovix"` script.

### Quality and packaging

- Strict TypeScript, type-aware linting, formatting, project builds, V8 coverage, package export maps, linked ESM smoke tests, and clean packed ESM/TypeScript consumer tests for all 12 packages.
- CI validation on the currently configured toolchain matrix. The matrix is evidence, not the final consumer support policy.
- Zero third-party framework runtime dependencies across all packages (`@prisma/client`, `drizzle-orm`, and `mongoose` are optional peer dependencies in database adapters).

## Verification record

### Phase 12 VS Code Extension & CLI JSON Protocol Verification (ADR-037)

The Phase 12 delivery and hardening recorded (`PHASE_12_COMPLETION_AUDIT.md`):

- 626 passing Vitest tests across 46 files with V8 coverage enabled (`tests/cli-protocol-inspect.test.ts`: 11 tests; `tests/vscode-extension.test.ts`: 10 tests, including verification against all 4 real `create-rovixjs` generated starters and strict TypeScript compilation of all 8 snippets);
- overall V8 coverage across `packages/*/src/**/*.ts`: 81.09% statements, 71.2% branches, 86.68% functions, and 81.51% lines (`cli/src/inspect` at 82.74% statements);
- passing formatting (`prettier --check .`), lint (`eslint . --max-warnings 0`), strict type checking (`tsc -b --pretty false`), project builds across all 15 TS project targets (`packages/*`), contracts (`pnpm test:contracts` across 15 workspace ESM exports), packed package validation (`pnpm validate:packages` across 15 tarballs), recursive workspace resolution (`pnpm validate:workspace` across all 17 workspace entries), and documentation verification (`pnpm verify:docs` across 35 files / 299 blocks);
- standalone VS Code extension extracted to https://github.com/RovixJS/rovixjs-vscode;
- `git diff --check` clean with zero whitespace or conflict-marker issues.

### Phase 09.5 Starter & Generator Modernization Verification (ADR-036)

The Phase 09.5 Modernization delivery recorded:

- 561 passing Vitest tests across 39 files with v8 coverage enabled;
- 100% test pass rate across unit tests, integration tests, contract validation, and E2E generator matrix;
- full verification of modernized starter templates (Minimal, Prisma, Drizzle, Mongoose) with Phase 06/07/08 capabilities (`bodyParser: true`, `observability: observability()`, `POST /api/greeting`, `POST /api/users`);
- route generator (`rovix generate route <name>`, alias `rt`) verified in both functional and class styles under `tsc --noEmit`;
- doctor diagnostics verified for observability and logging dependencies;
- passing formatting (`prettier --check .`), lint (`eslint . --max-warnings 0`), strict type checking (`tsc -b --pretty false`), project builds, contracts (`pnpm test:contracts`), and packed package validation (`validate:packages`).

### Phase 10 verification

The Phase 10 delivery and performance optimization recorded:

- 396 passing Vitest tests across 35 files (390 legacy + 6 Phase 10 performance regression and hot path threshold tests in `tests/performance-regression.test.ts`);
- dedicated 9-category benchmark infrastructure in `benchmarks/` with microsecond latency percentiles, memory sampling (RSS & heapUsed), CPU tracking, and machine-readable JSON telemetry (`benchmarks/results/baseline.json`, `benchmarks/results/optimized.json`);
- measurable comparative throughput against native Node.js HTTP server: RovixJS static routes achieve 4,141.24 RPS (4.81 ms latency) vs native Node.js 3,263.14 RPS (6.09 ms latency); dynamic routes achieve 3,935.93 RPS (5.06 ms latency);
- proven micro-benchmark hot path improvements: router static matching throughput increased by +181.8% to 457,966 ops/s (2.0 µs); single parameter matching increased by +135.7% to 222,266 ops/s; multi-parameter matching increased by +393.8% to 309,178 ops/s; 50-route compilation increased by +407% to 2,323 ops/s; full request lifecycle with JSON body increased by +17.8% to 3,130.39 RPS;
- verified architectural parity: functional controller dispatch (1,440,079 ops/s, 0.5 µs) and class-based controller dispatch with DI resolution (1,468,361 ops/s, 0.5 µs) achieve complete throughput and latency parity;
- full benchmarking documentation in `docs/development/phase-10-benchmarking.md` and detailed optimization report in `docs/development/phase-10-optimization-report.md`;
- zero new production dependencies;
- passing formatting (`prettier --check .`), lint (`eslint . --max-warnings 0`), strict type checking (`tsc -b --pretty false`), project builds, contracts (`pnpm test:contracts`), and git diff check;
- passing workspace ESM consumer validation with all 12 packages;
- passing clean packed tarball validation (`pnpm validate:packages`) with all 12 packages packed and verified in an isolated TypeScript consumer;
- passing recursive workspace check (`pnpm validate:workspace`) across all 14 workspace projects.

### DX Evolution & Framework Hardening (`ADR-040`)

Completed after independent application reviews under `ADR-040`:

- **Minimal + Flexible DX**: Added `createApp()` and `mountApplicationFeatures()` in `@rovixjs/node` with sensible defaults (RFC 7807 error redaction, security headers, optional CORS/rate limiting, observability, body parsing, `.start()` graceful shutdown) while preserving `createNodeHttpApplication` and `@rovixjs/core`'s HTTP isolation; redesigned `rovixjs` starter templates (`minimal`, `prisma`, `drizzle`, `mongoose`) and `@rovixjs/cli` generators with zero manual `application.container?.get(...)` wiring or `as` casts.
- **Type Safety (Phases A–C)**: Relaxed `ClassConstructor<T>` / `ProviderLifecycle<T>` / typed `defineProvider({ inject, factory / useClass })` and `@rovixjs/testing` overrides; added compile-time controller action verification (`defineController`, `registerController`, `app.controller`, `defineFeature`), route parameter inference (`ExtractRouteParams`), unified Standard Schema v1 validation in `@rovixjs/http` (`RouteRegistrationOptions.schema`, `ctx.validated`), and `TypedHttpResponse<TData>`.
- **AST Workspace Inspector (Phase D)**: Replaced regex route parsing in `packages/cli/src/inspect` with a zero-dependency TypeScript/JS lexer and scoped structural walker supporting arbitrary receiver names, `.on()`, nested `.group()`, cross-file helpers, middleware/feature/controller metadata, and dynamic params.
- **Security Redaction & Distributed Rate Limiting (Phases E–F)**: Added deep secret redaction across `createHttpErrorHandler` (including cause chains and whitespace-bounded URI credentials), `@rovixjs/logger-pino` (metadata, SQL parameters, `AggregateError.errors`, cycles, child bindings), and `@rovixjs/observability` (span status messages & exceptions); added zero-dependency atomic `RedisRateLimitStore`, bounded `maxKeys` in `MemoryRateLimitStore`, and configurable `failureMode` (`fail-closed` / `fail-open`).
- **Pagination & Explicit Timezone/Date Utilities (Phase G)**: Added `normalizePagination`, `parsePaginationQuery`, `createPaginationMeta` (`totalPages = 0` on zero total), and `paginate` in `@rovixjs/http`, plus explicit IANA timezone date helpers (`isIsoDateString`, `parseDateOnly`, `formatDateOnlyInTimeZone`, `todayDateOnlyInTimeZone`, `toUtcTimestamp`, `getTimeZoneDayRange`) in `@rovixjs/core`.

### Phase 11 website progress

Phase 11 remains in progress. The independent `rovixjs-website` repository now has a verified RovixJS-backed React 19 SSR documentation experience at commit `548f3c1`:

- premium responsive light/dark design, self-hosted typography, official brand assets, interactive CLI sequence, architecture explorer, local documentation search, copy controls, and mobile navigation;
- native RovixJS server integration with SSR, hydration, static asset delivery, CSP nonces, request cancellation, HEAD semantics, JSON APIs, and graceful cleanup;
- 13 searchable documentation routes with SSR JSON-LD breadcrumbs;
- homepage performance presentation restricted to committed Phase 10 telemetry; unverified external-framework comparisons and unreleased `v1.0.0` claims are regression-tested as absent;
- passing strict TypeScript check and production client/server builds;
- passing seven-suite website validation: 11 security tests, 7 request/response bridge tests, 5 hydration tests, 71 live integration/performance tests, 31 real-browser tests, 13 real-browser theme tests, and the Documentation Example Verification suite;
- automated documentation example verification: 51/51 published documentation examples discovered, classified, and audited under a zero-silent-skip policy; 6/6 TypeScript virtual projects programmatically compiled; 8/8 runtime execution fixtures passing 67/67 assertions across app setup, routing, DI, validation, security presets, error handling, database health checks, and CLI project plan staging;
- recorded live website SSR sample: p50 10.08 ms and p95 15.47 ms across 50 consecutive local requests on the verification host. This is evidence from that run, not a portable production budget.

The Phase 11 exit gate is not yet complete. Remaining work includes versioned documentation, a recorded new-user usability review, formal accessibility auditing, a stable site performance budget, client bundle splitting (the current production build warns about a 689.93 kB minified entry chunk), deployment/operations evidence, and configuring a remote for the independent website repository.

### Phase 09.4 verification

The Phase 09.4 delivery and final stabilization recorded:

- 390 passing Vitest tests across 34 files (381 legacy + 9 Phase 09.4 comprehensive E2E matrix tests across all 4 starters, real HTTP socket execution, all 7 generators in both styles, flags, path safety, and doctor diagnostics);
- full final technical, architectural, security, and stability audit documented in `docs/development/phase-09-4-final-audit-report.md`;
- full remediation and stabilization report in `docs/development/phase-09-4-remediation-report.md`;
- full end-to-end matrix report in `docs/development/phase-09-4-e2e-report.md`;
- formal audit verdict: Approved for Release Readiness;
- passing formatting (`prettier --check .`), lint (`eslint . --max-warnings 0`), strict type checking (`tsc -b --pretty false`), project builds, contracts (`pnpm test:contracts`), and git diff check;
- passing workspace ESM consumer validation with all 12 packages (`create-rovixjs`, `@rovixjs-internal/cli`, + 10 internal packages);
- passing clean packed tarball validation (`pnpm validate:packages`) with all 12 packages packed and verified in an isolated TypeScript consumer;
- passing recursive workspace check (`pnpm validate:workspace`) across all 14 workspace projects.

These figures are delivery evidence from `docs/development/phase-09-4-final-audit-report.md`, `docs/development/phase-09-4-remediation-report.md`, and `docs/development/phase-09-4-e2e-report.md`. They are not coverage thresholds; exact gates remain pending under `TEST-010`.

### Phase 09.3 verification

The Phase 09.3 delivery recorded:

- 381 passing Vitest tests across 33 files (350 legacy + 31 Phase 09.3 CLI tests across unit, generator with live `tsc --noEmit`, doctor, and subprocess smoke test suites);
- full independent technical, security, and distribution audit documented in `docs/development/phase-09-3-independent-audit.md`;
- full remediation and verification report in `docs/development/phase-09-3-remediation-report.md`;
- formal audit verdict: Approved;
- passing formatting (`prettier --check .`), lint (`eslint . --max-warnings 0`), strict type checking (`tsc -b --pretty false`), project builds, contracts (`pnpm test:contracts`), and git diff check;
- passing workspace ESM consumer validation with all 12 packages (`create-rovixjs`, `@rovixjs-internal/cli`, + 10 internal packages);
- passing clean packed tarball validation (`pnpm validate:packages`) with all 12 packages packed and verified in an isolated TypeScript consumer;
- passing recursive workspace check (`pnpm validate:workspace`) across all 14 workspace projects.

These figures are delivery evidence from `docs/development/phase-09-3-independent-audit.md` and `docs/development/phase-09-3-remediation-report.md`. They are not coverage thresholds; exact gates remain pending under `TEST-010`.

### Phase 09.2 verification

The Phase 09.2 delivery and post-audit remediation recorded:

- 350 passing Vitest tests across 29 files (313 legacy + 37 Phase 09.2 CLI tests across unit, staging, rendering, and smoke suites, including live `tsc --noEmit` compilation tests across all 4 starters and Windows atomic rename verification);
- full remediation of all 11 findings from the Phase 09.2 Independent Technical, Security & Distribution Audit (`docs/development/phase-09-2-independent-audit.md`), documented in `docs/development/phase-09-2-remediation-report.md`;
- formal audit verdict: Approved with External Prerequisites (`@rovixjs` npm organization reservation and Phase 13 package publication);
- passing formatting (`prettier --check .`), lint (`eslint . --max-warnings 0`), strict type checking (`tsc -b --pretty false`), project builds, contracts, and git diff check;
- passing workspace ESM consumer validation with all 11 packages (`create-rovixjs` + 10 `@rovixjs-internal/*` packages);
- passing clean packed tarball validation (`pnpm validate:packages`) with all 11 packages packed and verified in an isolated TypeScript consumer;
- passing recursive workspace check (`pnpm validate:workspace`) across all 13 workspace projects.

These figures are delivery evidence from `docs/development/phase-09-2-create-rovixjs.md` and `docs/development/phase-09-2-remediation-report.md`. They are not coverage thresholds; exact gates remain pending under `TEST-010`.

### Phase 08.4 verification

The Phase 08.4 delivery recorded:

- 312 passing Vitest tests across 25 files (287 legacy + 25 Phase 08.4 Mongoose adapter tests);
- overall V8 coverage: 86.99% statements, 76.95% branches, 89.91% functions, and 87.25% lines;
- Mongoose Adapter (`db-mongoose`) V8 coverage: 75.66% statements, 71.50% branches, 74.46% functions, and 76.92% lines;
- Drizzle Adapter (`db-drizzle`) V8 coverage: 85.46% statements, 75.16% branches, 87.87% functions, and 85.79% lines;
- Prisma Adapter (`db-prisma`) V8 coverage: 85.00% statements, 78.57% branches, 88.00% functions, and 84.74% lines;
- Database V8 coverage: 94.19% statements, 80.76% branches, 95.31% functions, and 94.11% lines;
- Core V8 coverage: 90.07% statements, 77.63% branches, 93.57% functions, and 90.38% lines;
- HTTP V8 coverage: 90.90% statements, 86.98% branches, 97.05% functions, and 90.69% lines;
- Router V8 coverage: 86.87% statements, 82.53% branches, 88.37% functions, and 86.61% lines;
- Security V8 coverage: 85.98% statements, 73.31% branches, 89.83% functions, and 86.63% lines;
- Validation V8 coverage: 83.63% statements, 72.34% branches, 100% functions, and 83.33% lines;
- Node V8 coverage: 80.40% statements, 63.38% branches, 80.48% functions, and 80.40% lines;
- passing formatting, lint (`max-warnings 0`), strict type checking (`tsc -b`), build, tests, linked/packed consumer checks (10 packages), workspace/package validation, and `git diff --check`.

These figures are historical delivery evidence from `docs/development/phase-08-4-mongoose-adapter.md`. They are not coverage thresholds; exact gates remain pending under `TEST-010`.

### Historical Phase 08.3 verification

The Phase 08.3 delivery recorded:

- 287 passing Vitest tests across 23 files (256 legacy + 3 Phase 08.2 audit + 28 Phase 08.3 Drizzle adapter tests);
- overall V8 coverage: 88.10% statements, 77.42% branches, 91.57% functions, and 88.25% lines;
- Drizzle Adapter (`db-drizzle`) V8 coverage: 85.46% statements, 75.16% branches, 87.87% functions, and 85.79% lines;
- Prisma Adapter (`db-prisma`) V8 coverage: 85.00% statements, 78.57% branches, 88.00% functions, and 84.74% lines;
- Database V8 coverage: 94.19% statements, 80.12% branches, 95.31% functions, and 94.11% lines;
- Core V8 coverage: 90.07% statements, 77.63% branches, 93.57% functions, and 90.38% lines;
- HTTP V8 coverage: 90.90% statements, 86.98% branches, 97.05% functions, and 90.69% lines;
- Router V8 coverage: 86.87% statements, 82.53% branches, 88.37% functions, and 86.61% lines;
- Security V8 coverage: 85.98% statements, 73.31% branches, 89.83% functions, and 86.63% lines;
- Validation V8 coverage: 83.63% statements, 72.34% branches, 100% functions, and 83.33% lines;
- Node V8 coverage: 80.40% statements, 63.38% branches, 80.48% functions, and 80.40% lines;
- passing formatting, lint (`max-warnings 0`), strict type checking (`tsc -b`), build, tests, linked/packed consumer checks (9 packages), workspace/package validation, and `git diff --check`.

These figures are historical delivery evidence from `docs/development/phase-08-3-drizzle-adapter.md`. They are not coverage thresholds; exact gates remain pending under `TEST-010`.

### Historical Phase 08.2 verification

The Phase 08.2 delivery recorded:

- 256 passing Vitest tests across 21 files (236 legacy + 20 Phase 08.2 Prisma adapter tests);
- overall V8 coverage: 88.30% statements, 77.77% branches, 91.75% functions, and 88.54% lines;
- Database V8 coverage: 94.19% statements, 80.12% branches, 95.31% functions, and 94.11% lines;
- Prisma Adapter (`db-prisma`) V8 coverage: 83.87% statements, 82.05% branches, 84.21% functions, and 85.71% lines;
- Core V8 coverage: 90.07% statements, 77.63% branches, 93.57% functions, and 90.38% lines;
- HTTP V8 coverage: 90.90% statements, 86.98% branches, 97.05% functions, and 90.69% lines;
- Router V8 coverage: 86.87% statements, 82.53% branches, 88.37% functions, and 86.61% lines;
- Security V8 coverage: 85.98% statements, 73.31% branches, 89.83% functions, and 86.63% lines;
- Validation V8 coverage: 83.63% statements, 72.34% branches, 100% functions, and 83.33% lines;
- Node V8 coverage: 80.40% statements, 63.38% branches, 80.48% functions, and 80.40% lines;
- passing formatting, lint (`max-warnings 0`), strict type checking (`tsc -b`), build, tests, linked/packed consumer checks (8 packages), workspace/package validation, and `git diff --check`.

These figures are historical delivery evidence from `docs/development/phase-08-2-prisma-adapter.md`. They are not coverage thresholds; exact gates remain pending under `TEST-010`.

### Historical Phase 08.1 verification

The Phase 08.1 delivery recorded:

- 236 passing Vitest tests across 19 files (197 legacy + 39 Phase 08.1 database tests);
- overall V8 coverage: 88.71% statements, 77.97% branches, 92.12% functions, and 88.88% lines;
- Database V8 coverage: 96.15% statements, 84.82% branches, 95.31% functions, and 96.10% lines;
- HTTP V8 coverage: 90.90% statements, 86.98% branches, 97.05% functions, and 90.69% lines;
- Core V8 coverage: 90.07% statements, 77.63% branches, 93.57% functions, and 90.38% lines;
- Router V8 coverage: 86.87% statements, 82.53% branches, 88.37% functions, and 86.61% lines;
- Security V8 coverage: 85.98% statements, 73.31% branches, 89.83% functions, and 86.63% lines;
- Validation V8 coverage: 83.63% statements, 72.34% branches, 100% functions, and 83.33% lines;
- Node V8 coverage: 80.40% statements, 63.38% branches, 80.48% functions, and 80.40% lines;
- passing formatting, lint (`max-warnings 0`), strict type checking (`tsc -b`), build, tests, linked/packed consumer checks (7 packages), workspace/package validation, and `git diff --check`.

These figures are historical delivery evidence from `docs/development/phase-08-1-database-core-contracts.md`. They are not coverage thresholds; exact gates remain pending under `TEST-010`.

### Historical Phase 07.1 verification

The Phase 07.1 delivery recorded:

- 197 passing Vitest tests across 17 files (186 legacy + 11 new integration tests);
- overall V8 coverage: 87.68% statements, 77.22% branches, 91.48% functions, and 87.87% lines;
- HTTP V8 coverage: 90.90% statements, 86.98% branches, 97.05% functions, and 90.69% lines;
- Core V8 coverage: 89.92% statements, 77.41% branches, 93.57% functions, and 90.22% lines;
- Router V8 coverage: 86.87% statements, 82.53% branches, 88.37% functions, and 86.61% lines;
- Security V8 coverage: 85.98% statements, 73.31% branches, 89.83% functions, and 86.63% lines;
- Validation V8 coverage: 83.63% statements, 72.34% branches, 100% functions, and 83.33% lines;
- Node V8 coverage: 80.40% statements, 63.38% branches, 80.48% functions, and 80.40% lines;
- passing formatting, lint, strict type checking, build, tests, linked/packed consumer checks (6 packages), workspace/package validation, and `git diff --check`.

These figures are historical delivery evidence from `docs/development/phase-07-1-security-integration-audit.md`. They are not coverage thresholds; exact gates remain pending under `TEST-010`.

### Historical Phase 07 verification

The Phase 07 delivery recorded:

- 186 passing Vitest tests across 17 files (118 legacy + 68 Phase 07);
- overall V8 coverage: 87.47% statements, 76.73% branches, 90.47% functions, and 87.65% lines;
- HTTP V8 coverage: 92.06% statements, 86.66% branches, 96.96% functions, and 91.86% lines;
- Security V8 coverage: 85.35% statements, 72.26% branches, 87.93% functions, and 86.04% lines;
- Validation V8 coverage: 83.63% statements, 70.21% branches, 100% functions, and 83.33% lines;
- passing formatting, lint, strict type checking, build, tests, linked/packed consumer checks (6 packages), workspace/package validation, and `git diff --check`.

These figures are historical delivery evidence from `docs/development/phase-07-security-validation-errors.md`. They are not coverage thresholds; exact gates remain pending under `TEST-010`.

### Historical Phase 06 verification

The Phase 06 delivery recorded:

- 118 passing Vitest tests across 9 files (83 legacy + 35 Phase 06);
- overall V8 coverage: 88.16% statements, 78.49% branches, 88.18% functions, and 88.23% lines;
- Core V8 coverage: 89.92% statements, 77.41% branches, 93.57% functions, and 90.22% lines;
- passing formatting, lint, strict type checking, build, tests, linked/packed consumer checks, workspace/package validation, and `git diff --check`.

### Historical Phase 05 verification

The Phase 05 delivery at commit `43a9deb0c036eb948d55c5bac20d198b93ffebe9` recorded:

- 83 passing Vitest tests across 8 files;
- overall V8 coverage: 87.56% statements, 79.71% branches, 89.02% functions, and 87.46% lines;
- Router V8 coverage: 86.87% statements, 82.53% branches, 88.37% functions, and 86.61% lines;
- passing formatting, lint, strict type checking, build, tests, linked/packed consumer checks, workspace/package validation, and `git diff --check`.

## Deferred functionality and known limitations

- No file-route discovery or production route-manifest compiler.
- No final public manual-routing, file-routing, or manifest schema.
- No automatic filesystem feature discovery or production feature manifests (deferred to later tooling/manifest phases).
- No automatic HEAD/OPTIONS behavior, 405 negotiation, trailing-slash redirects, host/version constraints, or optional/constrained route parameters.
- Testing utilities and HTTP/Database adapter conformance suites are published as `@rovixjs/testing@0.1.0`; `.vsix` Marketplace-packaged VS Code extension artifacts and website release gates remain separate release work.
- No process-signal/automatic-exit integration, default HTTP engine decision, or comparative engine benchmark.
- No approved minimum Node.js version, CommonJS policy, public npm scope/names, license, support matrix, numeric performance budgets, coverage thresholds, or release policy.
- `rovixjs@0.1.1` cannot be published until npm's 24-hour hold following the full unpublish of `rovixjs` clears; `rovixjs@0.1.0` can never be reused.

## Owner approval required

- `ROUTE-010`: final file-based routing and public manual-routing syntax.
- `OPEN-004`: production route-manifest syntax and schema.
  None of these decisions may be implemented, finalized, or inferred without explicit owner approval. Note that `OPEN-005` (concise non-decorator dependency metadata syntax) was resolved and approved via `ADR-029` (hybrid constructor metadata). Other pending decisions are indexed in `docs/architecture/DECISIONS.md`.

## Immediate next steps

1. Publish and verify `rovixjs@0.1.1` after npm's registry hold clears, then deprecate (do not unpublish) `create-rovixjs@0.1.0` with a migration message.
2. Resolve the remaining release-governance owner gates (`OPEN-001`, `OPEN-002`, `OPEN-006`, `OPEN-008`, `OPEN-010`, `REL-005`) and the routing/manifest gates (`ROUTE-010`, `OPEN-004`).
3. Optionally implement remaining Phase 11 website operational gates in `rovixjs-website` and evaluate optional adapters (`cache`, `auth`, `health`) if prioritized.
