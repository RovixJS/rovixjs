# Architecture Decision Records

Status: Canonical decision index through Phase 10 (Website Integration Readiness)

Created: 2026-11-09

Last verified: 2026-12-05

Authority: proposals require explicit project-owner acceptance

This file indexes both the original Phase 01 decision records below and the later per-file ADRs. The wording of historical decisions remains part of the record. Implementation is evidence only: it does not promote a proposed, pending, or partially accepted decision.

## Decision index

| ADR     | Decision                                                                  | Current status                                              | Record                                                                        |
| ------- | ------------------------------------------------------------------------- | ----------------------------------------------------------- | ----------------------------------------------------------------------------- |
| ADR-001 | Feature-based, hybrid application architecture                            | Accepted                                                    | [Record](#adr-001-feature-based-hybrid-application-architecture)              |
| ADR-002 | Lightweight core with optional capabilities                               | Accepted in principle; package map proposed                 | [Record](#adr-002-lightweight-core-with-optional-capabilities)                |
| ADR-003 | Contract-based HTTP engine integration                                    | Proposed                                                    | [Record](#adr-003-contract-based-http-engine-integration)                     |
| ADR-004 | Default HTTP engine                                                       | Pending                                                     | [Record](#adr-004-default-http-engine)                                        |
| ADR-005 | Development discovery and production manifests                            | Accepted in principle; schema proposed                      | [Record](#adr-005-development-discovery-and-production-manifests)             |
| ADR-006 | Constructor DI without mandatory reflection/decorators                    | Accepted (ADR-029)                                          | [Record](#adr-006-constructor-di-without-mandatory-reflectiondecorators)      |
| ADR-007 | Feature visibility boundaries                                             | Accepted (ADR-029)                                          | [Record](#adr-007-feature-visibility-boundaries)                              |
| ADR-008 | Immutable validated configuration                                         | Proposed                                                    | [Record](#adr-008-immutable-validated-configuration)                          |
| ADR-009 | Compile routing and middleware before serving                             | Route precedence accepted; remainder proposed               | [Record](#adr-009-compile-routing-and-middleware-before-serving)              |
| ADR-010 | Centralized safe error boundary                                           | Accepted (ADR-030)                                          | [Record](#adr-010-centralized-safe-error-boundary)                            |
| ADR-011 | pnpm workspace and minimal orchestration                                  | Proposed; provisionally implemented                         | [Record](#adr-011-pnpm-workspace-and-minimal-orchestration)                   |
| ADR-012 | tsc-authoritative, selective esbuild toolchain                            | Proposed; provisionally implemented where applicable        | [Record](#adr-012-tsc-authoritative-selective-esbuild-toolchain)              |
| ADR-013 | ESM-primary distribution                                                  | ESM proposed/implemented privately; CommonJS level pending  | [Record](#adr-013-esm-primary-distribution)                                   |
| ADR-014 | Vitest plus real-process/package tests                                    | Proposed; provisionally implemented                         | [Record](#adr-014-vitest-plus-real-processpackage-tests)                      |
| ADR-015 | Transactional CLI generation                                              | Proposed                                                    | [Record](#adr-015-transactional-cli-generation)                               |
| ADR-016 | Pino as official logging integration                                      | Accepted                                                    | [Record](#adr-016-pino-as-official-logging-integration)                       |
| ADR-017 | ORM-specific adapters, no universal query facade                          | Prisma/Drizzle adapters accepted; facade rejection proposed | [Record](#adr-017-orm-specific-adapters-no-universal-query-facade)            |
| ADR-018 | Performance evidence and stable gates                                     | Proposed                                                    | [Record](#adr-018-performance-evidence-and-stable-gates)                      |
| ADR-019 | Separate application-layer and infrastructure DDoS claims                 | Accepted                                                    | [Record](#adr-019-separate-application-layer-and-infrastructure-ddos-claims)  |
| ADR-020 | Release only after explicit gates                                         | Proposed                                                    | [Record](#adr-020-release-only-after-explicit-gates)                          |
| ADR-021 | Phase 02 toolchain baseline                                               | Proposed architecture; provisionally implemented            | [ADR file](./adr/adr-021-phase-02-toolchain-baseline.md)                      |
| ADR-022 | Initial workspace package boundaries                                      | Proposed architecture; provisionally implemented            | [ADR file](./adr/adr-022-initial-workspace-package-boundaries.md)             |
| ADR-023 | Phase 03 lifecycle transaction and resource ownership                     | Proposed architecture; provisionally implemented            | [ADR file](./adr/adr-023-phase-03-lifecycle-and-resources.md)                 |
| ADR-024 | Phase 03 configuration and diagnostic safety                              | Proposed architecture; provisionally implemented            | [ADR file](./adr/adr-024-phase-03-configuration-and-diagnostics.md)           |
| ADR-025 | Phase 03 internal provider graph                                          | Proposed architecture; provisionally implemented            | [ADR file](./adr/adr-025-phase-03-internal-provider-graph.md)                 |
| ADR-026 | Phase 04 HTTP contracts and configuration                                 | Proposed architecture; provisionally implemented            | [ADR file](./adr/adr-026-phase-04-http-contracts.md)                          |
| ADR-027 | Phase 04 Node.js HTTP lifecycle integration                               | Proposed architecture; provisionally implemented            | [ADR file](./adr/adr-027-phase-04-node-http-lifecycle.md)                     |
| ADR-028 | Phase 05 manual routing and middleware engine                             | Proposed architecture; provisionally implemented            | [ADR file](./adr/adr-028-phase-05-routing-middleware.md)                      |
| ADR-029 | Phase 06 DI and feature system                                            | Accepted                                                    | [ADR file](./adr/adr-029-phase-06-di-feature-system.md)                       |
| ADR-030 | Phase 07 security, validation, and error hardening                        | Accepted                                                    | [ADR file](./adr/adr-030-phase-07-security-validation-errors.md)              |
| ADR-031 | Phase 08 database integration architecture                                | Accepted (ADR-031, Phases 08.0–08.4)                        | [ADR file](./adr/adr-031-phase-08-database-integration-architecture.md)       |
| ADR-032 | Phase 09 CLI architecture and project generator                           | Accepted; initializer identity superseded by ADR-039        | [ADR file](./adr/adr-032-phase-09-cli-architecture.md)                        |
| ADR-033 | Phase 06 Controller and Application API Foundation                        | Accepted                                                    | [ADR file](./adr/adr-033-phase-06-controller-application-api.md)              |
| ADR-034 | Phase 07 Request Body & Data Parsing Foundation                           | Accepted                                                    | [ADR file](./adr/adr-034-phase-07-request-body-parsing.md)                    |
| ADR-035 | Phase 08 Observability, Distributed Tracing & Metrics                     | Accepted                                                    | [ADR file](./adr/adr-035-phase-08-observability.md)                           |
| ADR-036 | Phase 09 CLI & Starter Modernization & Integration                        | Accepted                                                    | [ADR file](./adr/adr-036-phase-09-cli-starter-generator-modernization.md)     |
| ADR-037 | Phase 12 VS Code Extension and CLI JSON Protocol                          | Proposed                                                    | [ADR file](./adr/adr-037-phase-12-vscode-extension-cli-protocol.md)           |
| ADR-038 | Official CLI Application Startup and Build (`rovix start`, `rovix build`) | Accepted                                                    | [ADR file](./adr/adr-038-official-cli-application-startup-and-build.md)       |
| ADR-039 | Official `rovixjs` initializer package identity                           | Accepted                                                    | [ADR file](./adr/adr-039-rovixjs-initializer-package-name.md)                 |
| ADR-040 | Minimal DX composition, end-to-end type safety, and production hardening  | Accepted                                                    | [ADR file](./adr/adr-040-minimal-dx-type-safety-evolution.md)                 |
| ADR-041 | Phase 14 authentication and authorization ecosystem                       | Accepted                                                    | [ADR file](./adr/adr-041-phase-14-authentication-authorization.md)            |
| ADR-042 | Phase 15 distributed storage, cache, and observability ecosystem          | Accepted                                                    | [ADR file](./adr/adr-042-phase-15-distributed-storage-cache-observability.md) |
| ADR-043 | Phase 16 background jobs, queues, scheduler, and real-time streaming      | Accepted                                                    | [ADR file](./adr/adr-043-phase-16-jobs-queues-scheduler-streaming.md)         |
| ADR-044 | Phase 17 production infrastructure verification & WebSocket architecture  | Accepted                                                    | [ADR file](./adr/adr-044-phase-17-websocket-architecture.md)                  |

## Active owner gates

| ID          | Status               | Decision required                                                          | Related record            |
| ----------- | -------------------- | -------------------------------------------------------------------------- | ------------------------- |
| `ROUTE-010` | Pending              | Final file-based routing and public manual-routing syntax                  | ADR-005, ADR-009, ADR-028 |
| `OPEN-001`  | Pending              | Minimum supported Node.js version and support duration                     | ADR-012/013               |
| `OPEN-002`  | Pending              | ESM-only or tested dual ESM/CommonJS publication                           | ADR-013                   |
| `OPEN-003`  | Pending              | Default HTTP engine and whether another official adapter ships before 1.0  | ADR-003/004               |
| `OPEN-004`  | Pending              | Production route-manifest syntax and schema                                | ADR-005/009/028           |
| `OPEN-005`  | Accepted             | Concise non-decorator dependency metadata syntax via ADR-029               | ADR-006, ADR-029          |
| `OPEN-006`  | Pending              | npm identity, license, governance, release authority, and security contact | ADR-020                   |
| `OPEN-007`  | Pending              | Initial auth, queue, cache, session, and deployment targets                | Master specification      |
| `OPEN-008`  | Pending              | Numeric performance budgets and stable benchmark environment               | ADR-018                   |
| `OPEN-009`  | Accepted via ADR-032 | CLI defaults for package manager, database, tests, and starter features    | ADR-015, ADR-032          |
| `OPEN-010`  | Pending              | Supported OS and additional-runtime compatibility matrix                   | ADR-012/013/014           |

`ROUTE-010` and `OPEN-004` are hard gates for the deferred Phase 05 file discovery and production manifest work. No agent may infer or finalize them from the private router prototype. Other proposed and partially accepted entries above likewise require owner approval before their unresolved portion becomes architecture.

## ADR status model

- Accepted: explicitly confirmed by the project owner or founding specification.
- Proposed: recommended in Phase 01 but not yet approved.
- Pending: evidence or owner choice is missing.
- Superseded: replaced by a later ADR, with a link.
- Rejected: considered and intentionally not selected.

These ADRs record architectural decisions, not implementation completion. Significant accepted ADRs may move into individual docs/adr files as the project grows; this registry remains the index.

## ADR-001: Feature-based, hybrid application architecture

Status: Accepted  
Requirements: ARCH-001, ARCH-002, VISION-009, VISION-010

### Context

RovixJS needs a simple mental model that scales without reproducing controller/service/module ceremony or imposing one programming paradigm.

### Decision

Organize applications by product/domain features. Prefer functions for handlers, middleware, factories, configuration, and composition. Use classes where state, lifecycle, strategy substitution, or constructor injection makes them clearer. Avoid mandatory decorators and inheritance.

### Consequences

Features become ownership/visibility boundaries. Documentation must show both functional and class-based providers without creating parallel architectures. Tooling discovers explicit feature/route definitions rather than class naming patterns.

## ADR-002: Lightweight core with optional capabilities

Status: Accepted in principle; package map Proposed  
Requirements: ARCH-005, PKG-001 through PKG-034

### Context

The ecosystem needs many production capabilities, but forcing their dependencies into every application would hurt install size, startup, security surface, and maintenance.

### Decision

Keep lifecycle, feature/provider orchestration, configuration/error contracts, and request/routing foundations in the mandatory runtime. Ship dependency-heavy capabilities as official optional packages or vendor adapters.

### Consequences

Optional packages require excellent integration and conformance suites. A package-boundary rule prevents fragmentation. Exact logical packages may consolidate before implementation.

## ADR-003: Contract-based HTTP engine integration

Status: Proposed  
Requirements: HTTP-001 through HTTP-003

### Context

RovixJS needs performance and ecosystem compatibility without locking architecture to one engine or paying for a lowest-common-denominator abstraction.

### Decision

Define a narrow HTTP adapter covering lifecycle, route binding, request/reply, errors, and declared capability flags. Expose a raw adapter escape hatch. Keep engine packages outside core.

### Alternatives

- Hard-code one engine: simpler but blocks meaningful replacement and couples lifecycle/routing.
- Model every possible engine feature in core: portable but creates abstraction tax and complexity.

### Consequences

Contract tests and capability negotiation are mandatory. Some features may be engine-specific. Framework overhead must be benchmarked.

## ADR-004: Default HTTP engine

Status: Pending  
Requirements: HTTP-003, OPEN-003

### Context

Engine choice affects latency, ecosystem compatibility, streaming, WebSockets, plugins, maintenance, and adapter complexity.

### Decision needed

Run representative Phase 04 evaluations against the adapter prototype. Compare throughput, p99, memory, startup, abort/streaming/backpressure, security history, Node feature alignment, TypeScript quality, and project health.

No engine is selected in Phase 01.

## ADR-005: Development discovery and production manifests

Status: Accepted in principle; schema Proposed  
Requirements: ARCH-008, FEATURE-003, ROUTE-003, ROUTE-005

### Context

Filesystem discovery improves DX but makes cold starts, bundling, deployment, ordering, and diagnostics less predictable.

### Decision

Discover conventional feature/route files in development. Generate a deterministic, versioned, validated manifest for production. Both normalize into the same internal definitions.

### Consequences

Builds gain a required generation/validation step. Manifest schema compatibility and atomic development rebuilds need tests. Production avoids runtime scanning.

## ADR-006: Constructor DI without mandatory reflection/decorators

Status: Accepted (via ADR-029)
Requirements: DI-001 through DI-007

### Context

Automatic dependency resolution is confirmed. TypeScript interface types do not exist at runtime, and emitted decorator metadata conflicts with the light, hybrid identity.

### Decision

Resolve a provider graph automatically after explicit or generated dependency metadata is registered. Support class, symbol/typed, and value tokens. Do not require decorators or emitDecoratorMetadata.

### Consequences

Metadata is reliable across JS/TS and builds but may be verbose. Phase 06 must prototype helper/static/generated syntaxes before freezing the API.

## ADR-007: Feature visibility boundaries

Status: Accepted (via ADR-029)
Requirements: FEATURE-002, FEATURE-004, FEATURE-005

### Decision

Providers are private to their feature unless explicitly exported. Features declare dependencies to consume exports. Manual overrides name append/configure/disable/replace actions.

### Consequences

Large systems avoid an implicit global service locator. Small systems need concise helpers and good diagnostics so boundaries do not feel ceremonial.

## ADR-008: Immutable validated configuration

Status: Proposed  
Requirements: CONFIG-002 through CONFIG-005

### Decision

Merge deterministic sources, validate before provider initialization, redact schema-marked secrets, and expose an immutable snapshot. Reload only explicitly reloadable keys with consumer support.

### Consequences

Startup catches misconfiguration early. Most changes require restart, favoring operational predictability over magical live mutation.

## ADR-009: Compile routing and middleware before serving

Status: Proposed; route precedence Accepted  
Requirements: ROUTE-002, ROUTE-005 through ROUTE-009, MW-002 through MW-004

### Decision

Normalize all routes, reject conflicts, compile specificity and middleware chains at manifest/startup time, and keep registration order out of matching semantics. Static beats dynamic, which beats catch-all.

### Consequences

Startup does more work and errors earlier. The hot path avoids sorting/composition. Manual and file routes behave identically.

## ADR-010: Centralized safe error boundary

Status: Accepted in principle; shape Proposed  
Requirements: CORE-007, CORE-008, ERROR-001 through ERROR-004

### Decision

Use stable error/diagnostic codes with causes and an exposure policy rather than a deep inheritance tree. Unhandled request failures reach one boundary. Production responses are sanitized and correlated; private logs remain redacted.

### Consequences

Packages need code namespaces and documentation. Committed/streaming responses require transport-aware failure handling.

## ADR-011: pnpm workspace and minimal orchestration

Status: Proposed  
Requirements: BUILD-001

### Decision

Use pnpm workspaces, filtering, one lockfile, and TypeScript project references. Add a task/cache orchestrator only after CI measurements justify it.

### Alternatives

npm/yarn workspaces are viable; Nx/Turborepo can add caching/graph scheduling. They are not rejected permanently.

### Consequences

Phase 02 begins with fewer tools. Strict linking and packed consumer tests help find undeclared dependencies.

## ADR-012: tsc-authoritative, selective esbuild toolchain

Status: Proposed  
Requirements: BUILD-002, BUILD-003, BUILD-006 through BUILD-010

### Decision

tsc owns type checking and declarations. Ordinary libraries are unbundled. esbuild is used for CLI or deploy artifacts where bundling has evidence. Babel, Webpack, Rollup, tsup, and SWC are not default tools; Vite is for web surfaces.

### Consequences

The build stays understandable and close to Node semantics. Additional format/bundle needs may require revisiting the decision through evidence and ADR.

## ADR-013: ESM-primary distribution

Status: Proposed; CommonJS level Pending  
Requirements: BUILD-004, BUILD-005, OPEN-002

### Decision

Use explicit ESM as the primary authored/distributed format. Promise a CommonJS facade or dual package only after consumer and identity tests prove equivalent behavior.

### Consequences

Modern consumers get native semantics. Some CommonJS users may need dynamic import unless a tested compatibility build is approved. The placeholder CommonJS manifest is not authoritative.

## ADR-014: Vitest plus real-process/package tests

Status: Proposed  
Requirements: BUILD-012, TEST-001 through TEST-007

### Decision

Use Vitest for normal suites and focused benchmarks. Validate Node module behavior, packaged artifacts, processes, signals, sockets, and generated applications through real child-process/consumer tests.

### Consequences

Fast feedback and realistic compatibility both exist, at the cost of a slower layered CI matrix.

## ADR-015: Transactional CLI generation

Status: Proposed  
Requirements: CLI-005 through CLI-009

### Decision

Convert prompts/flags/JSON into a validated project plan, render in staging, install/setup, verify, then commit to the destination. Share the machine-readable plan/protocol with the VS Code extension.

### Consequences

Generation is recoverable and testable. Template modules need versions and conflict metadata. The CLI cannot be a thin unverified file copier.

## ADR-016: Pino as official logging integration

Status: Accepted  
Requirements: LOG-001, LOG-002

### Decision

Provide an official Pino integration with structured logs, serializers, child loggers, correlation, and redaction. Keep logger contracts replaceable and avoid making pretty transports a production dependency.

### Consequences

Generated recommended projects have a production-grade logger. Minimal/custom applications can choose another adapter or no request logging.

## ADR-017: ORM-specific adapters, no universal query facade

Status: Accepted adapters; facade rejection Proposed  
Requirements: DB-001 through DB-005

### Decision

Ship complete Prisma and Drizzle integrations behind shared lifecycle/config/health conventions. Do not force their query APIs into a least-common-denominator repository abstraction.

### Consequences

Developers retain ORM capabilities and documentation. Application/domain repository patterns remain optional user architecture.

## ADR-018: Performance evidence and stable gates

Status: Proposed  
Requirements: PERF-005 through PERF-010

### Decision

Benchmark built minimal and realistic stacks, publish environment/raw results, track latency distribution and resources, and gate small regressions only on a controlled runner with statistical thresholds.

### Consequences

Claims remain defensible. Numeric budgets wait for hardware/engine baselines instead of being invented.

## ADR-019: Separate application-layer and infrastructure DDoS claims

Status: Accepted  
Requirements: SEC-004, SEC-005

### Decision

RovixJS provides request limits, backpressure, timeouts, bounded work, and abuse controls. Documentation explicitly requires edge/provider mitigation for network and volumetric attacks.

### Consequences

Security claims are accurate and deployment guidance must cover both layers.

## ADR-020: Release only after explicit gates

Status: Proposed  
Requirements: REL-001 through REL-005

### Decision

Use prerelease maturity, Changesets, allowlisted exports, package/provenance/security/compatibility gates, and explicit owner approval. Do not treat the placeholder 1.0.0 as a release.

### Consequences

Public stability is delayed until evidence exists, reducing accidental API commitments.

## Decision approval checklist

Before approving a Proposed ADR, confirm:

- it satisfies all referenced CONFIRMED requirements;
- user-facing API examples or benchmarks exist where needed;
- performance, security, DX, and maintenance consequences are recorded;
- alternatives were evaluated proportionately;
- package/dependency effects are understood;
- validation and reversal/migration paths exist.

An approval should identify ADR numbers. Editing implementation code does not implicitly accept an ADR.

## Phase 02 provisional ADRs

The following implementation records are intentionally still Proposed. Their provisional implementation does not change the status of any Phase 01 requirement or ADR:

- [ADR-021: Phase 02 toolchain baseline](./adr/adr-021-phase-02-toolchain-baseline.md)
- [ADR-022: Initial workspace package boundaries](./adr/adr-022-initial-workspace-package-boundaries.md)

## Phase 03 provisional ADRs

These records document implementation choices without promoting the referenced `PROPOSED` or `PENDING` requirements:

- [ADR-023: Phase 03 lifecycle transaction and resource ownership](./adr/adr-023-phase-03-lifecycle-and-resources.md)
- [ADR-024: Phase 03 configuration and diagnostic safety](./adr/adr-024-phase-03-configuration-and-diagnostics.md)
- [ADR-025: Phase 03 internal provider graph](./adr/adr-025-phase-03-internal-provider-graph.md)

## Phase 04 provisional ADRs

These records document the HTTP foundation without selecting a default engine or promoting any Phase 01 proposal:

- [ADR-026: Phase 04 HTTP contracts and configuration](./adr/adr-026-phase-04-http-contracts.md)
- [ADR-027: Phase 04 Node.js HTTP lifecycle integration](./adr/adr-027-phase-04-node-http-lifecycle.md)

## Phase 05 provisional ADR

This record documents the private manual routing/middleware prototype without approving file syntax, manifests, automatic method policy, or public API stability:

- [ADR-028: Phase 05 manual routing and middleware engine](./adr/adr-028-phase-05-routing-middleware.md)

## Phase 06 ADR

- [ADR-029: Phase 06 DI and feature system](./adr/adr-029-phase-06-di-feature-system.md)

## Phase 07 ADR

- [ADR-030: Phase 07 security, validation, and error hardening](./adr/adr-030-phase-07-security-validation-errors.md)

## Phase 08 ADR

- [ADR-031: Phase 08 database integration architecture](./adr/adr-031-phase-08-database-integration-architecture.md)
- [ADR-035: Phase 08 observability, distributed tracing, and metrics foundation](./adr/adr-035-phase-08-observability.md)

## Phase 09 ADR

- [ADR-032: Phase 09 CLI architecture and project generator](./adr/adr-032-phase-09-cli-architecture.md)

## Additional Accepted ADRs

- [ADR-033: Phase 06 controller and application API foundation](./adr/adr-033-phase-06-controller-application-api.md)
- [ADR-034: Phase 07 request body and data parsing foundation](./adr/adr-034-phase-07-request-body-parsing.md)

## Phase 12 provisional ADR

- [ADR-037: Phase 12 VS Code extension and versioned CLI JSON protocol](./adr/adr-037-phase-12-vscode-extension-cli-protocol.md)

## Phase 13 ADR

- [ADR-039: Official `rovixjs` initializer package identity](./adr/adr-039-rovixjs-initializer-package-name.md)

## Architecture & DX Evolution ADR

- [ADR-040: Minimal DX composition, end-to-end type safety, and production hardening](./adr/adr-040-minimal-dx-type-safety-evolution.md)

## Phase 14 ADR

- [ADR-041: Phase 14 authentication and authorization ecosystem](./adr/adr-041-phase-14-authentication-authorization.md)

## Phase 15–18 ADRs

- [ADR-042: Phase 15 distributed storage, cache, and observability ecosystem](./adr/adr-042-phase-15-distributed-storage-cache-observability.md)
- [ADR-043: Phase 16 background jobs, queues, scheduler, and real-time streaming](./adr/adr-043-phase-16-jobs-queues-scheduler-streaming.md)
- [ADR-044: Phase 17 production infrastructure verification & WebSocket architecture](./adr/adr-044-phase-17-websocket-architecture.md)
- [ADR-045: Phase 18 production readiness, strict live infrastructure CI, and transport/lifecycle hardening](./adr/adr-045-phase-18-production-readiness-ci.md)
