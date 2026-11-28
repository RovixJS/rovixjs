# Phase 10 / Pre-Release Testing Package Delivery (`PKG-027` / `TEST-001`)

Date: 2026-11-28  
Package: `packages/testing` (`@rovixjs-internal/testing`)  
Requirements: `PKG-027` (`CONFIRMED`), `TEST-001` (`CONFIRMED`), `TEST-003` (`PROPOSED`), `TEST-006` (`PROPOSED`)

## Summary

Implemented `@rovixjs-internal/testing` (`packages/testing`) as a zero-third-party-runtime-dependency, runner-agnostic testing package built directly on `@rovixjs-internal/core`, `@rovixjs-internal/http`, `@rovixjs-internal/router`, `@rovixjs-internal/node`, and `@rovixjs-internal/database`.

## Delivered Capabilities

1. **Isolated Test Applications (`src/app.ts`)**:
   - `createTestApplication(options)`: mirrors `NodeHttpApplication` (functional routes, feature definitions, class controllers, constructor DI, `bodyParser`, `observability`, `configuration`) while supporting socket-free `app.inject()` and on-demand ephemeral `app.listen(0, "127.0.0.1")`.
   - `withTestApplication(options, fn, runOptions?)` and `withTestServer(app, fn, options?)`: RAII lifecycle helpers guaranteeing shutdown and cleanup assertions in `finally` (using `AggregateError` if both callback and shutdown fail).
   - Fluent pre-init override helpers (`overrideProvider`, `overrideFeature`, `overrideValue`, `disableFeature`, `replaceFeature`) and manifest inspection (`app.inspect()`).
2. **Request Injection & Dual-Mode Client (`src/request.ts`, `src/client.ts`)**:
   - `createTestRequest`, `createTestResponse`, `injectRequest`, and `createTestClient`.
   - Supports JSON, URL-encoded form, text, `Uint8Array`, and multi-chunk `AsyncIterable<Uint8Array>` streams, query parameter building, `AbortSignal`, CRLF header validation, null-prototype frozen headers, RFC 7807 Problem Details error boundary parity, and `HEAD` body stripping.
   - `createTestClient` transparently switches between in-memory injection and live `fetch` (`redirect: "manual"`) when bound to a listening address.
3. **Deterministic Fakes & Typed Overrides (`src/fakes.ts`)**:
   - `createFakeClock` (injectable clock without global `Date`/timer mutation).
   - `createTestLogger` (captures `CoreLogger` events with optional forwarding).
   - Type-safe override builders (`overrideValue`, `overrideClass`, `overrideFactory`, `disableFeature`, `replaceFeature`).
   - Re-exports `createMockDatabaseAdapter` from `@rovixjs-internal/database`.
4. **Cleanup & Leak Isolation (`src/isolation.ts`, `src/assertions.ts`)**:
   - `createResourceTracker` (reverse-order deadline disposal and `assertAllDisposed()`).
   - `createLeakDetector` (process listener and optional active resource delta checks).
   - `assertHttpStatus`, `assertJsonResponse`, `assertProblemDetails`, `assertRouteRegistered`, and `assertCleanShutdown`.
5. **Runner-Agnostic Adapter Conformance Suites (`src/contracts.ts`)**:
   - `getHttpAdapterContractCases` / `runHttpAdapterContractSuite` (`TEST-003`).
   - `getDatabaseAdapterContractCases` / `runDatabaseAdapterContractSuite`.

## Verification Evidence

- Unit suite (`tests/testing-unit.test.ts`): 12 tests covering request/response, injection, fakes, overrides, resource tracking, leak detection, and assertions.
- Integration & conformance suite (`tests/testing-integration.test.ts`): 24 tests covering functional features, class controllers + DI, `final` provider protection, parallel isolation, request scopes, live ephemeral HTTP sockets, failure teardown, `NodeHttpServer` conformance (9 cases), and `MockDatabaseAdapter` conformance (8 cases).
- Consumer compatibility (`tests/testing-consumer.test.ts`, `tooling/esm-consumer/smoke.mjs`, `scripts/validate-packages.mjs`): verified in Vitest, `node --test`, workspace ESM consumer, and packed tarball ESM + `tsc --noEmit` consumer.
