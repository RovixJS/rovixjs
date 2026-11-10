# Phase 04 HTTP Integration Foundation

Status: Implemented and locally validated; architectural decisions remain provisional
Date: 2026-11-10
Authority: `ROVIXJS_MASTER_SPEC.md`; implementation does not change requirement or ADR status

## Scope

Phase 04 adds engine-neutral HTTP contracts in `packages/http` and the first dependency-free Node.js adapter in `packages/node`. The adapter composes with the existing Core lifecycle and resource manager. It does not add routing, middleware, controllers, decorators, authentication, authorization, database integration, process signal handling, or Pino.

## Requirement checklist

| Area             | Implementation                                                                                                                                              | Verification                                                                                 |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Adapter contract | Typed configuration, address, state, `listen()`, `close(signal?)`, request, response, handler, and error-handler contracts.                                 | Contract/configuration unit tests and declaration build.                                     |
| Node.js adapter  | `node:http` server creation, configurable loopback host/port, port `0`, real requests, native request escape hatch, and typed responses.                    | Real local-socket integration tests.                                                         |
| Startup          | Shared startup promise, asynchronous listen readiness, stable startup errors, native cause retention, and port-conflict cleanup.                            | Duplicate-start, address, and `EADDRINUSE` tests.                                            |
| Shutdown         | Shared idempotent close, startup/close coordination, active-response drain, and abort-driven forced connection close.                                       | Concurrent close, close-before-listen, startup race, and active-request tests.               |
| Core integration | User initialization precedes listen; the server registers as an owned resource; Core becomes ready after listen and closes HTTP first in rollback/shutdown. | Success, request, port-conflict rollback, repeated shutdown, and Phase 03 regression suites. |
| Errors           | Stable HTTP codes, preserved causes, safe fallback 500, optional request translation, and isolated observation hook.                                        | Startup, invalid-state, invalid-response, and handler-failure tests.                         |
| Isolation        | No mutable module-level state and no runtime dependency beyond internal Core/HTTP package links.                                                            | Multiple test instances, package audit, and packed consumer validation.                      |

## Startup sequence

1. Core validates and snapshots application configuration.
2. Core initializes internal providers and calls application initialization.
3. The Node integration registers `http:node-server` as a Core resource.
4. The adapter starts listening and records the resolved address.
5. Core transitions to `ready`.

If listen fails, Core closes the adapter and then disposes earlier resources in reverse order. The `ApplicationInitializationError` keeps `HttpServerStartupError` as its cause, which in turn retains the native Node error.

## Shutdown sequence

Core disposal reaches the HTTP resource first. `server.close()` refuses new connections and lets active responses finish. The Core shutdown deadline remains authoritative: when its signal aborts, the adapter force-closes remaining HTTP connections. Repeated or concurrent shutdown calls share one promise and never invoke server close twice.

## Request and response boundary

Requests expose method, URL, copied read-only headers, streaming body iteration, cancellation, and the Node `IncomingMessage` escape hatch. Handlers return a status, headers, and an optional string or byte body. Thrown handlers use a minimal safe 500 unless an explicit error handler returns another response.

The adapter does not parse bodies, match routes, compile middleware, expose controllers, or define application error disclosure. Those decisions remain in their assigned phases.

## Dependency and performance notes

`packages/http` has no runtime dependencies. `packages/node` declares workspace dependencies on Core and HTTP; the lockfile change records only those internal links. There is no Express, Fastify, logging, parsing, or other third-party runtime package.

The implementation avoids body buffering and retains Node stream backpressure. No throughput, latency, memory, or comparative engine claim is made because the benchmark environment and default-engine evaluation remain pending.

## Remaining limitations and unresolved decisions

- `HTTP-003`/`OPEN-003`: no default engine has been selected; the built-in Node adapter is the first official foundation, not benchmark evidence for a default.
- Router and middleware were intentionally deferred from this delivery and are now prototyped in the Phase 05 implementation.
- Response streams/files/redirect helpers, body parsing and limits, capability flags, request injection, and a complete shared adapter conformance package remain future expansion.
- Process signals and automatic process exit remain deferred Node platform work.
- Runtime server-failure policy after successful listen needs the later process/health architecture; Phase 04 exposes an observation hook.
- Minimum Node version, public package names, module compatibility policy, license, and numeric performance budgets remain pending owner decisions.

## Validation checklist

- [x] HTTP adapter creation and configuration
- [x] Successful startup and real requests
- [x] Dynamic ports and explicit host
- [x] Startup errors and port conflicts
- [x] Duplicate startup protection
- [x] Graceful, repeated, and startup-racing shutdown
- [x] Resource rollback and failure propagation
- [x] Core lifecycle integration
- [x] Phase 03 regression suite
- [x] Strict TypeScript and ESM package exports
- [x] Linked and packed consumer validation
- [x] Formatting, ESLint, workspace, and documentation audit
