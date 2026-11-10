# Architecture Overview

Status: Phase 01 proposal  
Authority: ROVIXJS_MASTER_SPEC.md  
Related requirements: ARCH-001 through ARCH-012, CORE-001 through CORE-010

## Purpose

RovixJS is a Node.js-first backend framework organized around application features, not framework-shaped Controller/Service/Module layers. It combines a small mandatory runtime with official optional packages and external adapters. The architecture must make a small service simple without preventing a large system from defining explicit boundaries, policies, and operational behavior.

## Logical layers

1. Application layer: user features, handlers, domain logic, configuration, policies, and composition.
2. Framework orchestration: lifecycle, feature graph, provider graph, configuration, hooks, errors, and diagnostics.
3. Protocol layer: HTTP request/reply contracts, router, middleware pipeline, schema hooks, and request context.
4. Capability packages: validation, security, auth, logging, databases, cache, sessions, uploads, jobs, mail, health, and observability.
5. Platform adapters: selected HTTP engine, ORM, queue, cache, mail, telemetry, and deployment environment.

Dependencies point down toward contracts. Framework core never imports an HTTP engine, ORM, provider SDK, queue client, or the CLI. Adapters translate external APIs into RovixJS contracts.

## Request path

At build/startup time, RovixJS loads the configuration, registers features, compiles the provider graph, resolves the production manifest or development discovery output, validates routes, compiles middleware chains, initializes providers, and binds routes through the selected HTTP adapter.

At request time, the engine adapter creates one minimal context, matches a precompiled route, runs the compiled middleware/handler chain, serializes the response, and records completion. Validation, auth, logging, tracing, and other optional work is present only when configured. Unhandled failures flow to one error boundary.

This split intentionally spends work during startup to remove discovery, graph traversal, schema compilation, and middleware composition from the hot path.

## Application lifecycle

The proposed lifecycle is:

created → configured → initialized → ready → starting → running → stopping → stopped

Any stage may transition to failed. Cleanup is idempotent and runs in reverse initialization order. Readiness is not advertised before all required providers and adapters are ready. On shutdown, readiness becomes false before the server drains.

Phase 03 provisionally implements the smaller pre-HTTP subset `created → initializing → ready → shuttingDown → stopped`, with fatal paths entering `failed`. The additional states above remain proposals until feature compilation and HTTP listen behavior make them observable. The implementation decision and transition diagram are recorded in ADR-023 and core-design.md.

Phase 04 composes HTTP listen and close inside that existing lifecycle rather than adding adapter-owned application states. For a Node HTTP application, `ready` now guarantees that the server is listening. The server is a Core-owned resource, so shutdown and startup rollback close it before earlier application resources. Distinct application `starting` and `running` states remain proposals requiring a cross-adapter Core decision.

The detailed state machine and failure semantics are in core-design.md.

## Feature model

A feature is a plain definition with:

- a stable name;
- providers and exported tokens;
- routes and scoped middleware;
- configuration schema/defaults;
- lifecycle hooks;
- explicit feature dependencies;
- optional diagnostics metadata.

Automatic discovery finds conventional feature entry points in development. Manual registration can add, remove, configure, or explicitly replace defaults. Production consumes a generated manifest; it does not scan the filesystem.

Feature boundaries are visibility boundaries. A provider is private unless the feature exports its token. This prevents a large application from becoming an accidental global service locator.

## Dependency injection model

The container automatically resolves a validated provider graph. It does not rely on mandatory decorators or TypeScript runtime type metadata. Provider definitions or generated metadata identify constructor dependencies explicitly, and the container performs recursive resolution, scope checking, cycle detection, caching, and disposal.

Application singleton and transient are baseline scopes. Request scope is opt-in because it adds per-request lookup and allocation. Handlers should prefer the request context for request data rather than injecting many request-scoped wrappers.

## HTTP integration

The core is engine-independent through a deliberately narrow adapter. The adapter owns engine-specific binding and raw objects; RovixJS owns route metadata, middleware semantics, error policy, lifecycle integration, and diagnostics. Optional capabilities can test adapter capability flags rather than assume every engine behaves identically.

The provisionally implemented Phase 04 foundation places transport-neutral request, response, configuration, address, lifecycle, and error contracts in `packages/http`. The first adapter is in `packages/node` and uses only `node:http`. It exposes streaming request bodies and cancellation, returns simple status/header/string-or-byte responses, retains native startup causes, coalesces compatible lifecycle calls, and drains active responses during close.

Core does not import either package. `createNodeHttpApplication()` uses Core's public initialization/resource boundary: application setup completes, the server resource registers, listen succeeds, and only then does Core become ready. This preserves one lifecycle and reverse cleanup order.

Phase 05 adds generic middleware composition to HTTP and a manual matcher/dispatcher to Router. Router depends on HTTP contracts and exposes an ordinary `HttpHandler`; Node and Core therefore remain unchanged and unaware of routing internals. Routes and middleware compile when the router is created, before the adapter accepts requests.

The default engine remains PENDING until Phase 04 evidence covers throughput, tail latency, memory, streaming, abort behavior, WebSockets, ecosystem compatibility, maintenance health, and security history.

## Development and production

| Concern | Development | Production |
| --- | --- | --- |
| Features/routes | Filesystem discovery with diagnostics | Versioned generated manifest |
| Restart | Incremental compile and process restart | Immutable built artifact |
| Errors | Rich stack/source context | Sanitized response, structured private log |
| Logging | Optional human-readable transport | Structured Pino output |
| Source maps | Local and enabled | External/restricted artifact where needed |
| Config | Helpful source diagnostics | Strict validation and secret redaction |
| Optimization | Fast feedback | Deterministic output and startup |

Server hot module replacement is not a baseline promise. Restarting a process is more predictable for module state, open resources, and lifecycle hooks.

## Capability classification

Mandatory core covers lifecycle, feature/provider orchestration, configuration/error contracts, HTTP/router/middleware contracts and the request path. Official optional modules cover commonly needed capabilities that RovixJS can support consistently. External adapters isolate vendor SDKs and infrastructure products.

Optional does not mean second-class. Each official optional package must have typed configuration, lifecycle integration, diagnostics, contract tests, and generator support where relevant.

## Scalability model

RovixJS scales vertically through efficient hot paths and optional Worker Threads for CPU work. It scales horizontally through stateless application processes and shared external state. Multi-process helpers may coordinate workers, but correctness cannot rely on process-local sessions, rate counters, caches, schedules, locks, or queues.

Enterprise scale comes from explicit feature visibility, configuration ownership, stable contracts, observability hooks, and independent adapters—not from additional framework layers.

## Security boundaries

The trust boundaries are network input, deserialized request data, authentication output, authorization decisions, database/command/template sinks, file paths/uploads, configuration/secrets, adapter boundaries, and generated/public errors. Defaults constrain those boundaries while escape hatches are explicit.

RovixJS can mitigate application-layer resource exhaustion. Volumetric and network-level DDoS mitigation remains the responsibility of edge and infrastructure systems.

## Architectural identity

RovixJS uses conventional terms: application, feature, provider, route, middleware, context, adapter, configuration, and hook. It avoids controller/module ceremony, inheritance-based extension, and decorators as a universal mechanism. APIs are function-first; classes are used for stateful providers, strategies, and resources when they improve clarity.

## Approval note

All designs in this document are proposals unless the master specification marks the corresponding requirement CONFIRMED. No implementation is authorized by this overview.
