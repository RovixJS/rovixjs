# ADR-040: Minimal DX Composition, End-to-End Type Safety & Production Hardening

- **Status**: Accepted
- **Date**: 2026-12-05
- **Authority**: Framework DX & Security Evolution (`VISION-003`–`VISION-010`, `ARCH-001`–`ARCH-010`, `ADR-001`, `ADR-029`, `ADR-030`, `ADR-033`)
- **Amends**: Starter boilerplate patterns in `ADR-032`/`ADR-036` and extends router/DI/security ergonomics built on `ADR-028`, `ADR-029`, `ADR-030`, and `ADR-033` without introducing decorators, runtime reflection, filesystem route scanning (`ROUTE-010`), or production manifests (`OPEN-004`).

---

## Context

Real-world application reviews identified avoidable DX friction and subtle safety gaps:

1. **Application Composition Boilerplate**: Starter templates required manual `createHttpErrorHandler`, `securityPreset`, `observability()`, configuration validation wrappers (`as AppConfig`), and self-referential container closures (`() => app.container?.get(...)`).
2. **DI Constructor & Provider Inference Gaps**: Ordinary TypeScript classes with typed constructor parameters triggered invariant `ClassConstructor<T>` mismatches and required `as never` / `as unknown as ProviderDefinition` casts.
3. **String-Based Controller Action References**: `"METHOD /path": "actionName"` maps were not validated at compile time against the target controller class methods.
4. **Disconnected Route Schema → Handler Inference**: Inline route schemas did not flow automatically into `ctx.validated` and response typing.
5. **Fragile Regex Scanning in `rovix inspect`**: Hardcoded receiver names (`routes`, `router`, `app`) missed `.on(...)`, custom parameter names (`r`, `api`, `server`), `export default`, and cross-file helper prefixes.
6. **Secret Leakage Vectors & Rate-Limit Scaling**: Non-production `HttpErrorHandler` diagnostics, Pino deep metadata / `AggregateError` / SQL parameter bags, and OpenTelemetry span statuses needed comprehensive redaction; rate limiting lacked a zero-dependency atomic Redis store, bounded memory key eviction, and explicit `fail-closed`/`fail-open` modes.
7. **Pagination & Date/Timezone Helpers**: Applications lacked canonical `totalPages = 0` empty pagination handling and timezone-explicit `YYYY-MM-DD` date utilities free of implicit server-local timezone assumptions.

---

## Decision

1. **Minimal + Flexible Entry (`@rovixjs/node`)**:
   - Export `createApp(options?)` with sensible production-ready defaults (centralized RFC 7807 error handling with redaction, default security headers, optional CORS/rate limiting read cleanly from options or `ENV`, body parser, observability, automatic `mountApplicationFeatures`, and `app.start()` with `SIGINT`/`SIGTERM` graceful shutdown).
   - Keep full advanced control intact via `CreateAppOptions`, `createNodeHttpApplication`, and `@rovixjs/core`'s `createApplication` (preserving the strict `packages/core` HTTP-isolation boundary).
   - Redesign `rovixjs` starter templates (`minimal`, `prisma`, `drizzle`, `mongoose`) and `@rovixjs/cli` generators to use `createApp()`, feature-scoped `routes(routes, container)`, and `ctx.json(...)` with zero unsafe `as` casts.
2. **DI & Controller Type Safety (`@rovixjs/core`, `@rovixjs/router`, `@rovixjs/testing`)**:
   - Refine `ClassConstructor<T>`, `ProviderLifecycle<T>`, and typed `defineProvider({ inject, factory / useClass })` + testing overrides so ordinary classes resolve with full parameter inference.
   - Add compile-time `ControllerActionKeys`, `ValidateStaticRoutes`, and typed `defineController` / `registerController` / `app.controller` / `defineFeature` action checking without decorators.
3. **End-to-End Inference & Validation (`@rovixjs/http`, `@rovixjs/router`, `@rovixjs/validation`)**:
   - Move zero-dependency Standard Schema v1 validation primitives into `@rovixjs/http` (re-exported identically by `@rovixjs/validation` and `@rovixjs/node`), wire `RouteRegistrationOptions.schema`, infer route params (`ExtractRouteParams`), and provide `TypedHttpResponse<TData>`.
4. **AST-Token Static Workspace Inspector (`@rovixjs/cli`)**:
   - Replace regex route extraction in `rovix inspect` with a zero-dependency TypeScript/JavaScript tokenizer & scoped structural walker (`packages/cli/src/inspect/ast.ts`) supporting any receiver name, `.on()`, nested `.group()`, cross-file helpers, middleware/feature/controller metadata, and dynamic parameters without executing code.
5. **Hardened Redaction & Distributed Rate Limiting (`@rovixjs/http`, `@rovixjs/logger-pino`, `@rovixjs/observability`, `@rovixjs/security`)**:
   - Redact URI credentials (including at whitespace/line-ending boundaries in stacks), JWTs, Bearer/Basic/Token headers, query secrets, quoted/unquoted key-value secrets, `AggregateError.errors`, cycle-safe `cause` chains, deep Pino metadata, SQL parameter bags, and span status messages.
   - Add zero-dependency `RedisRateLimitStore` (atomic Lua `INCR`+`PEXPIRE`+`PTTL`, `ioredis` & `node-redis` structural compatibility), bounded `maxKeys` in `MemoryRateLimitStore`, and `failureMode: "fail-closed" | "fail-open"`.
6. **Pagination & Explicit Timezone/Date Utilities (`@rovixjs/http`, `@rovixjs/core`)**:
   - Add `normalizePagination`, `parsePaginationQuery`, `createPaginationMeta` (`totalPages = 0` when `total === 0`), and `paginate`.
   - Add `IsoDateString` / `IsoTimestampString` helpers (`isIsoDateString`, `parseDateOnly`, `formatDateOnlyInTimeZone`, `todayDateOnlyInTimeZone`, `toUtcTimestamp`, `getTimeZoneDayRange`) requiring explicit IANA `timeZone` parameters.

---

## Consequences

- Minimal apps need only ~10 lines in `src/app.ts` while retaining complete opt-out/override flexibility.
- Zero runtime third-party dependencies are added across any framework package (`core`, `http`, `router`, `node`, `validation`, `security`, `database`, `cli`, `rovixjs`).
- Compile-time regressions fail during `tsc`, preventing runtime controller action typos or broken DI factories from shipping.
