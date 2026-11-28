# RovixJS Architecture

Status: Canonical architecture summary through Phase 05

Last verified: 2026-11-11

Authority: `ROVIXJS_MASTER_SPEC.md` defines requirement status; `docs/architecture/DECISIONS.md` and linked ADRs define decision status.

> [!NOTE]
> **Documentation Classification (`Historical` Snapshot through Phase 05)**: This document preserves the canonical architecture summary verified through Phase 05 (`core`, `http`, `router`, `node`). Later shipped phases (`validation`, `security`, `database`, `db-drizzle`, `db-prisma`, `db-mongoose`, `logger-pino`, `observability`, `cli`, `create-rovixjs`, plus automatic `HEAD`/`OPTIONS`/`405` negotiation and Phase 06 DI/features) are **`Current`** per [`PROJECT_STATUS.md`](../../PROJECT_STATUS.md), [`DECISIONS.md`](./DECISIONS.md) (`ADR-029`–`ADR-036`), and the [`docs/guides/`](../guides/) manuals. File-based routing syntax (`ROUTE-010`) and the production route-manifest compiler (`OPEN-004`) remain **`Owner Review Required`** / unimplemented.

## Purpose and identity

RovixJS is a Node.js-first, TypeScript-first backend framework designed for production security, performance, low memory overhead, developer experience, scalability, maintainability, and reliability. JavaScript remains a supported authoring target, but Node.js behavior and performance take precedence over theoretical runtime portability.

Applications are organized by product or domain feature, not by NestJS-style Controller/Service/Module layers. APIs are function-first and use classes where state, lifecycle, constructor injection, or substitutability adds clarity. Mandatory decorators, runtime type reflection, excessive inheritance, and framework-shaped boilerplate are outside the approved identity.

The mandatory runtime stays small. Dependency-heavy capabilities are optional RovixJS packages or replaceable external adapters. Automatic conventions must retain explicit manual control.

## Source-of-truth boundaries

- The master specification records confirmed, proposed, pending, and deferred requirements. Implementation does not change those statuses.
- The decision index and ADRs record approval and rationale. Historical ADRs are never silently rewritten.
- This document summarizes the architecture and current implementation; it does not approve pending APIs.
- `PROJECT_STATUS.md` records what is implemented and verified now.
- `ROADMAP.md` records phase order, dependencies, completed deliveries, and future work.
- Source code and tests are the final evidence for runtime behavior. Previous agent conversations are not authoritative.

## Architectural principles

1. Keep Core independent. It owns application lifecycle, immutable configuration, resource ownership, base errors, and the current private provider foundation, but no HTTP engine, router, ORM, queue, logger SDK, or CLI implementation.
2. Depend inward on small contracts. Integrations translate platform or vendor APIs into RovixJS contracts; contracts do not depend on integrations.
3. Preserve transport neutrality. Shared HTTP requests, responses, handlers, middleware, and Router behavior contain no `node:http` types. Native escape hatches live in adapters.
4. Precompute before serving. Provider graphs, route tries, conflicts, and middleware chains compile at startup rather than on the request hot path.
5. Isolate applications. Mutable lifecycle, configuration, provider, resource, router, and server state belongs to an application or adapter instance, never a global container.
6. Prefer explicit, reversible APIs. Private `0.0.0` prototypes provide usage evidence but are not public stability commitments.
7. Use secure, bounded defaults. Validate at trust boundaries, preserve error causes privately, redact secrets, bound cleanup, retain stream backpressure, and never claim to solve infrastructure-level DDoS.
8. Add packages only for a real optional dependency, installation, platform, security, compatibility, or release-cadence boundary.

## Current monorepo and dependency direction

| Package           | Current responsibility                                                                                                                               | Runtime dependencies |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| `packages/core`   | Application lifecycle, validated immutable configuration, safe errors/diagnostics, structured logger boundary, resources, and private provider graph | None                 |
| `packages/http`   | Transport-neutral request/response/handler contracts, middleware composition, server configuration, adapter lifecycle contracts, and HTTP errors     | None                 |
| `packages/router` | Phase 05 manual route registration, validation, method tries, request-target parsing, matching, metadata, and precompiled dispatch                   | `http`               |
| `packages/node`   | Dependency-free `node:http` adapter and composition with Core lifecycle/resource ownership                                                           | `core`, `http`       |

The enforced direction is:

```text
router ---> http <--- node ---> core
```

There is deliberately no `node -> router` edge. A router exposes an ordinary `HttpHandler`, so the Node adapter remains unaware of routing. Core imports none of HTTP, Router, Node, or optional packages.

All current packages are private `@rovixjs-internal/*` packages at `0.0.0`. Those names, versions, ESM-only output, and the tested CI Node versions are workspace evidence, not final publication, compatibility, or support decisions.

## Runtime lifecycle

Phase 03 implements the observable application state machine:

```text
created -> initializing -> ready -> shuttingDown -> stopped
                  |                         |
                  +-------> failed <-------+
                               |
                               +-> shuttingDown
```

Initialization validates and snapshots configuration, compiles and initializes the private provider graph in stable topological order, runs the application initializer, and records owned resources. Failure preserves the original cause and rolls resources back in reverse order. Shutdown is idempotent/coalesced, attempts every resource exactly once in reverse order, and uses one overall deadline with cooperative abort.

Phase 04 composes the HTTP server inside that lifecycle. The Node server registers after application resources and begins listening before Core reaches `ready`; reverse disposal therefore stops HTTP before dependencies used by handlers. Distinct application `starting` and `running` states remain proposals rather than adapter-specific additions.

## HTTP and request path

`packages/http` defines a small transport-neutral request with method, URL, read-only headers, streaming `AsyncIterable<Uint8Array>` body, and cancellation signal. The current response supports a status code, headers, and an optional string or byte body. Body parsing, response streams/files, redirects, cookies, and expanded normalization are deferred.

`packages/node` maps `IncomingMessage` into that contract and exposes the native request only through the typed Node escape hatch. Construction is side-effect free. `listen()` and `close()` coalesce compatible calls, startup errors retain native causes, handler failures remain behind a safe 500 boundary by default, and graceful close drains active responses until Core's deadline forces connections closed.

The Phase 05 request path is:

```text
node:http -> Node request adapter -> router target parsing/match
          -> compiled application/group/route middleware -> handler
          -> transport-neutral response -> Node response writer
```

Unhandled request failures reach the adapter error boundary. Later centralized application error exposure must preserve this single-boundary model rather than add competing error pipelines.

## Routing and middleware

Phase 05 implements a transport-neutral manual router:

- method-specific precompiled tries;
- static segments before dynamic `:parameter` segments before terminal `*catchAll` segments;
- root, nested group, multi-method, and catch-all routes;
- structural conflict and duplicate identifier validation at construction;
- uppercase registered methods with exact incoming method matching;
- normalized duplicate separators and configurable strict/ignored trailing slashes;
- once-decoded, frozen, null-prototype parameter records;
- rejection of malformed encoding, encoded separators/control characters, fragments, and unsafe absolute targets;
- fixed safe 400/404 defaults with a customizable not-found handler;
- application, nested group, and route middleware compiled once in outer-to-inner order;
- short-circuiting, reverse unwind, ordinary error propagation/recovery, and guarded `next()` calls.

There is no implicit HEAD fallback, automatic OPTIONS, 405 negotiation, redirect policy, optional/constrained parameters, filesystem discovery, or production manifest compiler yet.

The private function signatures remain a usability prototype. `ROUTE-010` gates final file-based/public manual routing syntax. `OPEN-004` gates the production route-manifest syntax and schema. Neither may be finalized or implemented without owner approval.

## Feature and dependency-injection direction

Feature-oriented application architecture, constructor-based automatic DI, and hybrid automatic/manual registration are approved product requirements. The intended model uses explicit tokens or generated metadata rather than mandatory decorators, with defaults that applications can explicitly configure, disable, append, or override.

Only a package-private application-singleton provider graph exists today. It proves explicit value/factory/class/alias forms, missing/cycle diagnostics, stable compilation, construction, caching, initialization, and reverse disposal. Public provider forms, scopes, request scope, feature definitions, visibility/exports, overrides, discovery, and concise dependency metadata remain Phase 06 decisions and must not be inferred from the private implementation.

## Optional capability direction

The approved product direction includes optional, fully integrated capabilities without adding them to mandatory Core:

- an official Pino logging integration behind replaceable logger contracts;
- built-in validation support plus external validation adapters;
- centralized and customizable error handling with safe production exposure;
- developer-selected database adapters, including complete Prisma and Drizzle integrations rather than a universal query facade;
- security, authentication, authorization, cache, sessions, uploads, WebSockets, jobs, scheduling, mail, OpenAPI, health, observability, i18n, and worker capabilities as justified vertical slices;
- official testing support and adapter conformance suites;
- an official interactive and non-interactive `npx` CLI that generates, installs, configures, verifies, and documents a complete selected stack, including database dependencies, environment configuration, connection, and migration workflow.

None of these unimplemented capabilities should be represented by empty package shells or documentation claims of delivery.

## Security and performance constraints

- Treat network input, decoded route data, configuration/secrets, adapter boundaries, authentication/authorization output, files/uploads, and public errors as trust boundaries.
- Keep authentication and authorization separate; authorization denies by default.
- Apply byte/count/time/concurrency limits at the appropriate layers and retain streaming/backpressure.
- Use null-prototype or equivalently safe records for attacker-controlled keys and reject prototype-pollution keys in configuration.
- Never place secrets or arbitrary causes in structured public diagnostics, generated examples, manifests, logs, or client responses.
- Keep application-layer abuse controls distinct from CDN/WAF/load-balancer/provider DDoS controls.
- Measure throughput, latency distributions, event-loop delay, memory, startup, and shutdown before making numeric claims. No performance budget is approved yet.
- Avoid runtime reflection, repeated graph traversal, request-time discovery, sorting, and middleware rebuilding.

## Build, test, and release boundaries

The repository uses a pinned pnpm workspace, strict TypeScript project references, native ESM output, explicit package export maps, type-aware ESLint, Prettier, Vitest with V8 coverage, linked and packed consumer tests, and Changesets configured with private publication disabled.

Public package names, license, minimum Node.js support, ESM/CommonJS policy, exact coverage gates, benchmark hardware/budgets, release authority, and first public version remain unresolved. No package has been published.

## Canonical detailed references

- Core lifecycle and provider design: `docs/architecture/core-design.md`
- Package boundaries: `docs/architecture/package-structure.md`
- Dependency and DI direction: `docs/architecture/dependency-management.md`
- Routing: `docs/architecture/routing-design.md`
- Security: `docs/architecture/security.md`
- Performance: `docs/architecture/performance.md`
- Testing: `docs/architecture/testing.md`
- Build/toolchain: `docs/architecture/build-system.md`
- CLI/generator: `docs/architecture/cli.md`
- Phase delivery evidence: `docs/development/`
