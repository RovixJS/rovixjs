# RovixJS Documentation Audit Matrix & Findings

Date: 2026-11-25

Standard: [RovixJS Documentation Learning Standard](./documentation-standards.md)

Authority: Verified against `packages/*/src`, `tests/*.test.ts`, `PROJECT_STATUS.md`, and `AGENTS.md`.

---

## 1. Executive Summary

This audit evaluates the entire RovixJS framework repository documentation prior to and during the implementation of the master learning system:

- **Preserved / Immutable Records**: `AGENTS.md`, `ROVIXJS_MASTER_SPEC.md`, `docs/architecture/DECISIONS.md`, `docs/architecture/adr/*`, `docs/architecture/cli.md` (commit `361b087`), `packages/cli/README.md`, `packages/create-rovixjs/README.md`, Phase 01 baseline design specs, historical `docs/development/phase-*.md` reports, and `docs/website/*` (explicitly out of scope).
- **Newly Established Conceptual & Reference Gaps**: Previously, the framework lacked dedicated conceptual learning guides covering getting started, lifecycle, DI/features, HTTP/error handling, routing/middleware, validation, configuration, security, database workflows, logging/observability, testing, and deployment—as well as a central `docs/README.md` navigation hub.
- **Technical Inaccuracies Found**: Multiple package READMEs, root files, and active architecture guides contained drifted Phase 04/05 statements or strict TypeScript mismatches when checked against actual `packages/*/src` exports.

---

## 2. Classification Key

- **Complete**: Technically accurate and satisfies its intended learning or reference role.
- **Needs Improvement**: Accurate core purpose, but needs deeper developer explanations, navigation, or structure alignment.
- **Missing Examples**: Lacks complete, independently usable file examples with imports and paths.
- **Missing API Reference**: Lacks function, class, or method signatures, defaults, and error behavior.
- **Missing Practice**: Lacks independent hands-on exercises and solutions.
- **Missing Mini Project**: Lacks a cohesive end-to-end topic workflow.
- **Technically Inaccurate**: Conflicts with actual source exports, types, or runtime behavior in `packages/*/src`.
- **Historical / Preserved**: Immutable architecture record, phase report, or website contract outside active tutorial refactoring.

---

## 3. Global Documentation Audit Matrix

### 3.1 Repository Root & Governance Documents

| Document                           | Initial Status                                                          | Technical Accuracy & Alignment Notes                                                                      | Action Taken                                                 |
| :--------------------------------- | :---------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------- |
| `README.md`                        | **Technically Inaccurate**, **Missing Examples**, **Needs Improvement** | Stale Phase 05 summary; omits DI, features, validation, security, databases, observability, CLI guides.   | Upgraded with current overview, quick start, learning paths. |
| `AGENTS.md`                        | **Complete** (Governance)                                               | Authoritative agent instructions and boundary rules. Note: §10 mentions `isIpInCidr` (internal in proxy). | Preserved intact (governance rule).                          |
| `PROJECT_STATUS.md`                | **Complete** (Status Record)                                            | Verified Phase 01–12 status across 14 workspace packages.                                                 | Preserved intact.                                            |
| `ROADMAP.md`                       | **Complete** (Roadmap Record)                                           | Historical Phase 01–13 sequence and open owner gates (`ROUTE-010`, `OPEN-004`).                           | Preserved intact.                                            |
| `ROVIXJS_MASTER_SPEC.md`           | **Complete** (Specification)                                            | Canonical requirement ledger.                                                                             | Preserved intact.                                            |
| `CONTRIBUTING.md` & `SECURITY.md`  | **Needs Improvement** (Phase 04/05 phrasing)                            | Still describe repository as early foundation without public support channels; policy notes kept intact.  | Preserved without altering governance policy.                |
| `docs/audits/*` & `docs/website/*` | **Historical / Preserved**                                              | Compatibility audit and website integration contracts (out of scope per strict repository boundary).      | Left untouched.                                              |

### 3.2 Architecture, Design & Development Docs

| Document                                             | Initial Status                                                  | Technical Accuracy & Alignment Notes                                                                                      | Action Taken / Planned                                        |
| :--------------------------------------------------- | :-------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------ | :------------------------------------------------------------ |
| `docs/README.md`                                     | _(Missing)_                                                     | No central documentation hub or progressive learning paths existed.                                                       | Created with 7 learning paths & quick navigation.             |
| `docs/development/documentation-standards.md`        | _(Missing)_                                                     | No formal learning-system standard existed.                                                                               | Created permanent global learning standard.                   |
| `docs/architecture/cli.md`                           | **Complete** (Commit `361b087`)                                 | Comprehensive CLI & starter reference with 5 practical tutorials.                                                         | Preserved intact with light cross-link alignment if needed.   |
| `docs/architecture/body-parsing.md`                  | **Technically Inaccurate**, **Missing Practice/Mini Project**   | Line `data.length` fails `tsc --strict` (`readJson()` returns `unknown`); unused `password`; lacks exercises/mini-app.    | Fixed TS accuracy & expanded with standard learning sections. |
| `docs/architecture/observability.md`                 | **Technically Inaccurate**, **Missing Practice/Mini Project**   | `error.message` fails strict `useUnknownInCatchVariables`; undefined `processPayment()`; lacks exercises/mini-app.        | Fixed TS accuracy & expanded with standard learning sections. |
| `docs/architecture/ARCHITECTURE.md`                  | **Needs Improvement** (Phase 05 snapshot)                       | Canonical Phase 05 overview; kept as canonical architecture snapshot.                                                     | Preserved; `docs/guides/` covers full implemented runtime.    |
| `docs/architecture/DECISIONS.md` & `adr/*`           | **Historical / Preserved**                                      | Immutable decision records (`ADR-001` through `ADR-036`).                                                                 | Preserved intact.                                             |
| Phase 01 baseline design specs                       | **Historical / Preserved**                                      | Founding proposals in `.prettierignore` (`overview.md`, `core-design.md`, `routing-design.md`, etc.).                     | Preserved intact.                                             |
| `phase-06-di-features.md` (arch design)              | **Technically Inaccurate** (Design Spec vs Impl)                | References nonexistent `ctx.readJsonBody()` (implemented API is `ctx.readJson()`).                                        | Left immutable as Phase 06 design record; noted in §4 below.  |
| `phase-07-security-validation-errors.md` (arch)      | **Requires Implementation Clarification** (Design Spec vs Impl) | Mentions `createProxyTrust` / `isIpInCidr` (`packages/security` exports `compileProxyTrust` / `resolveClientIp`).         | Left immutable; noted in §4 below; `guides/security.md` exact |
| `phase-08-database-integration-design.md` (arch)     | **Requires Implementation Clarification** (Design Spec vs Impl) | Proposes unimplemented `@rovixjs-internal/db-typeorm` and `db-mikroorm`.                                                  | Left immutable; `guides/database.md` marks implemented scope. |
| `phase-09-cli-project-generator-design.md` (arch)    | **Technically Inaccurate** (Design Spec vs Impl)                | Passes `timeout` to `securityPreset()`, treats `createHttpErrorHandler` as middleware, calls `healthFeature.mountRoutes`. | Left immutable; guides reflect real implemented signatures.   |
| `docs/development/phase-*.md`, `monorepo`, `toolch.` | **Historical / Preserved**                                      | Phase delivery reports and Phase 02 setup notes. Note `phase-08-{2,3,4}` show early Core snippets without HTTP adapter.   | Preserved intact as historical delivery logs.                 |

### 3.3 Conceptual Learning Guides (`docs/guides/`)

| Target Guide                                       | Initial Status | Covered Packages & Topics                                                              | Learning Standard Coverage Added                              |
| :------------------------------------------------- | :------------- | :------------------------------------------------------------------------------------- | :------------------------------------------------------------ |
| `docs/guides/getting-started.md`                   | _(New)_        | Zero-to-first-API setup, `@rovixjs-internal/node`, route handlers, starter workflow    | Intro, Quick Start, API overview, Exercises, Greeting API app |
| `docs/guides/application-and-lifecycle.md`         | _(New)_        | Core vs Node `createApplication`, 6 states, `ResourceManager`, rollback, shutdown      | Full function/class/method refs, Exercises, Worker Shutdown   |
| `docs/guides/dependency-injection-and-features.md` | _(New)_        | Tokens, `defineProvider`, scopes, constructor DI, `defineFeature`, overrides           | Function/Class refs, Exercises, Notification & Billing app    |
| `docs/guides/http-and-error-handling.md`           | _(New)_        | Transport contracts, `HttpResponse`, `HttpError` hierarchy, RFC 7807 error handler     | Full Error/Response refs, Exercises, Centralized Error API    |
| `docs/guides/routing-and-middleware.md`            | _(New)_        | Radix tries, precedence, `RouteContext`, controllers, `composeMiddleware`, 405/HEAD    | Router/Context refs, Exercises, Product Catalog REST API      |
| `docs/guides/validation.md`                        | _(New)_        | Standard Schema v1, custom validators, `createValidationMiddleware`, `ValidationError` | Full API ref, Exercises, User Registration API mini-project   |
| `docs/guides/configuration.md`                     | _(New)_        | `ConfigurationDefinition`, `ConfigurationSnapshot`, `secretPaths`, redaction           | Function/Class/Method refs, Exercises, Redacted Config Demo   |
| `docs/guides/database.md`                          | _(New)_        | `ADR-017`, `database`, `DatabaseRegistry`, mock adapter, Drizzle, Prisma, Mongoose     | Full contracts, Exercises, Persistent Notes API + ORM guides  |
| `docs/guides/logging-and-observability.md`         | _(New)_        | `@rovixjs-internal/logger-pino` + `@rovixjs-internal/observability` telemetry          | Logger/Tracer/Metrics refs, Exercises, Monitored Order API    |
| `docs/guides/security.md`                          | _(New)_        | Headers, CORS, CSRF `timingSafeEqual`, proxy CIDR trust, rate limit, timeout, preset   | Full API ref, Exercises, Hardened Gateway API mini-project    |
| `docs/guides/testing.md`                           | _(New)_        | Pure service tests, `overrides`, `app.handle`, live sockets, mock DB, span exporter    | Testing patterns, Exercises, Tested Task API mini-project     |
| `docs/guides/deployment.md`                        | _(New)_        | Production ESM build, `NODE_ENV=production`, readiness probes, signals, scaling        | Deployment checklists, Exercises, Production Baseline setup   |

### 3.4 Package READMEs (`packages/*/README.md`)

| Package README                      | Initial Status                                                         | Technical Inaccuracies & Deficits Found                                                           | Action Taken                                                 |
| :---------------------------------- | :--------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------ | :----------------------------------------------------------- |
| `packages/core/README.md`           | **Technically Inaccurate**, **Missing Examples/Practice/Mini Project** | Calls shutdown state `"stopping"` (actual: `"shuttingDown"`); symbol list only, no runnable code. | Fixed `"shuttingDown"`, added independent examples/mini-app. |
| `packages/http/README.md`           | **Technically Inaccurate**, **Missing Examples/Practice/Mini Project** | Claims body parsing & error policy sit outside `http` (implemented in Phase 07 inside `http`).    | Corrected scope, documented helpers/errors/body + mini-app.  |
| `packages/router/README.md`         | **Missing API Reference**, **Missing Examples/Practice/Mini Project**  | Brief bullet overview only; omits `defineController`, `RouteContext` methods, middleware/405.     | Expanded with examples, refs, exercises, mini-project.       |
| `packages/node/README.md`           | **Missing API Reference**, **Missing Examples/Practice/Mini Project**  | Minimal 37-line overview; omits `createNodeHttpServer`, `handler` vs `routes`, shutdown drain.    | Expanded with full API reference, examples, mini-project.    |
| `packages/validation/README.md`     | **Missing Examples**, **Missing Practice/Mini Project**                | High-level notes; omits `createValidationMiddleware`, `WeakMap` storage, `ValidationError` API.   | Expanded with standalone examples, exercises, mini-project.  |
| `packages/security/README.md`       | **Missing API Reference**, **Missing Examples/Practice/Mini Project**  | Mentions presets vaguely; omits CIDR trust, CSRF options, rate-limit scaling, `requestTimeout`.   | Expanded with independent examples, exercises, mini-project. |
| `packages/database/README.md`       | **Missing API Reference**, **Missing Examples/Practice/Mini Project**  | Short summary; lacks tokens, `DatabaseRegistry`, health checker, redaction, mock adapter guide.   | Expanded with runnable mock examples, exercises, mini-app.   |
| `packages/db-prisma/README.md`      | **Missing API Reference**, **Missing Practice/Mini Project**           | Missing standalone adapter/token examples, transaction usage, and prerequisite callouts.          | Expanded with verified contracts, prerequisites, exercises.  |
| `packages/db-drizzle/README.md`     | **Technically Inaccurate**, **Missing Practice/Mini Project**          | Uses Core `createApplication` with feature routes (no HTTP server) and unsafe `ctx as` body cast. | Fixed with HTTP + validation/body flow, exercises, mini-app. |
| `packages/db-mongoose/README.md`    | **Technically Inaccurate**, **Missing Practice/Mini Project**          | Omits required `configuration` in Core `createApplication`; uses `: any` (violates strict TS).    | Removed `any`, fixed `configuration`/Node app, added app.    |
| `packages/logger-pino/README.md`    | **Missing API Reference**, **Missing Practice/Mini Project**           | Brief summary; lacks `createLogger`, `requestLogger`, redaction paths, error serializers.         | Expanded with runnable Pino examples, exercises, mini-app.   |
| `packages/observability/README.md`  | **Technically Inaccurate**, **Missing Examples/Practice/Mini Project** | Passes `observability: true` (type error; requires `observability()`) and leaves unused import.   | Fixed API (`observability()`), added tracing/metrics & app.  |
| `packages/cli/README.md`            | **Complete** (Commit `361b087`)                                        | Accurate command & generator documentation aligned with implementation.                           | Preserved intact (added only hub cross-link if needed).      |
| `packages/create-rovixjs/README.md` | **Complete** (Commit `361b087`)                                        | Accurate starter wizard & template documentation.                                                 | Preserved intact.                                            |

---

## 4. Detailed Findings: Implementation & Historical Design Gaps

No framework TypeScript source (`packages/*/src`) was modified during this documentation upgrade. The following discrepancies between historical docs/design specs and actual implementation were identified and handled in active documentation:

1. **`observability: true` vs `observability: observability()` (`packages/observability/README.md`)**
   - `NodeHttpApplicationOptions.observability` expects `RouteMiddleware<NodeHttpRequest> | HttpMiddleware<RouteContext<NodeHttpRequest>>`, produced by `observability(options)`. Passing `true` fails typechecking.
2. **Lifecycle State Name (`packages/core/README.md`)**
   - `ApplicationState` defines `"shuttingDown"`, not `"stopping"`.
3. **Outdated `packages/http` Scope (`packages/http/README.md`)**
   - `packages/http` actively exports `createHttpErrorHandler`, `HttpError` subclasses, RFC 7807 serialization, and streaming body parsers (`readJsonBody`, `bodyParser`, etc.).
4. **Core vs Node `createApplication` Differences (`packages/db-mongoose/README.md`, `packages/db-drizzle/README.md`)**
   - Core's `createApplication` requires `configuration: ConfigurationDefinition<T>` and does not start an HTTP listener. Node's `createNodeHttpApplication` (also exported as `createApplication` from `@rovixjs-internal/node`) makes `configuration` optional and runs the HTTP server.
5. **Custom `options.handler` vs Auto-Compiled App Router (`packages/node/src/index.ts`)**
   - In `createNodeHttpApplication`, supplying `options.handler` dispatches directly to that custom handler on every request, bypassing `compileAppRouter()` (meaning `options.observability`, `options.bodyParser`, `app.use()`, `app.get()`, and feature `routes` are bypassed unless mounted manually on a custom `createRouter`). Guides explicitly warn against accidentally mixing both patterns.
6. **CSP & HSTS Opt-In Behavior (`packages/security/src/headers.ts`)**
   - `defaultSecurityHeaders` sets `x-content-type-options`, `x-frame-options`, `referrer-policy`, `x-dns-prefetch-control`, `x-permitted-cross-domain-policies`, `cross-origin-opener-policy`, and `cross-origin-resource-policy`. `strict-transport-security` and `content-security-policy` require explicit configuration via `securityHeaders({ strictTransportSecurity: ..., contentSecurityPolicy: ... })`.
7. **Non-Exported Internal Security Helpers (`docs/architecture/phase-07-*`, `AGENTS.md`)**
   - `isIpInCidr` is an internal helper inside `packages/security/src/proxy.ts` and `createProxyTrust` does not exist; public exports are `compileProxyTrust`, `resolveClientIp`, and `resolveClientProtocol`.
8. **Legacy Unimplemented Design Proposals (`docs/architecture/phase-06-*` to `phase-09-*`)**
   - Pre-implementation design documents propose `db-typeorm`, `db-mikroorm`, `ctx.readJsonBody()`, `securityPreset({ timeout })`, `routes.use(createHttpErrorHandler(...))`, and `healthFeature.mountRoutes`. None of those exist in current source code; all active docs reflect implemented APIs only.
9. **Active Owner Gates (`ROADMAP.md`, `docs/architecture/DECISIONS.md`)**
   - File-based routing (`ROUTE-010`) and production route manifests (`OPEN-004`) remain pending owner decisions and are omitted from implemented guides except where noted as deferred.
10. **Strict TypeScript Variance & Optionality Findings Discovered in Existing Packages (`tsc --strict --exactOptionalPropertyTypes`)**
    - `ProviderDefinition<T>` (`packages/core/src/providers.ts`) includes optional `dispose?: (instance: T, ...) => ...`, making it contravariant when passed directly into `ApplicationOptions.providers: readonly (ClassConstructor | ProviderDefinition<unknown>)[]` under `strictFunctionTypes` without widening (`as ProviderDefinition`).
    - `defineController({ controller })` (`packages/router/src/index.ts`) expects `ClassConstructor<unknown> = new (...args: readonly unknown[]) => unknown`, rejecting constructors with typed parameter lists under `strictFunctionTypes` without explicit narrowing.
    - `observability()` (`packages/observability/src/middleware.ts`) defaults `TContext` to `{ readonly request: HttpRequest; route?: { path?: string } }` without `| undefined` on `route`/`path`, triggering `TS2322` under `exactOptionalPropertyTypes: true` when assigned to `NodeHttpApplicationOptions.observability` unless parameterized (`observability<{ readonly request: HttpRequest }>(manager)`).
    - Constructor parameter properties (`constructor(private readonly x: T)`) fail under `tsconfig.base.json`'s `erasableSyntaxOnly: true`; active documentation uses explicit fields so examples compile across all TypeScript strictness presets.
    - `@rovixjs-internal/router` imports `HttpRequest` internally from `@rovixjs-internal/http` without re-exporting it; callers must import `HttpRequest` from `@rovixjs-internal/http` (or `NodeHttpRequest` from `@rovixjs-internal/node`).
11. **Feature Callback Routes Skipped by `compileFeatureRoutes` (`packages/core/src/features.ts`)**
    - Although `FeatureRoutesDefinition` includes `(routes: unknown) => void`, `compileFeatureRoutes` skips entries where `typeof feature.routes === "function"`. Declarative `FeatureRoutesMap` objects (`{ prefix?, controller?, routes: { "METHOD /path": ... } }`) compile automatically; callback route builders belong in `options.routes` or `registerController`.
