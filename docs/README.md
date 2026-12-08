# RovixJS Documentation Hub

Welcome to the official framework documentation and structured developer learning system for **RovixJS** — an independent, strict TypeScript backend framework engineered directly for Node.js.

Every guide here follows the [RovixJS Documentation Learning Standard](./development/documentation-standards.md): **Learn → Understand → Explore API → Practice → Build → Verify**. Rather than merely summarizing signatures, each topic pairs accurate TypeScript contracts with independent function/class examples, progressive exercises, and a cohesive mini-project.

> [!NOTE]
> **Public Package Naming & Version**: Framework packages are published under `@rovixjs/*` at `0.1.0`; the unscoped `rovixjs` initializer is `0.1.1`. All documentation examples use those exact public npm imports. See [Documentation Versioning & Compatibility](./VERSIONING.md) and [Project Status](../PROJECT_STATUS.md).

---

## Where Should I Start?

| If you want to...                                  | Start here                                                                                                                        |
| :------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------- |
| Run your first RovixJS HTTP server in 5 minutes    | [Getting Started](./guides/getting-started.md)                                                                                    |
| Build a complete PostgreSQL Todo REST API          | [Real-World Todo API Tutorial](./guides/real-world-todo-tutorial.md)                                                              |
| Compare Functional and Class-Based App Styles      | [Functional Applications](./guides/functional-applications.md) & [Class-Based Applications](./guides/class-based-applications.md) |
| Scaffold a new project with the interactive wizard | [CLI & Project Generator Guide](./architecture/cli.md)                                                                            |
| Understand routes, params, controllers, middleware | [Routing and Middleware](./guides/routing-and-middleware.md)                                                                      |
| Organize modules with Dependency Injection         | [Dependency Injection and Features](./guides/dependency-injection-and-features.md)                                                |
| Build validated, secure JSON APIs                  | [Validation](./guides/validation.md) and [Security](./guides/security.md)                                                         |
| Implement JWT, refresh rotation, sessions & RBAC   | [Authentication Overview](./guides/authentication-overview.md)                                                                    |
| Connect Prisma, Drizzle, or Mongoose cleanly       | [Database Integration](./guides/database.md)                                                                                      |
| Look up a specific package's exported symbols      | [API Reference by Package](#3-api-reference-by-package)                                                                           |

---

## Learning Paths

### 1. Getting Started Path

Build mental models first, run a real HTTP endpoint, and practice generating clean project scaffolding.

1. [Getting Started with RovixJS](./guides/getting-started.md) — Architecture fit, first HTTP application, and **Greeting API** mini-project.
2. [CLI & Project Generator Reference](./architecture/cli.md) — Scaffolding Minimal, Drizzle, Prisma, and Mongoose apps with `rovixjs` and `rovix generate`.
3. [Routing and Middleware](./guides/routing-and-middleware.md) — Radix tries, params, query parsing, middleware composition, and **Product Catalog API**.

### 2. Core Concepts Path

Understand the runtime foundations before wiring complex features.

1. [Application and Lifecycle](./guides/application-and-lifecycle.md) — `created -> initializing -> ready -> shuttingDown -> stopped | failed`, reverse resource disposal, transactional rollback, and Core vs Node applications.
2. [Configuration and Secrets](./guides/configuration.md) — `ConfigurationDefinition`, frozen `ConfigurationSnapshot`, prototype safety, and `secretPaths` redaction.
3. [HTTP and Error Handling](./guides/http-and-error-handling.md) — Transport-neutral `HttpRequest` / `HttpResponse`, `HttpError` hierarchy, and RFC 7807 `application/problem+json`.
4. [Routing and Middleware](./guides/routing-and-middleware.md) — Static/param/catch-all precedence, `RouteContext`, `defineController`, and `composeMiddleware`.
5. [Dependency Injection and Features](./guides/dependency-injection-and-features.md) — Branded tokens, `defineProvider`, scopes (`singleton`, `transient`, `request`), `static readonly inject`, feature boundaries, and test overrides.

### 3. API Reference by Package

Every package maintains its own standalone README with Quick Start, exported API overview, independent examples, exercises, and troubleshooting:

| Package                            | Purpose                                                                     | Reference                                                           |
| :--------------------------------- | :-------------------------------------------------------------------------- | :------------------------------------------------------------------ |
| `@rovixjs/core`                    | Lifecycle, DI containers, providers, features, config, errors               | [Core README](../packages/core/README.md)                           |
| `@rovixjs/http`                    | Transport-neutral HTTP contracts, response helpers, errors, body            | [HTTP README](../packages/http/README.md)                           |
| `@rovixjs/router`                  | Precompiled radix-trie router, `RouteContext`, controllers                  | [Router README](../packages/router/README.md)                       |
| `@rovixjs/node`                    | `node:http` server adapter, socket drain, `createApplication`               | [Node README](../packages/node/README.md)                           |
| `@rovixjs/validation`              | Standard Schema v1 & custom validation middleware, `ValidationError`        | [Validation README](../packages/validation/README.md)               |
| `@rovixjs/security`                | Security headers, CORS, CSRF, CIDR proxy trust, rate limit                  | [Security README](../packages/security/README.md)                   |
| `@rovixjs/auth`                    | Auth contracts, Argon2id/scrypt hashing, guards, RBAC, permissions          | [Auth README](../packages/auth/README.md)                           |
| `@rovixjs/auth-jwt`                | JWT signing/verification, key rotation, refresh-token rotation              | [Auth JWT README](../packages/auth-jwt/README.md)                   |
| `@rovixjs/auth-session`            | Server-side sessions, fixation-safe rotation, cookie auth                   | [Auth Session README](../packages/auth-session/README.md)           |
| `@rovixjs/auth-testing`            | Deterministic JWT/session/principal test harnesses and helpers              | [Auth Testing README](../packages/auth-testing/README.md)           |
| `@rovixjs/database`                | ORM-agnostic contracts, registry, health checks, mock adapter               | [Database README](../packages/database/README.md)                   |
| `@rovixjs/db-prisma`               | Native `PrismaClient` lifecycle & health adapter (`ADR-017`)                | [Prisma Adapter README](../packages/db-prisma/README.md)            |
| `@rovixjs/db-drizzle`              | Native Drizzle client lifecycle & pool teardown (`ADR-017`)                 | [Drizzle Adapter README](../packages/db-drizzle/README.md)          |
| `@rovixjs/db-mongoose`             | Isolated `createConnection()` & model registration (`ADR-017`)              | [Mongoose Adapter README](../packages/db-mongoose/README.md)        |
| `@rovixjs/logger-pino`             | Pino child loggers, request IDs, error serialization, redaction             | [Logger Pino README](../packages/logger-pino/README.md)             |
| `@rovixjs/observability`           | W3C trace context, spans, OTLP/HTTP, metrics, health checks                 | [Observability README](../packages/observability/README.md)         |
| `@rovixjs/telemetry-opentelemetry` | Optional `@opentelemetry/api` bridge and duplicate-span guard               | [OTel Bridge README](../packages/telemetry-opentelemetry/README.md) |
| `@rovixjs/cache`                   | Typed cache manager, LRU memory store, stampede protection, HTTP cache      | [Cache README](../packages/cache/README.md)                         |
| `@rovixjs/storage-redis`           | Redis manager, locks, cache, rate limiting, auth & queue/scheduler stores   | [Redis Storage README](../packages/storage-redis/README.md)         |
| `@rovixjs/storage-postgres`        | ORM-free PostgreSQL auth stores (`pg`) with `FOR UPDATE` rotation           | [Postgres Storage README](../packages/storage-postgres/README.md)   |
| `@rovixjs/jobs`                    | Background jobs, queue contracts, worker runtime, retry/DLQ & cron          | [Jobs README](../packages/jobs/README.md)                           |
| `@rovixjs/stream`                  | Real-time Server-Sent Events (SSE), backpressure, replay & job bridge       | [Stream README](../packages/stream/README.md)                       |
| `@rovixjs/websocket`               | Adapter-isolated RFC 6455 WebSocket gateway, security, rooms & Redis broker | [WebSocket README](../packages/websocket/README.md)                 |
| `@rovixjs/testing`                 | Test app harness, request injection, fakes, conformance suites              | [Testing README](../packages/testing/README.md)                     |
| `rovixjs`                          | Zero-dependency interactive & CI project starter generator                  | [Starter CLI README](../packages/rovixjs/README.md)                 |
| `@rovixjs/cli`                     | Application runner (`rovix start`), build, generators & doctor              | [CLI README](../packages/cli/README.md)                             |

### 4. Practical Tutorials and Mini-Projects

Every guide ends with a cohesive, self-contained mini-project that builds on real framework primitives:

| Topic                        | Mini-Project Included                                                     | Location                                                                                                                                          |
| :--------------------------- | :------------------------------------------------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------ |
| First App                    | **Greeting and Health API** (routes, params, JSON helpers)                | [Getting Started](./guides/getting-started.md#7-mini-project-tutorial-greeting-and-health-api)                                                    |
| Real-World Todo REST API     | **PostgreSQL Todo API** (Auth, Drizzle/Prisma, Pagination, Mixed Styles)  | [Real-World Todo API Tutorial](./guides/real-world-todo-tutorial.md)                                                                              |
| Functional Applications      | **Notes API (`createApp` + `defineFeature`)**                             | [Functional Applications](./guides/functional-applications.md)                                                                                    |
| Class-Based Applications     | **Inventory API (`static readonly inject` + Controller Classes)**         | [Class-Based Applications](./guides/class-based-applications.md)                                                                                  |
| Lifecycle                    | **Worker and Graceful Drain Service**                                     | [Application and Lifecycle](./guides/application-and-lifecycle.md#8-mini-project-tutorial-worker-and-graceful-http-drain-service)                 |
| Dependency Injection         | **Notification and Billing Feature Suite** (functional + class providers) | [Dependency Injection and Features](./guides/dependency-injection-and-features.md#8-mini-project-tutorial-notification-and-billing-feature-suite) |
| HTTP and Errors              | **Centralized Problem-Details Account API**                               | [HTTP and Error Handling](./guides/http-and-error-handling.md#7-mini-project-tutorial-centralized-account-problem-details-api)                    |
| Routing and Middleware       | **Product Catalog REST API** (groups, timing middleware, controller)      | [Routing and Middleware](./guides/routing-and-middleware.md#8-mini-project-tutorial-product-catalog-rest-api)                                     |
| Validation                   | **Validated User Registration API**                                       | [Validation](./guides/validation.md#7-mini-project-tutorial-validated-user-registration-api)                                                      |
| Configuration                | **Secret-Safe Service Configuration Pipeline**                            | [Configuration](./guides/configuration.md#7-mini-project-tutorial-secret-safe-service-configuration-pipeline)                                     |
| Request Bodies and Multipart | **Streaming Upload and Webhook Intake Endpoint**                          | [Request Body Parsing](./architecture/body-parsing.md#10-mini-project-tutorial-streaming-upload-and-webhook-intake-endpoint)                      |
| Security                     | **Hardened Public Gateway API** (CORS, headers, CSRF, proxy IP, limit)    | [Security](./guides/security.md#6-mini-project-tutorial-hardened-public-gateway-api)                                                              |
| Database Integration         | **Persistent Notes Feature** (mock runnable + Drizzle/Prisma/Mongoose)    | [Database Integration](./guides/database.md#7-mini-project-tutorial-persistent-notes-api)                                                         |
| Logging and Observability    | **Monitored Order Checkout API** (Pino + spans + Prometheus metrics)      | [Logging and Observability](./guides/logging-and-observability.md#7-mini-project-tutorial-monitored-order-checkout-api)                           |
| Testing                      | **Tested Task Management API** (`overrides`, `app.handle`, live server)   | [Testing](./guides/testing.md#6-mini-project-tutorial-tested-task-api-suite)                                                                      |
| Production Deployment        | **Readiness-Probed Node Service Deployment**                              | [Deployment](./guides/deployment.md#5-hands-on-practice-and-mini-project-verification)                                                            |
| CLI Workflows (5 tutorials)  | Minimal API, Auth/Health Generator, Drizzle CRUD, Class App, Doctor CI    | [CLI Guide](./architecture/cli.md)                                                                                                                |

### 5. Database Path

RovixJS enforces `ADR-017`: no artificial repository facade or proprietary query builder. You work directly with Prisma, Drizzle, or Mongoose native clients while `@rovixjs/database` manages startup initialization, health checks, rollback, redaction, and reverse shutdown.

1. [Database Integration Guide](./guides/database.md) — Architecture, tokens, `DatabaseRegistry`, health checks, and runnable mock workflows.
2. ORM-Specific Package References:
   - [Drizzle Adapter (`@rovixjs/db-drizzle`)](../packages/db-drizzle/README.md)
   - [Prisma Adapter (`@rovixjs/db-prisma`)](../packages/db-prisma/README.md)
   - [Mongoose Adapter (`@rovixjs/db-mongoose`)](../packages/db-mongoose/README.md)
   - [Core Database Contracts (`@rovixjs/database`)](../packages/database/README.md)

### 6. CLI Path

1. [CLI & Project Generator Guide](./architecture/cli.md) — Full command flags, dual functional/class generator modes, JSON plan automation, and five complete tutorials.
2. [`rovixjs` Package README](../packages/rovixjs/README.md) — Starter selection (`minimal`, `prisma`, `drizzle`, `mongoose`), atomic staging safety, and exit codes.
3. [`@rovixjs/cli` Package README](../packages/cli/README.md) — Resource generators (`controller`, `service`, `repository`, `middleware`, `guard`, `validator`, `route`, `feature`) and `rovix doctor`.

### 7. Advanced Topics Path

1. [Validation (`@rovixjs/validation`)](./guides/validation.md) — Standard Schema v1 (`~standard`) duck-typing, non-destructive `WeakMap` storage, and field-level `invalidParams`.
2. [Request Body & Multipart Parsing](./architecture/body-parsing.md) — Streaming size caps, lazy `ctx.readJson()` / `ctx.readMultipart()`, filename sanitization, and `bodyParser()` caching.
3. [Security & Defense in Depth](./guides/security.md) — Security headers, strict CORS, double-submit CSRF (`timingSafeEqual`), CIDR proxy trust, sliding-window rate limits, and edge DDoS boundaries.
4. [Logging and Observability](./guides/logging-and-observability.md) & [Observability Deep Dive](./architecture/observability.md) — Pino child loggers, W3C `traceparent`, AsyncLocalStorage context, Prometheus histograms/counters.
5. [Testing RovixJS Applications](./guides/testing.md) — Zero-mock unit tests, `overrides` container substitution, `app.handle()`, ephemeral HTTP tests, `createMockDatabaseAdapter`, and `InMemorySpanExporter`.
6. [Deployment & Operations](./guides/deployment.md) — ESM `tsc` compilation, `NODE_ENV=production` error redaction, readiness vs liveness checks, graceful shutdown, and horizontal scaling caveats.

### 8. Authentication & Authorization Path

1. [Authentication Overview](./guides/authentication-overview.md) — Package boundaries, JWT vs session selection, and functional/class parity.
2. [JWT Authentication](./guides/jwt-authentication.md) — Algorithm allowlisting, key rotation (`kid`), claim validation, and revocation.
3. [Refresh-Token Rotation](./guides/refresh-token-rotation.md) — Family tracking, atomic `consumeAndRotate`, and reuse detection.
4. [Session Authentication](./guides/session-authentication.md) — 256-bit hashed session IDs, sliding expiration, fixation-safe `regenerateSession`, and logout-all.
5. [Password Hashing](./guides/password-hashing.md) — Argon2id and scrypt configuration, `needsRehash`, and zero-downgrade enforcement.
6. [Authentication Guards](./guides/authentication-guards.md) — `authenticate`, `optionalAuthenticate`, `AuthGuard`, and WeakMap principal isolation.
7. [RBAC](./guides/rbac.md) & [Permission-Based Authorization](./guides/permission-authorization.md) — Hierarchies, `requireRole`, `requirePermissions`, and custom policies.
8. [Cookie Security](./guides/cookie-security.md) & [Custom Storage Adapters](./guides/auth-storage-adapters.md) — `Secure` defaults, CSRF pairing, and production store contracts.
9. [Functional Authentication](./guides/functional-authentication.md) & [Class-Based Authentication](./guides/class-based-authentication.md) — End-to-end patterns for both authoring styles.
10. [Production Authentication Checklist](./guides/production-auth-checklist.md), [Common Authentication Errors](./guides/auth-errors.md), and [Testing Authentication](./guides/testing-authentication.md).

### 9. Distributed Storage, Cache & Observability Path

1. [Distributed Storage Architecture](./guides/distributed-storage.md) — Multi-instance contracts, atomicity guarantees, and storage selection.
2. [Redis Integration](./guides/redis-integration.md), [Redis Authentication Adapters](./guides/redis-authentication.md), and [Distributed Rate Limiting](./guides/distributed-rate-limiting.md).
3. [PostgreSQL Authentication Adapters](./guides/postgres-authentication.md) — Parameterized SQL, `FOR UPDATE` token rotation, and schema DDL.
4. [Cache Overview](./guides/cache-overview.md), [In-Memory Caching](./guides/in-memory-caching.md), [Redis Caching](./guides/redis-caching.md), [Cache Invalidation](./guides/cache-invalidation.md), and [HTTP Caching Integration](./guides/http-caching.md).
5. [OpenTelemetry Overview](./guides/opentelemetry-overview.md), [Distributed Tracing](./guides/distributed-tracing.md), [Metrics](./guides/metrics.md), and [Request Correlation](./guides/request-correlation.md).
6. [Health Checks](./guides/health-checks.md), [Failure Handling](./guides/failure-handling.md), [Production Infrastructure Deployment](./guides/production-infrastructure.md), and [Distributed Integration Testing](./guides/distributed-integration-testing.md).
7. [Functional Infrastructure Integration](./guides/functional-infrastructure.md) & [Class-Based Infrastructure Integration](./guides/class-based-infrastructure.md).

### 10. Background Jobs, Queues, Scheduling & Real-Time Streaming Path

1. [Background Jobs Overview & APIs](./guides/background-jobs.md) — Functional (`defineJob`) and Class-based (`static readonly inject`) jobs, validation, timeouts, and cancellation.
2. [Queues, Workers, Retries & Dead-Letter Queues](./guides/queues-and-workers.md) — `MemoryQueueStore`, `RedisQueueStore` Lua atomicity, worker concurrency, exponential backoff, and DLQ operations.
3. [Scheduled Tasks & Cron](./guides/scheduled-tasks.md) — 5-field cron parsing, IANA timezones, missed/overlap policies, and `RedisSchedulerStore` coordination.
4. [Real-Time Streaming, SSE & Job Progress](./guides/realtime-streaming.md) — `EventStream`, `sse`, backpressure, `Last-Event-ID` replay, authorization, and workload observability.

### 11. WebSocket Architecture & Production Infrastructure Verification Path

1. [WebSocket Fundamentals](./guides/websocket-fundamentals.md) — `WebSocketGateway`, functional (`defineWebSocketHandler`) & class (`defineWebSocketClass`) handlers, rooms, and HTTP server lifecycle integration.
2. [WebSocket Security & Backpressure](./guides/websocket-security.md) — Origin checks, auth/authz hooks, Standard Schema validation, rate limits, frame limits, and bounded backpressure.
3. [Testing WebSocket Applications](./guides/websocket-testing.md) — Real HTTP upgrade tests, socket error/close checks, and room broadcast assertions.
4. [WebSocket and SSE Coexistence](./guides/websocket-and-sse.md) — Running `@rovixjs/websocket` and `@rovixjs/stream` cleanly in one RovixJS app.
5. [Distributed Real-Time Architecture](./guides/distributed-realtime.md) — `RedisWebSocketBroker` at-most-once Pub/Sub semantics, `JobWebSocketBridge`, and HTTP state reconciliation.
6. [Production Redis Verification](./guides/production-redis-verification.md) — `RedisQueueStore` Lua payload/result isolation, `cleanupExpired()`, lease recovery, Docker setup, `ROVIX_REDIS_TEST_URL`, and `ROVIX_REQUIRE_INFRA_TESTS=1`.
7. [PostgreSQL Integration Verification](./guides/postgres-integration-verification.md) — Pool `'error'` defense, rollback/client release semantics, bounded transaction timeouts, `FOR UPDATE` rotation, and `POSTGRES_URL`.

---

## Architecture Governance & History

- [Agent & Engineering Rules](../AGENTS.md)
- [Documentation Versioning & Compatibility](./VERSIONING.md)
- [Architecture Overview](./architecture/ARCHITECTURE.md)
- [Architecture Decision Records Index](./architecture/DECISIONS.md)
- [Project Status](../PROJECT_STATUS.md) and [Roadmap](../ROADMAP.md)
- [Documentation Learning Standard](./development/documentation-standards.md) and [Documentation Audit Matrix](./development/documentation-audit.md)
