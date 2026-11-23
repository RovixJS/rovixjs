# RovixJS Master Specification

Document version: 0.1.0-draft  
Phase: 05 — Routing and Middleware Engine
Last reviewed: 2026-11-11
Authority: single source of truth for requirements and status  
Implementation state: Phase 05 manual routing and middleware delivery completed on the Phase 04 HTTP foundation; its private APIs remain provisional, and file discovery/production manifests remain pending syntax/schema approval

Implementation does not change requirement or ADR status. `PROPOSED`, `PENDING`, and `DEFERRED` entries below retain their approval meaning until the project owner explicitly changes them.

## 1. How to use this specification

This document records product requirements, architectural constraints, proposals, and open decisions. Supporting documents explain the designs but may not contradict this file. If a conflict is found, this file governs until an explicit decision updates both.

Status meanings:

| Status | Meaning |
| --- | --- |
| CONFIRMED | Approved requirement or constraint. It is not a claim of implementation. |
| PROPOSED | Recommended design awaiting project-owner approval. |
| PENDING | A decision or required detail lacks enough evidence or owner input. |
| DEFERRED | Intentionally scheduled for a later phase; not implemented. |

No entry in this document is implemented merely because it is CONFIRMED. Phase and verification fields determine delivery.

## 2. Vision and non-negotiable outcomes

| ID | Status | Requirement |
| --- | --- | --- |
| VISION-001 | CONFIRMED | RovixJS is the permanent project name unless the owner explicitly changes it. |
| VISION-002 | CONFIRMED | The primary runtime is Node.js, with no Node.js performance sacrifice for theoretical runtime portability. |
| VISION-003 | CONFIRMED | The framework must be extremely fast, low-latency, lightweight, and efficient in CPU and memory use. |
| VISION-004 | CONFIRMED | The framework must be secure by default and production-ready. |
| VISION-005 | CONFIRMED | The framework must be easy to learn, pleasant to use, and suitable from small services through enterprise systems. |
| VISION-006 | CONFIRMED | TypeScript is first-class and JavaScript remains supported. |
| VISION-007 | CONFIRMED | The design must be modular without unnecessary complexity and compatible with the Node.js ecosystem. |
| VISION-008 | CONFIRMED | Priorities are performance, security, DX, scalability, maintainability, then reliability, in that order. |
| VISION-009 | CONFIRMED | RovixJS must have its own identity and must not reproduce NestJS-style Controller/Service/Module architecture. |
| VISION-010 | CONFIRMED | Decorator-heavy APIs, excessive inheritance, artificial terminology, and unnecessary abstractions are prohibited. |

## 3. Architecture principles

| ID | Status | Principle |
| --- | --- | --- |
| ARCH-001 | CONFIRMED | Applications use feature-based architecture. |
| ARCH-002 | CONFIRMED | Programming style is hybrid: prefer functions where natural and classes where they provide lifecycle, state, or substitutability value. |
| ARCH-003 | CONFIRMED | Dependency injection is simple and constructor-based, resolves dependencies automatically, and supports explicit overrides. |
| ARCH-004 | CONFIRMED | Feature registration combines automatic defaults with manual control. |
| ARCH-005 | CONFIRMED | The mandatory core stays small; dependency-heavy capabilities are optional packages or adapters. |
| ARCH-006 | PROPOSED | Public contracts depend inward on stable tokens and interfaces; integrations depend on contracts, never the reverse. |
| ARCH-007 | PROPOSED | Hot paths favor explicit data flow, precomputation, and cached graphs over runtime reflection or scanning. |
| ARCH-008 | PROPOSED | Development may discover source files dynamically; production must consume deterministic prebuilt manifests. |
| ARCH-009 | PROPOSED | Framework services expose disposal and readiness contracts so startup and shutdown are ordered and observable. |
| ARCH-010 | PROPOSED | New packages require a distinct dependency, release cadence, platform boundary, or optionality reason; package-per-helper fragmentation is rejected. |
| ARCH-011 | PENDING | The minimum supported Node.js release and runtime support window require owner approval and Phase 02 compatibility evidence. |
| ARCH-012 | PENDING | The initial license, npm organization/scope, and governance model are not selected. |
| RUNTIME-001 | CONFIRMED | Use asynchronous, non-blocking operations wherever appropriate and document any unavoidable synchronous startup/tooling work. |
| RUNTIME-002 | CONFIRMED | Worker Threads remain optional and are used for CPU-intensive workloads where profiling justifies transfer and coordination cost. |
| RUNTIME-003 | CONFIRMED | Optional multi-process scaling is part of the deployment architecture. |
| RUNTIME-004 | CONFIRMED | Additional compatible JavaScript runtimes may be supported through contracts, but Node.js behavior and performance take precedence. |

## 4. Monorepo and package model

The following is a proposed logical layout, not generated code.

| ID | Status | Area | Responsibility |
| --- | --- | --- | --- |
| PKG-001 | PROPOSED | packages/core | Application builder, lifecycle state machine, DI container, feature/provider contracts, hooks, configuration contracts, base errors. |
| PKG-002 | PROPOSED | packages/http | HTTP adapter contract, request context contract, response contract, middleware execution, shared HTTP errors. |
| PKG-003 | PROPOSED | packages/router | Route definitions, file-route manifest schema, conflict detection, specificity ordering, matcher contract. |
| PKG-004 | PROPOSED | packages/node | Node.js process signals, server bootstrap, graceful shutdown, worker and process integration contracts. |
| PKG-005 | PENDING | packages/http-{engine} | First official HTTP engine adapter; engine selection follows contract, benchmark, security, and ecosystem evaluation. |
| PKG-006 | PROPOSED | packages/config | Environment loading helpers, schema adapter contract, immutable validated configuration, redaction. |
| PKG-007 | CONFIRMED | packages/logger-pino | Pino integration, request correlation, framework serializers, redaction defaults. |
| PKG-008 | PROPOSED | packages/validation | Built-in validation surface plus adapter interface for third-party validators. |
| PKG-009 | PROPOSED | packages/security | Secure headers, request limits, CORS/CSRF/rate-limit coordination contracts and safe presets. |
| PKG-010 | PROPOSED | packages/auth | Authentication strategy and authorization-policy contracts without provider-specific SDKs. |
| PKG-011 | PROPOSED | packages/database | Database lifecycle and transaction-context contracts. |
| PKG-012 | CONFIRMED | packages/database-prisma | Optional Prisma adapter, generated configuration, connection and migration integration. |
| PKG-013 | CONFIRMED | packages/database-drizzle | Optional Drizzle ORM adapter, generated configuration, connection and migration integration. |
| PKG-014 | PROPOSED | packages/cache | Cache contract, key policy, serialization policy, and in-memory development adapter. |
| PKG-015 | PROPOSED | packages/sessions | Session lifecycle and storage adapter contract. |
| PKG-016 | PROPOSED | packages/cookies | Cookie parsing and secure serialization without forcing sessions. |
| PKG-017 | PROPOSED | packages/uploads | Streaming multipart/file-upload integration with explicit limits. |
| PKG-018 | PROPOSED | packages/websocket | WebSocket lifecycle and adapter contract, separated from HTTP core. |
| PKG-019 | PROPOSED | packages/jobs | Background job producer/consumer contracts and graceful worker lifecycle. |
| PKG-020 | PROPOSED | packages/scheduler | Scheduling contract; durable scheduling remains adapter-owned. |
| PKG-021 | PROPOSED | packages/mail | Message contract and transport adapter boundary. |
| PKG-022 | PROPOSED | packages/openapi | Route-schema to OpenAPI generation and documentation UI integration. |
| PKG-023 | PROPOSED | packages/health | Liveness, readiness, startup, and dependency health checks. |
| PKG-024 | PROPOSED | packages/observability | Metrics/tracing hooks and OpenTelemetry integration without making telemetry mandatory. |
| PKG-025 | PROPOSED | packages/i18n | Locale resolution and message-provider contracts. |
| PKG-026 | PROPOSED | packages/workers | Typed Worker Thread pool and task contract for CPU-bound work. |
| PKG-027 | CONFIRMED | packages/testing | Official test harnesses, app builder, request injection contract, fakes, and adapter conformance suites. |
| PKG-028 | CONFIRMED | packages/cli | Independent official CLI and functional project generator. |
| PKG-029 | DEFERRED | apps/vscode-extension | Official VS Code extension, delivered in Phase 12. |
| PKG-030 | DEFERRED | apps/docs | Documentation application and examples. |
| PKG-031 | DEFERRED | apps/website | Official website; its backend must eventually run on RovixJS. |
| PKG-032 | PROPOSED | tooling/* | Private shared TypeScript, lint, test, benchmark, and build configurations. |
| PKG-033 | PROPOSED | examples/* | Executable, tested applications covering minimal, REST, database, auth, jobs, and enterprise composition. |
| PKG-034 | PROPOSED | benchmarks/* | Reproducible micro, lifecycle, routing, HTTP, load, and memory benchmarks. |

Dependency direction:

packages/core has no dependency on engine, HTTP, router, ORM, queue, mail, telemetry, or CLI SDKs. Router may depend on transport-neutral HTTP contracts. Node integration may depend on core and HTTP contracts but not the router implementation. Optional modules depend only on stable contracts and their own peer integrations. The CLI consumes templates and package metadata, not core internals. The extension invokes the CLI through a versioned machine-readable interface.

## 5. Core framework inventory

| ID | Status | Classification | Requirement |
| --- | --- | --- | --- |
| CORE-001 | CONFIRMED | Core | Provide a deterministic application lifecycle. |
| CORE-002 | CONFIRMED | Core | Provide configuration, DI, feature registration, providers, hooks, and graceful shutdown. |
| CORE-003 | PROPOSED | Core | Lifecycle states are created, configured, initialized, ready, starting, running, stopping, stopped, and failed. Invalid transitions fail clearly. |
| CORE-004 | PROPOSED | Core | Startup initializes dependencies in topological order; shutdown disposes them in reverse order with timeouts and aggregated errors. |
| CORE-005 | PROPOSED | Core | Registration closes before initialization; late graph mutation is rejected unless a documented development-only API is used. |
| CORE-006 | PROPOSED | Core | Application instances are isolated and hold no mutable global singleton state, enabling parallel tests and multiple apps per process. |
| CORE-007 | CONFIRMED | Core | Custom errors and centralized error handling are supported. |
| CORE-008 | PROPOSED | Core | Public errors carry stable code, HTTP-safe status where applicable, cause, metadata classification, and exposure policy. |
| CORE-009 | PROPOSED | Core | Lifecycle hooks have declared order, async support, failure semantics, timeout policy, and idempotent cleanup expectations. |
| CORE-010 | CONFIRMED | Core | The architecture remains adaptable to compatible JavaScript runtimes without weakening Node.js behavior. |

## 6. Dependency injection, features, and configuration

| ID | Status | Requirement |
| --- | --- | --- |
| DI-001 | CONFIRMED | Use simple constructor-based dependency injection with automatic recursive resolution. |
| DI-002 | PROPOSED | Tokens may be classes, symbols, or explicit typed tokens; string tokens are discouraged for library APIs. |
| DI-003 | PROPOSED | Providers support value, factory, class, alias, and existing-instance forms. |
| DI-004 | PROPOSED | Default scopes are application singleton and transient; request scope is opt-in because it adds hot-path work. |
| DI-005 | PROPOSED | Provider graphs are validated and compiled at startup; cycles, missing tokens, duplicate ownership, and scope leaks report dependency paths. |
| DI-006 | PROPOSED | Constructor dependencies use explicit provider metadata or generated manifests, not mandatory decorators or emitDecoratorMetadata. |
| DI-007 | PENDING | Final source syntax for concise constructor dependency metadata requires API prototyping in Phase 06. |
| DI-008 | PROPOSED | Manual overrides are isolated per application/test and may be limited by an explicit final-provider flag for security-sensitive services. |
| FEATURE-001 | CONFIRMED | Features are registered automatically by default and can be registered or overridden manually. |
| FEATURE-002 | PROPOSED | A feature is a plain definition containing name, providers, routes, middleware, hooks, dependencies, exports, and optional configuration schema. |
| FEATURE-003 | PROPOSED | Development discovery reads convention-based feature entry points; production loads a generated, versioned manifest with stable ordering. |
| FEATURE-004 | PROPOSED | Duplicate feature names, dependency cycles, and ambiguous exports fail at startup or manifest build time. |
| FEATURE-005 | PROPOSED | Features expose only declared tokens; private providers cannot be resolved across boundaries. |
| CONFIG-001 | CONFIRMED | Configuration management is a core ecosystem capability. |
| CONFIG-002 | PROPOSED | Precedence is defaults, configuration files, environment variables, then explicit bootstrap overrides. Sources are recorded for diagnostics without recording secrets. |
| CONFIG-003 | PROPOSED | Configuration is validated before services initialize and exposed as an immutable snapshot. |
| CONFIG-004 | PROPOSED | Secret values are redacted from logs, diagnostics, errors, and snapshots by schema metadata. |
| CONFIG-005 | PROPOSED | Runtime config reload is opt-in and limited to keys explicitly declared reloadable; most configuration remains restart-bound. |
| CONFIG-006 | CONFIRMED | CLI templates generate an environment template and complete selected integration configuration. |

## 7. HTTP, request lifecycle, routing, and middleware

| ID | Status | Requirement |
| --- | --- | --- |
| HTTP-001 | CONFIRMED | HTTP engine integration is required and must be extensible. |
| HTTP-002 | PROPOSED | Core integrates through a narrow adapter contract covering listen, close, route binding, request mapping, reply writing, errors, and optional native capabilities. |
| HTTP-003 | PENDING | The default HTTP engine is selected only after representative throughput, tail latency, memory, compatibility, security, and maintenance evaluation. |
| HTTP-004 | PROPOSED | Request context is a single minimal per-request object with lazy facilities; raw engine request/reply remain available through adapter-specific escape hatches. |
| HTTP-005 | PROPOSED | Responses support JSON, text, buffers, streams, files through adapters, redirects, status/headers, and no-content semantics. |
| HTTP-006 | CONFIRMED | REST and JSON APIs are first-class and the architecture is frontend-agnostic. |
| HTTP-007 | PROPOSED | Aborted requests propagate an AbortSignal so application work can stop when supported. |
| HTTP-008 | PROPOSED | Body parsing is content-type aware, streaming-capable, and guarded by explicit byte, field, and time limits. |
| ROUTE-001 | CONFIRMED | Support automatic file-based routes, manual routes, dynamic parameters, nested routes, and catch-all routes. |
| ROUTE-002 | CONFIRMED | Static routes take priority over dynamic routes, which take priority over catch-all routes. |
| ROUTE-003 | CONFIRMED | Development automatically discovers routes; production uses a prebuilt route manifest. |
| ROUTE-004 | PROPOSED | File convention uses HTTP-method-qualified files, index segments, bracketed dynamic segments, and bracketed catch-all segments; exact spelling awaits prototype approval. |
| ROUTE-005 | PROPOSED | Manifest generation normalizes paths, rejects ambiguous patterns, records source locations, validates handlers, and emits deterministic order. |
| ROUTE-006 | PROPOSED | Manual and file routes share one route-definition contract; collisions fail unless an explicit replace/override option identifies the target. |
| ROUTE-007 | PROPOSED | The function-first manual API groups routes by path prefix and shared options without Controller classes or mandatory decorators. |
| ROUTE-008 | PROPOSED | Each route can declare validation, authentication, authorization, rate policy, tags, timeout, body limit, and response schemas. |
| ROUTE-009 | PROPOSED | URL decoding is performed once with malformed encodings rejected predictably; route parameters use null-prototype records or equivalent safe storage. |
| ROUTE-010 | PENDING | Exact file naming and manual routing syntax require Phase 05 usability prototypes before acceptance. |
| MW-001 | CONFIRMED | Middleware is a core framework capability. |
| MW-002 | PROPOSED | Async function middleware composes at application, feature, route-group, and route scope in deterministic outer-to-inner order. |
| MW-003 | PROPOSED | The pipeline is compiled during startup, not rebuilt per request. |
| MW-004 | PROPOSED | Calling next more than once is an error; short-circuit responses and thrown/rejected errors have explicit semantics. |
| MW-005 | PROPOSED | Engine-native middleware is available only through adapter packages and cannot silently compromise portability. |
| ERROR-001 | CONFIRMED | All uncaught request errors reach centralized error handling. |
| ERROR-002 | PROPOSED | Production sends sanitized problem details with a correlation ID; development may include stack and source diagnostics. |
| ERROR-003 | PROPOSED | Programmer errors, operational errors, validation failures, auth failures, and shutdown errors are classified separately. |
| ERROR-004 | CONFIRMED | Custom application errors can participate without extending a deep framework hierarchy. |

Phase 05 implementation note: `packages/http` contains generic middleware composition with guarded continuation, and `packages/router` contains the provisional manual route API, static/dynamic/catch-all matcher, multi-parameter extraction, conflict checks, request-target parsing, HTTP method mismatch (405) negotiation with Allow headers, automatic HEAD/OPTIONS options, allowed-methods introspection, compile-time route parameter typing, and precompiled dispatch pipelines. The router integrates with `packages/node` through the existing `HttpHandler` contract; no adapter coupling was added. This is implementation evidence only and does not promote the rows above. File discovery and production manifest work remain blocked respectively on `ROUTE-010` and `OPEN-004`; default-engine selection, body parsing/limits, response normalization expansion, and process signals remain deferred.

## 8. Built-in optional capabilities and adapters

Core means mandatory runtime surface. Official optional means maintained by RovixJS but installed only when selected. External adapter means a versioned integration boundary; official initial adapters may also implement it.

| ID | Status | Classification | Requirement |
| --- | --- | --- | --- |
| VALID-001 | CONFIRMED | Official optional | Provide built-in validation integration and external validator adapters. |
| VALID-002 | PROPOSED | Official optional | Compile schemas at startup when possible and validate params, query, headers, body, and responses independently. |
| LOG-001 | CONFIRMED | Official optional/default template | Integrate Pino logging. |
| LOG-002 | CONFIRMED | Official optional | Provide structured request logs, correlation, redaction, child loggers, and serializers without forcing pretty output in production. |
| AUTHN-001 | CONFIRMED | Official optional | Provide authentication integration. |
| AUTHN-002 | PROPOSED | External adapter | Strategies return a framework-neutral principal or anonymous result; provider SDKs remain outside core. |
| AUTHZ-001 | CONFIRMED | Official optional | Support authorization independently of authentication. |
| AUTHZ-002 | PROPOSED | Official optional | Route policies receive principal, resource context, and DI services and deny by default on policy failure. |
| SECURITY-001 | CONFIRMED | Official optional/default preset | Supply sensible security defaults. |
| RATE-001 | CONFIRMED | Official optional | Rate limiting must support local development and distributed production stores. |
| CORS-001 | CONFIRMED | Official optional | CORS is configurable by exact origins/methods/headers; permissive credentialed defaults are prohibited. |
| CSRF-001 | CONFIRMED | Official optional | CSRF protection is available where cookie/session authentication makes it applicable. |
| DB-001 | CONFIRMED | External adapter | Database integration uses adapters and allows the developer to choose the ORM. |
| DB-002 | CONFIRMED | Official optional | Prisma is an initial supported integration. |
| DB-003 | CONFIRMED | Official optional | Drizzle ORM is an initial supported integration. |
| DB-004 | CONFIRMED | CLI/codegen | Database selection generates dependencies, adapter, config, env template, connection, migration tooling, and setup instructions. |
| DB-005 | PROPOSED | External adapter | Adapters expose connect, readiness, close, optional transaction context, and testing hooks without pretending ORMs share one query API. |
| CACHE-001 | CONFIRMED | Official optional | Support caching without binding core to a server. |
| CACHE-002 | PROPOSED | External adapter | Cache backends define get/set/delete, TTL semantics, serialization, namespacing, and stampede controls. |
| SESSION-001 | CONFIRMED | Official optional | Support sessions through replaceable stores and secure defaults. |
| COOKIE-001 | CONFIRMED | Official optional | Support signed/encrypted policy where needed and safe SameSite, Secure, HttpOnly defaults. |
| UPLOAD-001 | CONFIRMED | Official optional | Support streaming file uploads with size/count/type limits and cleanup on abort/failure. |
| WS-001 | CONFIRMED | Official optional | Support WebSockets through an HTTP-engine-compatible adapter. |
| JOB-001 | CONFIRMED | Official optional | Support background jobs and queue integration. |
| QUEUE-001 | PROPOSED | External adapter | Queue adapters define producer, worker, retry, dead-letter, idempotency metadata, and shutdown behavior. |
| SCHED-001 | CONFIRMED | Official optional | Support scheduling; distributed/durable guarantees are adapter-specific and explicit. |
| EMAIL-001 | CONFIRMED | Official optional | Support email through transport adapters and test capture. |
| APIDOC-001 | CONFIRMED | Official optional | Generate API documentation from route metadata and schemas. |
| HEALTH-001 | CONFIRMED | Official optional | Provide health checks that distinguish liveness, readiness, and startup. |
| METRIC-001 | CONFIRMED | Official optional | Support metrics and observability. |
| OBS-001 | PROPOSED | External adapter | Use hooks compatible with OpenTelemetry concepts while keeping telemetry dependencies optional. |
| I18N-001 | CONFIRMED | Official optional | Support internationalization through locale and message-provider contracts. |
| WORKER-001 | CONFIRMED | Official optional | Worker Threads are optional and reserved for CPU-intensive work. |
| SCALE-001 | CONFIRMED | Official optional/deployment | Account for multi-process scaling. |
| SCALE-002 | PROPOSED | Deployment | Applications remain stateless by default; sessions, rate limits, queues, caches, and locks use shared stores in multi-process deployments. |

## 9. Security requirements

| ID | Status | Requirement |
| --- | --- | --- |
| SEC-001 | CONFIRMED | Validate untrusted input at trust boundaries and prevent injection through parameterized adapter APIs and output-context rules. |
| SEC-002 | CONFIRMED | Authentication and authorization are separate boundaries; authorization denies by default. |
| SEC-003 | CONFIRMED | Support rate limiting, secure headers, sensitive-data protection, dependency security, config security, and error-leak prevention. |
| SEC-004 | CONFIRMED | Include application-layer denial-of-service protections such as body/header limits, timeouts, concurrency/backpressure controls, and upload constraints. |
| SEC-005 | CONFIRMED | Never claim the framework prevents network or volumetric DDoS; edge infrastructure, CDN/WAF, load balancer, and provider controls remain necessary. |
| SEC-006 | PROPOSED | Prototype-pollution defenses, safe path normalization, malformed URL rejection, and forbidden key handling are tested framework invariants. |
| SEC-007 | PROPOSED | Secrets never appear in generated examples, logs, errors, manifests, health output, or client-visible configuration. |
| SEC-008 | PROPOSED | Supply-chain policy uses lockfile integrity, reviewable dependency updates, provenance/trusted publishing where available, SBOM generation, and vulnerability response rules. |
| SEC-009 | PROPOSED | Security-sensitive defaults require explicit unsafe opt-outs with diagnostics; production startup may reject known-dangerous combinations. |
| SEC-010 | PENDING | Supported authentication providers and first distributed rate-limit store require owner/product selection. |
| SEC-011 | PENDING | Formal security contact, disclosure policy, and patch-support window require governance approval. |

## 10. Performance requirements

| ID | Status | Requirement |
| --- | --- | --- |
| PERF-001 | CONFIRMED | Minimize allocations, unnecessary objects, duplicated parsing, and closures in request hot paths. |
| PERF-002 | CONFIRMED | Routing, DI, middleware, and configuration must precompute work at startup where practical. |
| PERF-003 | CONFIRMED | Protect the event loop and isolate CPU-intensive tasks with optional workers. |
| PERF-004 | CONFIRMED | Optimize startup, request lifecycle, memory behavior, and production artifacts. |
| PERF-005 | CONFIRMED | Maintain reproducible load tests, benchmarks, and memory profiles. |
| PERF-006 | PROPOSED | Track throughput plus p50/p95/p99 latency, event-loop delay, RSS/heap, allocations where measurable, startup time, and graceful-shutdown time. |
| PERF-007 | PROPOSED | Benchmark both minimal and realistic stacks; benchmark built artifacts, pin tool/runtime versions, warm up, isolate noisy hosts, and publish raw results. |
| PERF-008 | PROPOSED | Performance budgets are established before optimizing; statistically meaningful regressions fail a dedicated stable benchmark job, not ordinary noisy CI. |
| PERF-009 | PROPOSED | Avoid AsyncLocalStorage in the mandatory request path; observability packages may opt in after benchmark evidence. |
| PERF-010 | PENDING | Numeric latency, throughput, startup, package-size, and memory budgets await baseline hardware and engine selection. |

## 11. Build and development toolchain

| ID | Status | Recommendation |
| --- | --- | --- |
| BUILD-001 | PROPOSED | Use a pnpm workspace monorepo; start with pnpm filtering and TypeScript project references before adding a remote-cache task orchestrator. |
| BUILD-002 | CONFIRMED | TypeScript performs authoritative strict type checking regardless of transpiler. |
| BUILD-003 | PROPOSED | Use tsc for type checking and declarations; use native Node-compatible module settings and declaration/source maps. |
| BUILD-004 | PROPOSED | Publish ESM as the primary format. Evaluate a fully tested conditional CommonJS build before promising dual distribution. |
| BUILD-005 | PENDING | Final ESM-only versus dual ESM/CommonJS support is an approval gate because dual packages add semantic and test complexity. |
| BUILD-006 | PROPOSED | Use esbuild only where bundling materially helps, initially the CLI executable and optional deploy bundles; do not bundle ordinary framework libraries by default. |
| BUILD-007 | PROPOSED | Do not adopt Babel by default; reserve it for explicit syntax/plugin or legacy-target requirements. |
| BUILD-008 | PROPOSED | Do not adopt Webpack for core packages; support it as a consumer ecosystem and consider it only for a deployment target with demonstrated need. |
| BUILD-009 | PROPOSED | Do not adopt Rollup/tsup/SWC by default in Phase 02; re-evaluate if packaging complexity or measured build time justifies one. |
| BUILD-010 | PROPOSED | Use Vite for the documentation/website frontend and extension webviews, not for the Node.js server runtime. |
| BUILD-011 | PROPOSED | Use ESLint flat configuration with type-aware rules for public packages and Prettier for formatting; keep semantic lint and formatting responsibilities separate. |
| BUILD-012 | PROPOSED | Use Vitest for unit/integration/contract tests and its benchmark facility for focused comparisons; use a separate load driver for HTTP load tests. |
| BUILD-013 | PROPOSED | Use Changesets for independent package version intent, changelogs, prereleases, and coordinated monorepo publication. |
| BUILD-014 | PROPOSED | Development uses incremental type/build watch plus process restart; hot module replacement is not promised for server state. |
| BUILD-015 | PROPOSED | Production builds are deterministic, omit test/dev files, preserve external dependencies unless intentionally bundled, and produce external source maps handled as restricted artifacts. |
| BUILD-016 | CONFIRMED | Build tooling must add no framework runtime overhead and must preserve debugging/source-map quality. |

## 12. Developer experience, CLI, and code generation

| ID | Status | Requirement |
| --- | --- | --- |
| DX-001 | CONFIRMED | TypeScript-first APIs, JavaScript compatibility, readable config, minimal boilerplate, useful diagnostics, conventions, IDE support, and test utilities are required. |
| DX-002 | PROPOSED | Diagnostics include stable codes, actionable message, source location, related files/tokens, safe context, and remediation. |
| DX-003 | PROPOSED | Type declarations and declaration maps preserve go-to-definition; public generics are constrained to keep inference responsive. |
| DX-004 | PROPOSED | JavaScript templates use JSDoc/checked JS selectively and expose the same runtime behavior as TypeScript templates. |
| DX-005 | CONFIRMED | Development reload/discovery and production manifests/builds have distinct, documented behavior. |
| CLI-001 | CONFIRMED | The official CLI creates projects interactively and non-interactively. |
| CLI-002 | CONFIRMED | Project creation selects language, database, features, configuration, dependency installation, and environment generation. |
| CLI-003 | CONFIRMED | Generated projects include functional development, production, build, test, and migration workflows. |
| CLI-004 | CONFIRMED | Generated integrations are complete working paths, not empty placeholders or fake implementations. |
| CLI-005 | PROPOSED | The CLI separates prompt model, validated project plan, template rendering, package-manager execution, migration steps, and post-generation verification. |
| CLI-006 | PROPOSED | Non-interactive creation accepts a versioned JSON plan so CI and the VS Code extension can reproduce generation. |
| CLI-007 | PROPOSED | Generation writes to a staging directory, validates output, then moves into an empty/approved destination to avoid half-created projects. |
| CLI-008 | PROPOSED | Package installation can be skipped; commands are printed; package-manager failures leave diagnostics and recoverable source files. |
| CLI-009 | PROPOSED | Template compatibility is versioned with the CLI/framework range and tested as generated applications. |
| CODEGEN-001 | CONFIRMED | Generate real database dependencies, adapter, configuration, env template, connection, migrations, and initial setup instructions. |
| CODEGEN-002 | PROPOSED | Generate features, routes, tests, schemas, and adapters through idempotent structured edits; never overwrite user changes silently. |
| CODEGEN-003 | PROPOSED | Template files contain no secrets, fixed credentials, fake success paths, or TODO-only required behavior. |
| CODEGEN-004 | PENDING | Default project feature set, package manager prompt defaults, and preferred database require product decisions. |

## 13. VS Code extension, documentation, and website

| ID | Status | Requirement |
| --- | --- | --- |
| EXT-001 | DEFERRED | Generate files/features through CLI capabilities rather than duplicating generators. |
| EXT-002 | DEFERRED | Provide snippets, route discovery, navigation, framework-aware completion, diagnostics, and commands. |
| EXT-003 | PROPOSED | Use the production manifest/schema and CLI JSON protocol as stable integration points; do not import private core internals. |
| EXT-004 | DEFERRED | Any language-server work starts only after route/feature/config schemas stabilize. |
| DOC-001 | CONFIRMED | Documentation is beginner-friendly, technically accurate, versioned, searchable, and example-driven. |
| DOC-002 | PROPOSED | Documentation includes quick start, mental model, guides, recipes, API reference, deployment, security, performance, migrations, and troubleshooting. |
| DOC-003 | PROPOSED | Code examples compile and selected tutorials execute in CI against the documented version. |
| WEB-001 | CONFIRMED | The website takes inspiration from Fastify clarity while using a more premium, distinctive identity and excellent navigation. |
| WEB-002 | DEFERRED | The official website eventually uses RovixJS as its backend. |
| WEB-003 | PROPOSED | Accessibility, performance budgets, mobile navigation, version switching, and local search are release requirements for the docs site. |

## 14. Testing and quality requirements

| ID | Status | Requirement |
| --- | --- | --- |
| TEST-001 | CONFIRMED | Built-in testing support is part of the ecosystem. |
| TEST-002 | PROPOSED | Test layers are unit, package integration, adapter contract, application integration, generated-project end-to-end, security, compatibility, and performance. |
| TEST-003 | PROPOSED | HTTP adapters pass the same request/reply, streaming, abort, error, and shutdown contract suite. |
| TEST-004 | PROPOSED | ORM and infrastructure adapters use disposable real services in integration jobs; unit tests may use fakes but cannot certify compatibility. |
| TEST-005 | PROPOSED | Route precedence/conflict handling and manifest generation receive table, property, and fuzz tests. |
| TEST-006 | PROPOSED | Test utilities build isolated applications, override providers, inject requests without binding a port where supported, and assert cleanup. |
| TEST-007 | PROPOSED | Public package exports, type declarations, ESM/CJS behavior if offered, supported Node releases, and generated JS/TS templates form a compatibility matrix. |
| TEST-008 | PROPOSED | Coverage is a diagnostic with targeted critical-path thresholds; mutation testing is considered for router/security parsers after core stabilization. |
| TEST-009 | PROPOSED | Flaky tests are quarantined only with an owner and deadline; retries never hide deterministic failures. |
| TEST-010 | PENDING | CI provider, supported operating systems, exact coverage gates, and benchmark hardware are undecided. |

## 15. Deployment and operations

| ID | Status | Requirement |
| --- | --- | --- |
| DEPLOY-001 | CONFIRMED | Support production deployment and standard Node.js operating models. |
| DEPLOY-002 | PROPOSED | Document bare-process, container, and orchestrated deployments; serverless/edge targets require separate adapters and compatibility claims. |
| DEPLOY-003 | PROPOSED | Graceful shutdown stops acceptance, marks readiness false, drains in-flight work, stops consumers/schedulers, closes dependencies, then exits by deadline. |
| DEPLOY-004 | PROPOSED | Handle SIGTERM/SIGINT in the Node package; uncaught exceptions and unhandled rejections initiate controlled fatal shutdown and non-zero exit. |
| DEPLOY-005 | PROPOSED | Production uses a prebuilt route/feature manifest and never scans application directories at request time. |
| DEPLOY-006 | PROPOSED | Logs go to standard output/error in structured form; secrets are redacted; health and metrics use separately controllable endpoints. |
| DEPLOY-007 | PROPOSED | Multi-process operation assumes externalized mutable state and connection budgets divided across workers. |
| DEPLOY-008 | PENDING | Official container images, serverless targets, process manager guidance, and Kubernetes examples require product prioritization. |

## 16. Release and governance

| ID | Status | Requirement |
| --- | --- | --- |
| REL-001 | PROPOSED | Start unpublished packages at private/zero-development versions; the existing 1.0.0 manifest is not a release claim. |
| REL-002 | PROPOSED | Use semantic versioning, Changesets, prerelease channels, generated changelogs, provenance, and explicit deprecation periods. |
| REL-003 | PROPOSED | Public exports are allowlisted; deep internal imports are unsupported and blocked by package exports. |
| REL-004 | PROPOSED | A release candidate must pass quality, security, compatibility, package-content, generated-project, documentation, and benchmark gates. |
| REL-005 | PENDING | npm package names/scope, license, release authority, support policy, and first public version require owner decisions. |

## 17. Dependency-aware implementation roadmap

| ID | Status | Phase and exit outcome |
| --- | --- | --- |
| ROADMAP-001 | CONFIRMED | Phase 01: master specification and architecture. Exit when all required documents exist, decisions are status-labeled, and no runtime implementation has started. |
| ROADMAP-002 | DEFERRED | Phase 02: monorepo and toolchain. Requires Phase 01 approval; establishes workspace, quality tools, CI skeleton, package metadata, and build proof. |
| ROADMAP-003 | DEFERRED | Phase 03: core engine and lifecycle. Requires toolchain; delivers lifecycle/config/error/provider primitives without HTTP. |
| ROADMAP-004 | DEFERRED | Phase 04: HTTP integration and request lifecycle. Requires core contracts and an approved engine evaluation. |
| ROADMAP-005 | DEFERRED | Phase 05: routing and middleware. Requires HTTP contracts; delivers manual routing first, then manifest compiler and file discovery. |
| ROADMAP-006 | DEFERRED | Phase 06: DI and feature system. Prototypes may inform Phase 03, but public ergonomics stabilize after route/feature use cases are known. |
| ROADMAP-007 | DEFERRED | Phase 07: security, validation, and error handling hardening. Requires request pipeline, schemas, and DI. |
| ROADMAP-008 | DEFERRED | Phase 08: database and other integrations. Requires lifecycle/DI/config contracts and adapter contract suites. |
| ROADMAP-009 | DEFERRED | Phase 09: CLI and generator. Requires stable package APIs and at least one end-to-end stack; generated projects must execute. |
| ROADMAP-010 | DEFERRED | Phase 10: testing, benchmarking, and optimization. Testing starts earlier; this phase hardens matrices, baselines, profiles, and regression gates. |
| ROADMAP-011 | DEFERRED | Phase 11: documentation and official website. Documentation starts earlier; this phase delivers the production experience and RovixJS-backed site service. |
| ROADMAP-012 | DEFERRED | Phase 12: VS Code extension. Requires stable schemas, manifest, diagnostics, and CLI protocol. |
| ROADMAP-013 | DEFERRED | Phase 13: release preparation and npm publishing. Requires all release gates and explicit owner approval; publishing is never automatic from Phase 01. |

Detailed dependencies, entry criteria, workstreams, and exit gates are in `ROADMAP.md`.

## 18. Open decisions

| ID | Status | Decision required |
| --- | --- | --- |
| OPEN-001 | PENDING | Minimum Node.js version and duration of support. |
| OPEN-002 | PENDING | ESM-only or tested dual ESM/CommonJS publication. |
| OPEN-003 | PENDING | Default HTTP engine and whether a second official adapter ships before 1.0. |
| OPEN-004 | PENDING | Production route-manifest syntax and schema. |
| OPEN-005 | PENDING | Concise non-decorator dependency metadata syntax. |
| OPEN-006 | PENDING | npm scope/package names, license, repository governance, and security contact. |
| OPEN-007 | PENDING | Initial auth strategies, queue/cache/session stores, and deployment targets. |
| OPEN-008 | PENDING | Numeric performance budgets and stable benchmark environment. |
| OPEN-009 | PENDING | CLI defaults: package manager, database, test stack, and selected starter features. |
| OPEN-010 | PENDING | Compatibility matrix for Windows/macOS/Linux and additional runtimes. |

## 19. Principal risks

| ID | Status | Risk and control |
| --- | --- | --- |
| RISK-001 | PROPOSED | Abstraction tax can erase engine performance. Keep the HTTP port narrow, expose capabilities, and benchmark every adapter layer. |
| RISK-002 | PROPOSED | Automatic discovery can make production nondeterministic. Compile versioned manifests and reject ambiguity. |
| RISK-003 | PROPOSED | Automatic DI without decorators can become verbose or magical. Prototype explicit/generated metadata and measure comprehension before freezing syntax. |
| RISK-004 | PROPOSED | Too many official modules can exhaust maintenance capacity. Require package-boundary criteria and compatibility contracts. |
| RISK-005 | PROPOSED | Dual module publication can create divergent behavior. Promise CommonJS only after bidirectional consumer tests pass. |
| RISK-006 | PROPOSED | Secure defaults can be weakened by adapters. Certify adapters through shared security and conformance suites. |
| RISK-007 | PROPOSED | Benchmarks can encourage artificial optimization. Maintain minimal and realistic scenarios, raw data, and user-visible budgets. |
| RISK-008 | PROPOSED | CLI templates can drift from packages. Test generated applications for every supported selection matrix and version templates. |
| RISK-009 | PROPOSED | Scope can delay a usable core. Preserve phase gates and deliver vertical slices before broad adapter coverage. |
| RISK-010 | PROPOSED | Premature public APIs can lock poor designs. Use prereleases, explicit experimental exports, and acceptance criteria before stability claims. |

## 20. Phase 01 completion and approval gates

Phase 01 is complete when the required documents exist, their links resolve, every inventory item has an ID/status, proposals and pending decisions are clear, the roadmap preserves all thirteen phases, and a repository audit confirms that no HTTP engine, router, or framework core implementation was created.

The Phase 01 gate required explicit owner authorization before Phase 02. Phases 02 through 05 have since been delivered, but implementation history does not convert any proposed or pending ADR into an accepted decision. Future approval must identify the affected ADRs and update their records explicitly.

## 21. Primary technical references

- TypeScript module guidance: https://www.typescriptlang.org/docs/handbook/modules/guides/choosing-compiler-options
- Node.js package/module guidance: https://nodejs.org/api/packages.html
- esbuild API and source-map guidance: https://esbuild.github.io/api/
- Vitest benchmarking guidance: https://vitest.dev/guide/benchmarking.html
- ESLint configuration guidance: https://eslint.org/docs/latest/use/configure/
- Prettier documentation: https://prettier.io/docs/
- Changesets documentation: https://github.com/changesets/changesets

These references inform proposals; they do not replace benchmark results or owner approval.
