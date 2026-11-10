# ADR-026: Phase 04 HTTP contracts and configuration

Status: Proposed architecture; provisionally implemented for Phase 04
Date: 2026-11-10
Requirements: `ARCH-005`, `ARCH-006`, `HTTP-001` through `HTTP-008`, `RUNTIME-001`, `PERF-002`, `TEST-002`

## Context

Core can own resource lifetime without importing an HTTP engine. Phase 04 needs enough shared vocabulary for a real adapter and future router while the default-engine decision, router API, middleware pipeline, body parsing, and response normalization remain unresolved or assigned to later phases.

The foundation must expose useful request data without buffering bodies or requiring Node.js types in the protocol package. It must also make startup configuration and invalid lifecycle operations predictable.

## Decision

- Keep engine-neutral contracts, configuration resolution, and HTTP-owned errors in `packages/http` with no runtime dependencies.
- Model request bodies as `AsyncIterable<Uint8Array>` and cancellation as `AbortSignal`. Headers, method, and URL are read-only request fields.
- Use a small returned-response shape containing status, headers, and an optional string or byte body. Response streams, files, redirects, cookies, and no-content helpers remain future normalization work.
- Define an adapter contract for immutable configuration, resolved address, observable adapter state, asynchronous `listen()`, and asynchronous `close(signal?)`.
- Default to `127.0.0.1:3000`. Loopback avoids accidental network exposure; explicit host configuration is required for external binding. Port `0` is valid for deterministic test allocation.
- Use stable `ROVIX_HTTP_*` error codes for invalid configuration, invalid state, startup, shutdown, and invalid responses. Startup and shutdown wrappers retain the original cause.

This record implements an adapter foundation; it does not select the project-wide default HTTP engine. `HTTP-003` and `OPEN-003` remain `PENDING` until the required comparison evidence and owner decision exist.

## Consequences

Adapters can be implemented without modifying Core, and router/middleware work can depend on a small protocol surface. Request bodies retain native backpressure because the foundation does not pre-read them. Each request still requires the minimal request object and abort controller needed to provide typed cancellation.

The initial response surface is intentionally incomplete. Applications needing a Node-specific capability can use the adapter escape hatch, but portable routing APIs must wait for accepted normalization contracts rather than infer Node behavior.

## Performance and reliability

Configuration validation runs once when an adapter is created. No route lookup, middleware composition, body buffering, reflection, or global registry is introduced. No performance improvement or numeric overhead claim is made without benchmarks.

## Reversal

Future contracts may add capability flags and response variants. They must preserve transport-neutral request fields, streaming request consumption, cancellation, stable lifecycle errors, and the inward dependency direction.
