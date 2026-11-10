# ADR-027: Phase 04 Node.js HTTP lifecycle integration

Status: Proposed architecture; provisionally implemented for Phase 04
Date: 2026-11-10
Requirements: `PKG-002`, `PKG-004`, `CORE-001`, `CORE-004`, `CORE-006`, `HTTP-001`, `HTTP-002`, `DEPLOY-003`, `TEST-002`

## Context

Node.js is the primary runtime and its built-in HTTP server provides a dependency-free adapter foundation. Core already coalesces concurrent initialization/shutdown, rolls back resources in reverse order, preserves startup causes, and enforces a bounded shutdown signal. Adding a competing server lifecycle or importing `node:http` into Core would duplicate those guarantees and reverse package dependencies.

The larger proposed Core state model includes `starting` and `running`, but those states are not yet part of the accepted Phase 03 implementation. Phase 04 must not fabricate them solely for one adapter.

## Decision

- Implement the built-in adapter in `packages/node`; `packages/http` remains free of Node.js imports and Core remains free of all HTTP imports.
- Make adapter construction side-effect free. `listen()` owns socket creation, coalesces concurrent/repeated compatible calls, and reports the operating-system-resolved TCP address.
- Give each adapter an isolated `idle -> starting -> listening -> closing -> closed` state path plus `failed`. Invalid transitions reject with typed HTTP errors.
- Convert pre-listen server errors, including `EADDRINUSE`, into `HttpServerStartupError` while retaining the native cause. A failed adapter can be closed idempotently to normalize cleanup.
- Map each `IncomingMessage` to the shared request contract and expose it as the typed `raw` Node escape hatch. Request abort/early response close aborts the request signal.
- Contain rejected handlers behind a safe 500 response. Optional error hooks can translate or observe failures and are isolated from transport correctness.
- Use `server.close()` for graceful shutdown. It stops accepting connections and waits for active responses; if Core's disposal signal aborts, call `closeAllConnections()` so the application deadline remains authoritative.
- Implement `createNodeHttpApplication()` by composing Core's public `initialize` callback and resource registration. Application setup runs first, the HTTP resource registers immediately before listen, and Core reaches `ready` only after listen succeeds. Reverse cleanup therefore closes HTTP before earlier application resources.

Process signal handlers, automatic exit, worker/process clustering, WebSockets/upgrades, routing, and middleware are not part of this decision.

## Consequences

Startup failures use Core's existing `ApplicationInitializationError` and rollback path; shutdown failures use its cleanup aggregation. Concurrent application initialize/shutdown behavior stays identical to Phase 03. There is no mutable global server state, so multiple adapters and applications can coexist in one process and in parallel tests.

The application still exposes the Phase 03 state names. In this composition, `ready` additionally guarantees that the HTTP server is listening. Adding distinct application `starting`/`running` states remains a future cross-adapter Core decision.

## Performance and reliability

The adapter uses Node's native server and streams without runtime dependencies. Request work is one wrapper object, a copied read-only header record, and one abort controller. No throughput or latency claim is made; representative engine comparison and framework-overhead baselines remain pending.

## Reversal

A future selected engine may live in its own adapter package and implement the same contract. Core composition must continue to register the transport as an owned resource, preserve startup causes, coalesce lifecycle operations, and close transport before dependent application resources.
