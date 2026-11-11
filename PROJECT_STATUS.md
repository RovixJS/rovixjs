# Project Status

Last verified: 2026-11-11

Latest completed delivery: Phase 07 - Security, Validation, and Error Hardening

Phase 05 commit: `43a9deb0c036eb948d55c5bac20d198b93ffebe9` (`feat(router): implement routing and middleware engine`)
Phase 06 commit: `dfe12a7135ae4a4feeb1bd1092ab480ee9616d97` (`feat(core): implement phase 06 dependency injection and feature system`)

## Current state

RovixJS is an unpublished private pnpm monorepo with six framework packages: Core, HTTP, Router, Node, Validation, and Security. Phases 01 through 07 have delivered the architecture baseline, development toolchain, Core lifecycle foundation, HTTP/Node foundation, manual routing/middleware engine, Dependency Injection and Feature System, and Security, Validation & Error Hardening.

Phase 07 delivers production-grade security, input validation, and centralized HTTP error handling across `@rovixjs-internal/http`, `@rovixjs-internal/validation`, and `@rovixjs-internal/security`. It provides RFC 7807 Problem Details serialization, typed `HttpError` classes, safe production detail redaction, Standard Schema v1 (`~standard`) and custom validation middleware with WeakMap-backed storage, secure HTTP headers, CORS with allowlists and credentials invariants, CSRF protection via Double Submit Cookie with constant-time verification, proxy trust resolution with CIDR matching and hop counting, streaming body size limits (413 Payload Too Large) with prototype pollution defense (`Object.create(null)` sanitization), request timeouts (408), sliding-window rate limiting with distributed store contract and standard headers, and a declarative `securityPreset`.

Phase 05 remains complete for its assigned manual-engine scope. File-route discovery and the deterministic production route-manifest compiler remain owner-gated under `ROUTE-010` and `OPEN-004`.

All current `@rovixjs-internal/*` packages are private at `0.0.0`. Their names and APIs are reversible prototypes, not public release or compatibility commitments.

## Completed phases

| Phase                                          | Status    | Delivered capability                                                                                                                                                                                                        | Evidence                                                                     |
| ---------------------------------------------- | --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| 01 - Specification and architecture            | Completed | Master requirement ledger, architecture proposals, decision registry, security/performance/testing/build/CLI designs, and thirteen-phase roadmap                                                                            | `ROVIXJS_MASTER_SPEC.md`, `docs/architecture/`                               |
| 02 - Monorepo and toolchain                    | Completed | Pinned pnpm workspace, strict TypeScript projects, ESM package boundaries, ESLint, Prettier, Vitest, Changesets configuration, CI, and linked/packed consumer validation                                                    | `docs/development/monorepo.md`, `docs/development/toolchain.md`, ADR-021/022 |
| 03 - Core lifecycle                            | Completed | Isolated application lifecycle, transactional initialization, rollback, bounded reverse cleanup, immutable/redacted configuration, safe errors/diagnostics, logger boundary, and private provider graph                     | `docs/development/phase-03-core-lifecycle.md`, ADR-023 through ADR-025       |
| 04 - HTTP integration                          | Completed | Transport-neutral HTTP contracts, streaming request boundary, cancellation, dependency-free `node:http` adapter, safe error boundary, graceful drain, and Core resource/lifecycle composition                               | `docs/development/phase-04-http-integration.md`, ADR-026/027                 |
| 05 - Routing and middleware                    | Completed | Manual static/dynamic/catch-all matcher, conflicts and path safety, method-specific tries, compiled middleware, 400/404 behavior, and real Node/Core integration                                                            | `docs/development/phase-05-routing-middleware.md`, ADR-028                   |
| 06 - Dependency injection and feature system   | Completed | Branded typed tokens, hybrid constructor DI without decorators/reflection, functional context, controller binding, scopes, feature boundaries, cycle/scope validation, route compilation, and application/request container | `docs/development/phase-06-di-features.md`, ADR-029                          |
| 07 - Security, validation, and error hardening | Completed | RFC 7807 Problem Details, typed HttpError hierarchy, correlation IDs, Standard Schema v1 / custom validation middleware, security headers, CORS, CSRF, CIDR proxy trust, streaming body limits, and sliding rate limiter    | `docs/development/phase-07-security-validation-errors.md`, ADR-030           |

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

### Router and middleware

- Static, dynamic, and terminal catch-all routes with deterministic precedence independent of registration order.
- Root and nested group routes, one or many methods, route IDs, metadata, and exact method matching.
- Construction-time structural conflict checks and route-definition validation.
- Safe request-target parsing, duplicate/trailing separator policy, once-decoded parameters, frozen null-prototype parameter records, and fixed malformed-target 400 behavior.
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

### Quality and packaging

- Strict TypeScript, type-aware linting, formatting, project builds, V8 coverage, package export maps, linked ESM smoke tests, and clean packed ESM/TypeScript consumer tests for all 6 packages.
- CI validation on the currently configured toolchain matrix. The matrix is evidence, not the final consumer support policy.
- Zero third-party framework runtime dependencies across all six packages.

## Verification record

### Phase 07 verification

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
- No shared request injection or complete HTTP adapter conformance package.
- No Pino package, Prisma/Drizzle packages, other optional integrations, CLI/generator, documentation site, VS Code extension, or public testing package.
- No process-signal/automatic-exit integration, default HTTP engine decision, or comparative engine benchmark.
- No approved minimum Node.js version, CommonJS policy, public npm scope/names, license, support matrix, numeric performance budgets, coverage thresholds, or release policy.
- No public release exists.

## Owner approval required

- `ROUTE-010`: final file-based routing and public manual-routing syntax.
- `OPEN-004`: production route-manifest syntax and schema.

Neither decision may be implemented, finalized, or inferred from the private Phase 05 prototype without explicit owner approval. Note that `OPEN-005` (concise non-decorator dependency metadata syntax) was resolved and approved via `ADR-029` (hybrid constructor metadata). Other pending decisions are indexed in `docs/architecture/DECISIONS.md`.

## Immediate next steps

1. Obtain owner decisions for `ROUTE-010` and `OPEN-004` before any file discovery or manifest implementation.
2. Record approved decisions in the master specification, decision index, and updated ADRs without rewriting historical records.
3. Prepare for Phase 08 (Database and Other Integrations: Prisma and Drizzle integrations) following project roadmap and owner authorization.
