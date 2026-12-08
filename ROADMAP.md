# RovixJS Implementation Roadmap

Status: Canonical roadmap through completed Phase 05 delivery

Last verified: 2026-12-07 (Phase 18)
Related requirements: ROADMAP-001 through ROADMAP-013

## Roadmap rules

- All thirteen owner-specified phases remain.
- A phase may begin discovery/prototyping early, but cannot claim its exit outcome until dependencies and gates pass.
- Security, testing, documentation, and benchmarks are continuous workstreams, not tasks postponed entirely to their named hardening phases.
- Public APIs remain experimental until their acceptance gates pass.
- A phase exit reports implemented requirement IDs; CONFIRMED never means already implemented.
- A completed implementation does not silently promote a `PROPOSED`, `PENDING`, or `DEFERRED` requirement; decision status changes require explicit owner approval.

## Phase status summary

| Phase | Status | Depends on / gate |
| --- | --- | --- |
| 01 - Specification and architecture | Completed | Foundation for all later work |
| 02 - Monorepo and toolchain | Completed | Phase 01 direction |
| 03 - Core lifecycle | Completed | Phase 02 validation substrate |
| 04 - HTTP integration | Completed foundation delivery | Phase 03 lifecycle and HTTP contracts; default-engine selection remains separately pending |
| 05 - Routing and middleware | Completed manual-engine delivery | Phase 04 handler contract; file syntax and manifest schema are deferred owner-gated follow-ups |
| 06 - DI and feature system | Completed | Phase 03-05 foundation; delivered hybrid constructor DI, functional context, scopes, feature boundaries, and route compilation (ADR-029) |
| 07 - Security, validation, and error hardening | Completed | Stable request pipeline, schemas, and DI/features (ADR-030) |
| 08 - Database and other integrations | Completed | Lifecycle, configuration, DI/features, security/validation, Prisma/Drizzle/Mongoose adapters (ADR-031), and Observability, Tracing & Metrics Foundation (ADR-035) |
| 09 - CLI and generator | Completed | Two-tier CLI architecture, historical create-rovixjs delivery (renamed `rovixjs` by ADR-039), @rovixjs/cli, generators, doctor, E2E matrix (ADR-032), and starter/route generator modernization (ADR-036) |
| 10 - Testing, benchmarking, and optimization | Completed | 9-category benchmark suite, telemetry, hot-path optimizations, and regression suite |
| 11 - Documentation and official website | Completed (framework docs & automated example/SSR/SEO verification; website deployment gates remain in `rovixjs-website`) | Framework doc example verification (`pnpm verify:docs`), versioning manifest, website contract alignment, and SSR/SEO/deployment test suite completed (`PHASE_11_COMPLETION_AUDIT.md`); external `rovixjs-website` tracks live deployment & client chunk splitting |
| 12 - VS Code extension | Completed (CLI protocol & standalone extension extracted to `RovixJS/rovixjs-vscode`; `.vsix` packaging deferred to Phase 13) | Versioned CLI JSON protocol (`v1.0.0`), static workspace inspector (`rovix inspect`), and standalone extension at https://github.com/RovixJS/rovixjs-vscode (`ADR-037`) |
| 13 - Release preparation and npm publishing | In progress | `@rovixjs/*` (`0.1.2`) and `rovixjs` (`0.1.4`) published; Phase 13 real-world integration fixture, runtime lifecycle/DI/middleware fixes, and integration matrix completed (`tests/phase13-realworld-integration.test.ts`); remaining npm governance gates stay open |
| 14 - Authentication and authorization ecosystem | Completed | Modular `@rovixjs/auth`, `@rovixjs/auth-jwt` (`jose` + atomic refresh-token rotation), `@rovixjs/auth-session`, `@rovixjs/auth-testing`, `@rovixjs/http` secure cookie utilities, Argon2id/scrypt hashing, RBAC/permission guards, 15 developer guides, and Phase 14 integration fixture (`ADR-041`) |
| 15 - Distributed storage, cache, and observability | Completed | Optional `@rovixjs/cache` (LRU + stampede protection + HTTP cache), `@rovixjs/storage-redis` (Lua auth/session/revocation/rate-limit/lock/cache), `@rovixjs/storage-postgres` (`FOR UPDATE` auth stores), `@rovixjs/observability` (OTLP/HTTP, `PeriodicMetricReader`, infra metrics, `HealthCheckRegistry`), `@rovixjs/telemetry-opentelemetry`, 20 developer guides, and multi-instance fixture (`ADR-042`) |
| 16 - Background jobs, queues, scheduler, and SSE | Completed | Optional `@rovixjs/jobs` (functional & class DI jobs, worker runtime, exponential backoff/DLQ, cron/interval scheduler), `@rovixjs/storage-redis` (`RedisQueueStore` & `RedisSchedulerStore` Lua scripts), `@rovixjs/stream` (SSE `EventStream`, backpressure, replay, job progress bridge), streaming `HttpResponse` support, workload metrics, CLI generators (`job`, `worker`, `queue`, `scheduler`), 4 developer guides, and multi-instance fixture (`ADR-043`) |
| 17 - Production infrastructure verification & WebSocket foundation | Completed | `@rovixjs/websocket` (zero-dependency RFC 6455 `NodeWebSocketAdapter`, functional/class DI gateway, origin/auth/authz/validation/rate-limit/backpressure security, rooms, `MemoryWebSocketBroker`, `RedisWebSocketBroker`, `JobWebSocketBridge`), `@rovixjs/storage-redis` Lua payload/result isolation + cleanup + atomic refresh init, `@rovixjs/storage-postgres` pool error handling + rollback hardening, `@rovixjs/http` & `@rovixjs/node` `beforeClose` lifecycle hooks, WebSocket telemetry in `@rovixjs/observability`, `websocket` (`ws`) CLI generator, 7 guides, WebSocket benchmarks, and verification suites (`ADR-044`); live external Redis/Postgres checks gated by env vars |
| 18 - Production readiness, live infra verification & CI/CD | Completed | Isolated `docker-compose.test.yml` (`redis:8.10.1-alpine`, `postgres:18.6-alpine`), strict `ROVIX_REQUIRE_INFRA_TESTS=1` mode and `scripts/verify-infra-results.mjs` eliminating all 5 skipped infra tests, GitHub Actions CI with real Redis/PostgreSQL service containers, keep-alive shutdown drain (`@rovixjs/node`), cooperative shutdown job release (`@rovixjs/jobs`), RFC 6455 minimal-length/room-leak/rate-limit hardening (`@rovixjs/websocket`), SSE redaction & polling fixes (`@rovixjs/stream`), CSRF/CORS/HTTP input hardening, storage timeout & close coalescing, supply-chain audit, and `ADR-045` |

## Dependency view

Phase 01 establishes decisions. Phase 02 supplies the build/quality substrate. Phase 03 supplies lifecycle/config/error/provider primitives. Phase 04 adds the transport port and selected adapter. Phase 05 builds the request routing pipeline. Phase 06 finalizes DI/feature ergonomics against real usage. Phase 07 hardens trust boundaries. Phase 08 proves optional adapter architecture. Phase 09 generates those stable vertical slices. Phase 10 validates scale/performance comprehensively. Phases 11 and 12 deliver education/site/tooling on stable schemas. Phase 13 releases only after all gates.

The specified numbering places final DI/feature work after routing. To avoid implementing HTTP against no provider model, Phase 03 includes a minimal internal provider graph. Phase 06 then finalizes public DI/feature APIs using evidence from Phases 04–05. This preserves every phase while respecting dependencies.

## Phase 01: Master Specification and Architecture

### Scope

- Inspect and document workspace state.
- Establish the master requirement ledger and statuses.
- Define logical monorepo/packages, dependency direction, lifecycle, HTTP port, routing, middleware, errors, config, build, security, performance, CLI, testing, extension, deployment, and ecosystem roadmap.
- Record ADRs and open decisions.

### Exit gate

- All required Phase 01 documents exist and cross-reference the master.
- Every inventory requirement has a unique ID/status.
- Approved constraints and proposals are visibly distinct.
- No HTTP engine, router, framework core, dependency install, or publication has started.
- Owner reviews the proposed ADRs and explicitly authorizes or rejects Phase 02.

### Current state

Completed. The master specification and supporting architecture/decision documents established the requirement and decision baseline. Later implementation does not retroactively change historical Phase 01 statuses.

## Phase 02: Monorepo and Development Toolchain

### Dependencies

Phase 01 approval, plus owner decisions on license, package scope, Node baseline, and module-distribution target sufficient to configure builds.

### Scope

- Initialize version control/workspace only with owner-approved metadata.
- Establish pnpm workspace, package skeletons justified for near-term phases, strict TypeScript configs/project references, ESLint, Prettier, Vitest, Changesets, CI skeleton, package/consumer fixtures, and contribution/security policies.
- Prove ESM and any approved CommonJS output through clean consumers.
- Add no framework runtime behavior.

### Exit gate

- Clean install, format, lint, typecheck, test, build, pack, and consumer smoke commands pass.
- CI runs on approved Node/OS matrix.
- Package contents/exports/source maps/declarations are verified.
- No placeholder claims of 1.0 or publication.

### Current state

Completed. The pinned pnpm workspace, strict TypeScript/ESM packages, linting, formatting, Vitest, Changesets configuration, CI, and linked/packed consumer validation are implemented. Public package identity, release metadata, consumer Node baseline, and CommonJS policy remain pending decisions rather than Phase 02 omissions.

## Phase 03: Core Engine and Application Lifecycle

### Dependencies

Phase 02 toolchain and accepted lifecycle/config/error foundation ADRs.

### Scope

- Implement isolated application instance and lifecycle state machine.
- Configuration source/schema/redaction foundation.
- Base diagnostics/errors.
- Minimal internal provider graph and lifecycle hooks needed by later phases.
- Startup rollback, reverse disposal, signal-neutral shutdown API.

### Exit gate

- Unit/property/integration tests cover state transitions, concurrency, failure rollback, configuration, graph errors, disposal/timeouts, and multi-app isolation.
- No HTTP listener/router.
- Public API remains experimental with examples.

### Current state

Completed. Lifecycle, rollback, resource, configuration, error, logging-boundary, provider-graph, concurrency, isolation, and package-consumer tests are present. This implementation does not approve any `PROPOSED` or `PENDING` public DI/feature decision.

## Phase 04: HTTP Integration and Request Lifecycle

### Original full-phase dependencies

Phase 03; accepted adapter contract; benchmark-based default engine decision.

### Original full-phase scope

- Prototype/benchmark candidate engines.
- Implement HTTP contract and selected official adapter.
- Minimal request context, reply normalization, streams, abort, body limits, centralized transport error boundary, listen/drain/close.
- Adapter conformance suite and raw capability escape hatch.

### Original full-phase exit gate

- Selected engine decision and evidence recorded.
- Adapter contract passes real sockets/injection as applicable.
- Streaming, abort, malformed input, backpressure, errors, and graceful drain work.
- Framework overhead baseline recorded.

### Current state

Completed foundation delivery. Transport-neutral contracts/configuration/errors live in `packages/http`, and a dependency-free `node:http` adapter plus Core lifecycle composition live in `packages/node`. Real-socket tests cover startup, requests, port conflicts, concurrent lifecycle operations, graceful drain, failure propagation, rollback, and cleanup.

The original full-phase exit gate is not silently promoted: default-engine selection and comparative benchmarks remain `PENDING`, and reusable conformance coverage for the deferred response/body/capability surface remains future work. The built-in Node adapter is implementation evidence, not the `HTTP-003` decision.

## Phase 05: Routing and Middleware

### Original full-phase dependencies

Phase 04 request/reply contract; owner approval of route syntax prototype.

### Original full-phase scope

- Implement manual route model first.
- Normalize paths, precedence, conflicts, and matcher.
- Compile middleware with deterministic scope/order.
- Add route metadata/schema/policy extension model.
- Add file discovery in development and deterministic production manifest compiler.

### Original full-phase exit gate

- Static/dynamic/catch-all, nested, file, and manual routes pass contract/property/fuzz tests.
- Discovery order cannot affect manifest/match behavior.
- Production does not scan routes.
- Large-table routing/startup/memory baselines exist.

### Current state

Completed for the assigned manual-engine delivery at commit `43a9deb0c036eb948d55c5bac20d198b93ffebe9`. Static, dynamic, and catch-all routes use deterministic method-specific tries; conflicts fail construction; URL/path/query/parameter handling is explicit; application/group/route middleware compiles with guarded continuation; and the existing Node/Core lifecycle serves real routed requests without a router-specific adapter dependency.

File discovery and deterministic production manifests are deferred owner-gated follow-ups: `ROUTE-010` controls final file-based/public manual routing syntax, and `OPEN-004` controls production route-manifest syntax/schema. Large-table performance baselines remain Phase 10 work because benchmark infrastructure and numeric budgets are pending. These deferrals must not be filled in by an agent without owner approval.

## Phase 06: Dependency Injection and Feature System

### Dependencies

Usage evidence from Phases 03–05 and approved metadata authoring syntax.

### Scope

- Finalize public tokens/provider forms/scopes/visibility/overrides.
- Automatic recursive resolution with compiled graph.
- Feature definitions, discovery, manifest entries, export boundaries, configuration and routes.
- Request scope integration and structured graph diagnostics.

### Exit gate

- Realistic small/enterprise prototypes show low boilerplate.
- Cycle, missing token, duplicate, scope leak, visibility, override, and disposal tests pass.
- JS and TS authoring are documented.
- DI/feature hot-path/startup budgets are measured.

### Current state

Completed. Implemented in `packages/core` under `ADR-029` and verified in `docs/development/phase-06-di-features.md`. The delivery provides branded typed tokens (`createToken`), zero-decorator hybrid constructor DI (`static readonly inject = [...] as const` and `defineProvider({ useClass, inject })`), factory/value/alias providers, singleton/transient/request scopes, type-safe functional feature context (`FeatureHandlerContext`), guaranteed controller instance method binding, declarative `"METHOD /path"` route compilation, feature visibility boundaries (`exports`, `dependencies`, `global`), startup cycle and scope validation, and explicit provider/feature overrides. Automatic filesystem feature discovery and manifests remain deferred to later tooling/manifest phases.

## Phase 07: Security, Validation and Error Handling

### Dependencies

Stable request pipeline, router metadata, feature/DI, and config.

### Scope

- Built-in validation contract/implementation and external adapter proof.
- Secure header, CORS, applicable CSRF, rate limit, cookies/session foundations as prioritized.
- Authn/authz boundaries and at least one reference path if approved.
- Error problem response/exposure, proxy trust, request limits, secret/log redaction.
- Threat model, security guide, fuzz/negative suites.

### Exit gate

- Safe default profile passes security matrix.
- Unsafe combinations require explicit opt-out/diagnostics.
- No stack/secret leakage.
- Independent review findings are triaged.
- Infrastructure DDoS boundary is documented.

### Current state

Completed through Phase 07.1. Implemented under `ADR-030` and verified in `docs/development/phase-07-security-validation-errors.md` and `docs/development/phase-07-1-security-integration-audit.md`. Delivers:
- RFC 7807 Problem Details and typed `HttpError` hierarchy with correlation IDs, safe production redaction, response header attachment (`HttpError.withHeaders`), and centralized HTTP error handler in `packages/http`.
- Input validation contracts and Standard Schema v1 (`~standard`) duck-typing, custom validation functions, and type-safe validation middleware with WeakMap-backed non-destructive storage in `packages/validation`.
- Security foundation in `packages/security`: secure headers (CSP, HSTS, X-Content-Type-Options, etc.), CORS (allowlists, regex, function, preflight 204 caching, credentials invariant), CSRF (Double Submit Cookie with constant-time verification and multi-byte safety), proxy trust resolution (CIDR subnet matching, IPv4-mapped IPv6 normalization, hop counting, loopback), streaming body limit enforcement (413 Payload Too Large) with prototype pollution defense (`Object.create(null)` sanitization), request timeouts (408), sliding-window rate limiting with distributed store contracts and standard rate-limit headers (lower-bounded `Retry-After`), and `securityPreset` one-line composition.
- Threat model, DDoS boundary, and security integration audit documented in `docs/architecture/phase-07-security-validation-errors.md` and `docs/architecture/phase-07-1-security-integration-audit.md`.
- End-to-end integration verified across 12 socket scenarios covering functional and class-based programming styles.

## Phase 08: Database and Other Integrations

### Dependencies

Lifecycle, config, DI/features, validation/security, and adapter test framework.

### Scope

- Database contract plus complete Prisma and Drizzle integrations.
- Prioritized cache/session/upload/WebSocket/jobs/queue/scheduler/mail/OpenAPI/health/observability/i18n/workers packages and adapters.
- Implement vertical slices rather than empty package shells.

### Exit gate

- Prisma/Drizzle connect, migrate, health-check, transact where supported, test, and shut down against real supported databases.
- Every shipped optional integration has docs, typed config, lifecycle behavior, conformance/integration tests, and no accidental core dependency.
- Unimplemented inventory stays documented, not scaffolded as fake.

### Current state

Phase 08.0 architecture design completed under `ADR-031` and recorded in `docs/architecture/phase-08-database-integration-design.md`.

Phase 08.1 database core contracts and infrastructure implemented in `packages/database` (`@rovixjs-internal/database`) and documented in `docs/development/phase-08-1-database-core-contracts.md`. Delivers:
- Strongly typed, generic adapter contracts (`DatabaseAdapter`, `DatabaseConnection`, `DatabaseConnectionOptions`, `DatabaseHealthStatus`, `DatabaseHealthCheck`, `DatabaseTransactionContext`, `DatabaseTransactional`) preserving native ORM/ODM client types without universal query facades.
- Branded typed tokens (`getDatabaseToken`, `getDatabaseConnectionToken`) with collision-free multi-instance registration.
- Core six-state lifecycle integration with reverse topological resource disposal under deadline, startup failure rollback, and resilient optional connection support (`optional: true`).
- Multi-connection registration via `createDatabaseFeature` (and `defineDatabaseFeature`) and isolated `DatabaseRegistry` preventing duplicate connection names.
- Explicit health-check diagnostics with millisecond latency measurement and credential secret redaction (`redactDatabaseSecrets`, `redactDatabaseUrl`, `redactDatabaseError`).
- Full DX parity across functional features (`ctx.context.db`) and class controllers/services (`static readonly inject = [getDatabaseToken()]`).

Phase 08.2 Prisma database adapter implemented in `packages/db-prisma` (`@rovixjs-internal/db-prisma`) and documented in `docs/development/phase-08-2-prisma-adapter.md`. Delivers:
- Strongly typed Prisma adapter (`createPrismaAdapter`) exposing native `PrismaClient` directly without universal query facades or type stripping.
- Support for pre-instantiated clients, class constructors, and factory functions with full TypeScript autocomplete.
- Branded tokens via `getPrismaToken<TClient>(name)` and `getPrismaConnectionToken<TClient>(name)` interoperable with core database tokens.
- Automatic `$connect()` and reverse-order `$disconnect()` tied to RovixJS Core lifecycle and `ResourceManager`.
- Resilient optional failures: `optional: true` permits startup to succeed; property access throws actionable `DatabaseConnectionError`; thenable proxy traps prevent premature unhandled rejections.
- Interactive and sequential transaction execution support via native `$transaction`.
- Diagnostic health check ping (`$queryRawUnsafe("SELECT 1")` or MongoDB `$runCommandRaw({ ping: 1 })`) and automated credential secret redaction.
- Functional (`getPrismaClient(container)`) and class (`static readonly inject = [getPrismaToken()]`) DX parity.

Phase 08.3 Drizzle ORM adapter implemented in `packages/db-drizzle` (`@rovixjs-internal/db-drizzle`) and documented in `docs/development/phase-08-3-drizzle-adapter.md`. Delivers:
- Strongly typed, driver-agnostic Drizzle adapter (`createDrizzleAdapter`) accommodating PostgreSQL (`pg`, `postgres-js`, Neon), MySQL (`mysql2`), and SQLite (`better-sqlite3`).
- Exposes native Drizzle database instance and schema query builders directly without universal query facades or type stripping (reaffirming ADR-017).
- Support for pre-instantiated database instances, descriptors (`{ db, client, close }`), and synchronous/asynchronous factory functions.
- Automated driver pool cleanup detection (`end`, `close`, `destroy`, or explicit `close` callback) with `raceWithSignal` timeout/cancellation handling.
- Branded tokens via `getDrizzleToken<TDatabase>(name)` and `getDrizzleConnectionToken<TDatabase>(name)` interoperable with core database tokens.
- Automatic initialization and reverse-order pool teardown tied to RovixJS Core lifecycle and `ResourceManager`.
- Resilient optional failures: `optional: true` permits startup to succeed; property and query access throw actionable `DatabaseConnectionError`; thenable proxy traps prevent premature unhandled rejections.
- Interactive transaction support via native `db.transaction`.
- Diagnostic health check ping (`db.execute("SELECT 1")` or raw driver query fallback) with millisecond latency measurement and automated credential secret redaction.
- Functional (`getDrizzleClient(container)`) and class (`static readonly inject = [getDrizzleToken()]`) DX parity.

Phase 08.4 Mongoose adapter (MongoDB) implemented in `packages/db-mongoose` (`@rovixjs-internal/db-mongoose`) and documented in `docs/development/phase-08-4-mongoose-adapter.md`. Delivers:
- Strongly typed Mongoose adapter (`createMongooseAdapter`) exposing native Mongoose `Connection`, `Model`, schemas, and `ClientSession` directly into the DI container and route contexts without universal query facades or relational/SQL abstractions (reaffirming ADR-017).
- Application isolation: strictly uses `mongoose.createConnection()` instead of the global default connection singleton, preventing cross-tenant and cross-test state pollution.
- Support for MongoDB connection URI strings, pre-instantiated `Connection` instances, descriptors (`{ connection, close, manageConnection }`), and synchronous/asynchronous factory functions.
- Respects external connection ownership via `manageConnection: false`; external connections are not closed on application shutdown unless explicitly requested.
- Model registration & overwrite prevention: compiles models per-connection and safely reuses existing models in `connection.models[name]` to prevent `OverwriteModelError`.
- Branded tokens via `getMongooseToken(name)`, `getMongooseConnectionToken(name)`, and connection-scoped model tokens `getMongooseModelToken(model, conn)`.
- Automatic initialization and reverse-order teardown tied to RovixJS Core lifecycle and `ResourceManager`, with emergency `destroy()` fallback.
- Resilient optional failures: `optional: true` permits startup to succeed; property and method access throw actionable `DatabaseConnectionError`; thenable proxy traps prevent premature unhandled rejections during promise resolution.
- Native multi-document transaction support via `connection.startSession()` and `session.withTransaction()`, with documented replica set requirement.
- Diagnostic health check ping (`connection.db.command({ ping: 1 })` or `admin().ping()`) with millisecond latency measurement and automated credential secret redaction.
- Functional (`getMongooseClient(container)`, `getMongooseModel(container, "User")`) and class (`static readonly inject = [getMongooseToken(), getMongooseModelToken("User")]`) DX parity.

Phase 08 Observability, Distributed Tracing & Metrics Foundation implemented in `packages/observability` (`@rovixjs-internal/observability`) under `ADR-035` and documented in `docs/development/phase-08-observability.md` and `docs/architecture/observability.md`. Delivers:
- Zero runtime third-party dependency observability foundation honoring RovixJS core invariants.
- W3C Trace Context recommendation (`traceparent`, `tracestate`) parser, validator, and serializer (`parseTraceParent`, `parseTraceState`, `serializeTraceParent`).
- OpenTelemetry-compatible tracing model: `Tracer`, `Span`, span hierarchy with parent-child relationships, sampling (`AlwaysOn`, `AlwaysOff`, `ParentBased`, `TraceIdRatioBased`), span processors (`SimpleSpanProcessor`, `BatchSpanProcessor`), and span exporters (`InMemorySpanExporter`, `ConsoleSpanExporter`).
- Metrics foundation with `Counter`, `UpDownCounter` (Gauge), and `Histogram` (with default latency buckets: 5ms, 10ms, 25ms, 50ms, 100ms, 250ms, 500ms, 1s, 2.5s, 5s, 10s).
- High-cardinality protection: route pattern normalization (e.g. `/users/:id`), bounded label values, and bounded unique series per metric.
- Built-in Prometheus exposition text formatter (`formatPrometheus`) and standard `/metrics` endpoint handler (`createPrometheusMetricsHandler`).
- Deep Pino structured logger correlation: automatically attaches `traceId` and `spanId` to request-scoped child loggers and log serializers without logger coupling.
- HTTP lifecycle integration via `observability()` middleware and `attachObservability`, guaranteeing span and metric completion on errors, 404s, 500s, and request cancellation.
- Strict security and privacy boundaries: stripping query parameter values on known sensitive keys, masking credentials, sanitizing URLs and headers, and redacting database secrets in error causes.
- Functional and class controller DX parity: access via `ctx.trace`, `ctx.span`, `ctx.metrics`, or dependency injection via `OBSERVABILITY_TOKEN`, `TRACER_TOKEN`, `METRICS_TOKEN`.

Next phase: Phase 09 (CLI and Project Generator Modernization with full Observability, Body Parsing, and Route Generators).

## Phase 09: CLI and Project Generator

### Dependencies

Stable package APIs and at least one complete minimal/database/security vertical slice.

### Scope

- Implement validated project plan, interactive/non-interactive creation, transactional staging, package install, environment files, feature selection, full Prisma/Drizzle/Mongoose generation, and verification.
- Provide versioned JSON protocol for future extension.
- Add developer CLI commands (`rovix generate feature|route|service|middleware`, `rovix doctor`) adhering to RovixJS feature architecture.

### Subphase Sequencing

- **Phase 09.1 (Architecture & Design)**: Complete CLI architecture, two-tier package design (`create-rovixjs` + `@rovixjs/cli`), prompt flow, parent-filesystem transactional staging, deterministic existing-directory policy, differentiated database template architecture, standardized package-manager invocation, and ADR-032. (Completed)
- **Phase 09.2 (`create-rovixjs` Scaffolder)**: Implement dependency-light `create-rovixjs` initializer, parent-filesystem transactional staging with atomic directory rename, deterministic directory policy, composable templates (Minimal Starter + Database Starters for Prisma, Drizzle, Mongoose), package-manager detection and execution (npm, pnpm, yarn), and Git initialization. (Completed)
- **Phase 09.3 (Developer CLI & Generator)**: Implement `@rovixjs/cli` (`rovix`), structured feature and code generators (controller, service, repository, middleware, guard, validator, feature) in both functional and class styles with live `tsc` verification, and `doctor` diagnostic tool with credential secret redaction. (Completed)
- **Phase 09.4 (E2E Matrix Verification & Audit)**: Matrix testing across package managers, databases, operating systems, full audit remediation, live HTTP socket validation, and production readiness audit. (Completed)
- **Phase 09.5 (Starter & Generator Modernization)**: Modernize starter templates (Minimal, Prisma, Drizzle, Mongoose) with Phase 06/07/08 capabilities (`bodyParser: true`, `observability: observability()`, `POST /api/greeting`, `POST /api/users`), implement `rovix generate route` (`rt`) command with dual-style (functional and class-based) scaffolding and live `tsc --noEmit` verification, expand `rovix doctor` diagnostic engine with observability and logging checks, and verify full 560-test suite across 39 files under ADR-036. (Completed)

### Exit gate

- Supported TypeScript and database/feature/package-manager matrices generate, install, build, test, start, migrate, request, and stop.
- Failures are recoverable and no user file is silently overwritten.
- Templates contain no fake implementation or secrets.

### Current state

Phase 09 is fully completed, stabilized, and verified across all subphases (09.1 through 09.5):
- Phase 09.1 architecture design completed under `ADR-032` (`docs/architecture/phase-09-cli-project-generator-design.md`, `docs/architecture/adr/adr-032-phase-09-cli-architecture.md`).
- Phase 09.2 (`create-rovixjs` standalone project initializer) implemented and verified with transactional staging, existing-directory safety, Minimal and Database starters (Prisma, Drizzle, Mongoose), and multi-package manager support.
- Phase 09.3 (`@rovixjs/cli` developer tooling package with executable `rovix`) implemented and verified with dual-style code generators (8 primitives: controller, route, service, repository, middleware, guard, validator, feature in functional and class styles), live `tsc --noEmit` verification, and doctor diagnostics with credential secret redaction.
- Phase 09.4 (Final Stabilization, E2E Matrix Verification & Release Readiness) completed with E2E matrix testing across package managers and database templates.
- Phase 09.5 (CLI & Starter Template Modernization) completed under `ADR-036` (`docs/development/phase-09-cli-project-generator.md`, `docs/architecture/adr/adr-036-phase-09-cli-starter-generator-modernization.md`): all 4 starters updated with observability (`@rovixjs/observability`) and logging (`@rovixjs/logger-pino`), request body parsing (`bodyParser: true`), working `POST` endpoints, new `route` generator (`rovix generate route <name>`, alias `rt`), expanded doctor diagnostics, and verified 560 passing tests across 39 test suites. Next step is Phase 10 (Testing, Benchmarking and Optimization).

## Phase 10: Testing, Benchmarking and Optimization

### Dependencies

Representative core, adapters, and generated applications.

### Scope

- Complete support/peer/OS/module matrices and contract coverage.
- Establish stable benchmark host/protocol, realistic load/soak/overload/memory profiles, numeric budgets, and regression policy.
- Profile and optimize proven bottlenecks.
- Fault injection and leak/open-handle hardening.

### Exit gate

- Published reproducible baselines and budgets.
- No unexplained material regressions or leaks.
- Release-critical contracts/security paths have appropriate coverage.
- Optimizations retain correctness and debugging quality.

### Current state

Completed. Delivered a dedicated, low-overhead 9-category benchmark infrastructure in `benchmarks/` with microsecond latency percentiles, memory sampling (RSS/heap), CPU utilization tracking, and machine-readable JSON exports. Profiled hot paths across `packages/node`, `packages/router`, `packages/core`, and `packages/validation`, identifying and eliminating short-lived tuple allocations, redundant regex evaluation, and unneeded intermediate context wrappers.

Benchmark verification against native Node.js (`http.createServer`) records RovixJS achieving 4,141.24 RPS (4.81 ms latency) on static routes and 3,935.93 RPS (5.06 ms latency) on dynamic routes. Post-optimization profiling verifies router static matching throughput increased by +181.8% to 457,966 ops/s (2.0 µs); single-parameter matching increased by +135.7% to 222,266 ops/s; multi-parameter matching increased by +393.8% to 309,178 ops/s; and 50-route compilation increased by +407% to 2,323 ops/s. Complete architectural parity is verified between functional controllers (1.44M ops/s) and class-based controllers with DI resolution (1.46M ops/s).

An automated performance regression suite is established in `tests/performance-regression.test.ts` (396 passing tests across 35 test files). Full benchmark analysis and optimization details are documented in `docs/development/phase-10-benchmarking.md` and `docs/development/phase-10-optimization-report.md`.

The official testing package `packages/testing` (`@rovixjs-internal/testing`) is also implemented and verified for `PKG-027` and `TEST-001` (with implementation evidence recorded for `TEST-003` and `TEST-006`), providing `createTestApplication`, `withTestApplication`, `withTestServer`, socket-free `injectRequest`, dual-mode `createTestClient`, `createFakeClock`, `createTestLogger`, typed DI overrides, `createResourceTracker`, `createLeakDetector`, assertion helpers, and runner-agnostic HTTP/Database adapter conformance suites (`docs/development/phase-10-testing-package.md`). Existing `PROPOSED`/`PENDING` specification statuses (`TEST-003`, `TEST-006`, `TEST-010`) retain their approval status pending owner review.

Next phase: Phase 11 (Documentation and Official Website).

## Phase 11: Documentation and Official Website

### Dependencies

Stable APIs, CLI outputs, examples, and release/versioning model.

### Scope

- Beginner quick start, concepts, guides, API reference, recipes, security, performance, testing, deployment, migration, troubleshooting.
- Premium accessible docs/site experience with clear navigation, search, versions, examples/tutorials.
- Use RovixJS for the website backend once it can meet requirements.

### Exit gate

- Examples compile/run in CI.
- New-user usability review completed.
- Accessibility and site performance budgets pass.
- Versioned docs align with packages; website backend is operated/documented if delivered.

### Current state

Phase 11 (Documentation and Official Website) progress is documented in `docs/development/phase-11-website-progress.md` and the Phase 12 Documentation Content & Developer Experience Audit (`docs/development/phase-12-content-dx-audit.md`). The Website Compatibility Audit has been completed and verified in `docs/audits/WEBSITE_COMPATIBILITY_AUDIT.md`. It confirms that the existing RovixJS architecture (`@rovixjs-internal/node`, `@rovixjs-internal/router`, `@rovixjs-internal/security`) supports the official website using synchronous SSR (`renderToString`) and clean API routing without requiring architectural refactoring.

The independent `rovixjs-website` repository now records a validated SSR documentation and brand experience with an expanded automated documentation code example verification harness:
- 71 audited documentation code blocks across 14 server-rendered routes (including `/docs/crud-tutorial`);
- 7 virtual TypeScript multi-file projects compiled with zero errors;
- 9 isolated runtime execution fixtures verifying 87 deterministic assertions;
- Complete Users CRUD tutorial with Drizzle ORM, Zod validation, constructor DI, and Vitest endpoint tests;
- Real-world guides for auth/role guards, query pagination/filtering, and domain error translation;
- 7/7 website test suites passing (100%) across unit security, fetch bridge, React hydration, live integration, real Chromium browser, theme switching, and documentation verification.

In the framework monorepo (`rovixjs`), Phase 11 continuation (`PHASE_11_COMPLETION_AUDIT.md`) delivers an automated documentation-example compilation/execution/CLI-parity verification suite (`pnpm verify:docs`, `tests/docs-examples.test.ts`, `.github/workflows/ci.yml`), documentation versioning metadata (`docs/VERSIONING.md`, `docs/versions.json`), synchronized website contracts (`docs/website/`), a 15-package website tarball packer (`scripts/pack-for-website.mjs`), and an automated synchronous SSR, CSP nonce, SEO/AI-search (`/sitemap.xml`, `/robots.txt`, `/llms.txt`, `/llms-full.txt`), graceful deployment, and bundle-size verification suite (`tests/phase11-ssr-seo-deployment.test.ts`).

Remaining external `rovixjs-website` gates: the companion `rovixjs-website` repository separately tracks its own client bundle splitting, remote configuration/deployment, and updating its `.packages/` directory to consume `@rovixjs-internal/testing` (`packages/testing`). See `docs/development/phase-11-website-progress.md`, `docs/development/phase-12-content-dx-audit.md`, and `PHASE_11_COMPLETION_AUDIT.md`.

## Phase 12: VS Code Extension

### Dependencies

Stable CLI JSON protocol, manifest schemas, diagnostics, docs metadata, and route/feature conventions.

### Scope

- Safe generation through CLI, snippets, route tree/navigation, related-file navigation, autocomplete, diagnostics, and commands.
- Language server only if static analysis value justifies maintenance.

### Exit gate

- Supported VS Code versions and workspace trust model documented.
- Extension never executes project code silently.
- CLI/version incompatibility is diagnosed.
- Performance remains acceptable in large workspaces.

### Current state

Completed for the versioned CLI JSON protocol and VS Code extension foundation (`ADR-037`, `docs/development/phase-12-vscode-extension.md`, `PHASE_12_COMPLETION_AUDIT.md`):
- `@rovixjs-internal/cli` exposes versioned JSON protocol `v1.0.0` (`rovix protocol --json`, `rovix generate --json`, `rovix doctor --json`, and static non-executing `rovix inspect --json` supporting `routes.group`, `defineController`, `defineFeature`, class routes, `.ts`/`.mts`/`.js`/`.mjs` components, bounded file limits, secret redaction, and JSON argument errors), verified in `tests/cli-protocol-inspect.test.ts`.
- The standalone VS Code extension was extracted from `apps/vscode-extension` into https://github.com/RovixJS/rovixjs-vscode (`main`), delivering the extension manifest (`engines.vscode: ^1.90.0`, `untrustedWorkspaces.supported: "limited"`), strict-JSON TypeScript-verified snippets, Routes and Features/DI tree views, Project Health diagnostics view, Workspace Trust and RovixJS workspace detection, cross-platform ancestor CLI resolution and protocol compatibility diagnosis, safe CLI code generation (`rovix.generate`), `.ts`/`.mts`/`.js`/`.mjs` related-file and DI token navigation, framework-aware mid-identifier completions, and debounced large-workspace file watching.
- Packaging into `.vsix` and real VS Code Extension Host marketplace release checks remain deferred to Phase 13 alongside public npm scope/release decisions (`OPEN-006`). Dedicated Language Server work (`EXT-004`) remains deferred until `ROUTE-010` and `OPEN-004` stabilize.

## Phase 13: Release Preparation and npm Publishing

### Dependencies

All release-target requirements implemented and verified; owner approval; npm scope/license/security/governance decisions.

### Scope

- Freeze public exports and compatibility matrix.
- Complete security/performance/package/docs audits.
- Exercise Changesets prerelease/release, provenance/trusted publishing, rollback, deprecation, vulnerability response, and support channels.
- Publish release candidate before stable.
- Complete the ADR-039 initializer identity migration: publish and verify `rovixjs@0.1.1`, then deprecate `create-rovixjs@0.1.0` with a migration message.

### Exit gate

- Packed artifacts pass clean consumer/generated-app matrices.
- Security review and performance budgets pass.
- Documentation/version/changelogs/migrations are complete.
- Release credentials/provenance/ownership are verified.
- Project owner explicitly authorizes npm publication.

## Cross-phase workstreams

### Security

Threat-model each new boundary, add negative tests with features, review dependencies continuously, and never defer all security to Phase 07.

### Testing

Tests ship with every behavior. Phase 10 expands/hardens the system; it does not begin testing.

### Documentation

ADRs and developer docs evolve with every phase. Phase 11 builds the complete public experience.

### Performance

Create baselines as soon as a hot path exists. Optimize comprehensively in Phase 10 using accumulated profiles.

### Compatibility and release

Package consumers, support matrix, and changesets begin in Phase 02. Publication remains Phase 13 only.

## Immediate next decisions

Before implementing the deferred file-route/manifest work:

1. Approve or revise `ROUTE-010`, the final file-based and public manual-routing syntax.
2. Approve or revise `OPEN-004`, the production route-manifest syntax and schema.

Before starting Phase 06, explicitly assign its scope and resolve or authorize prototypes for the public DI metadata and feature API decisions. License, repository governance, npm identity, Node support, ESM/CommonJS compatibility, default HTTP engine, numeric performance budgets, and release policy remain required before the later phases that depend on them.
