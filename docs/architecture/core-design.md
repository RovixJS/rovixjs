# Core Design

Status: Phase 01 proposal  
Related requirements: CORE-001 through CORE-010, DI-001 through DI-008, FEATURE-001 through FEATURE-005, CONFIG-001 through CONFIG-006

Phase 03 implementation note: the lifecycle/configuration/error/resource subset described in the Phase 03 ADRs is provisionally implemented. Phase 04 composes HTTP externally through that resource boundary, and Phase 05 supplies the HTTP handler from Router; neither adds imports or states to Core. The broader feature model and final public DI syntax in this document remain proposals for Phase 06.

## Core responsibilities

The core coordinates application construction and lifecycle. It owns:

- application instances and lifecycle state;
- feature registration and visibility;
- provider graph registration, validation, resolution, and disposal;
- configuration-source coordination and typed configuration contracts;
- hook registration and ordering;
- framework diagnostics and base error classification;
- integration contracts consumed by HTTP, router, and optional packages.

It does not own an HTTP engine, router implementation details, validation library, logger implementation, ORM, queue, cache server, mail transport, telemetry SDK, CLI prompts, or file templates.

## Application construction

The public shape should be a small application builder or factory. Construction is side-effect free: importing RovixJS or defining a feature must not listen on sockets, read arbitrary files, mutate globals, or connect to infrastructure.

Bootstrap proceeds as a transaction:

1. Create an isolated application.
2. Load and merge configuration sources.
3. Register automatic and manual features.
4. Normalize feature definitions and validate dependency/visibility rules.
5. Register providers and compile the provider graph.
6. Generate/load and validate route metadata through the router package.
7. Compile middleware and optional capability hooks.
8. Initialize providers in topological order.
9. Bind the HTTP adapter without accepting traffic.
10. Mark ready, start listening, then mark running.

If a step fails, initialized resources are disposed in reverse order. The original failure remains primary and cleanup failures are attached without hiding it.

## Lifecycle state machine

Phase 03 uses only states that have observable meaning before an HTTP adapter exists:

| State | Meaning | Permitted next states |
| --- | --- | --- |
| created | Isolated instance exists; initialization has not begun. | initializing, shuttingDown |
| initializing | Configuration validation, provider initialization, and application setup are in flight. | ready, failed |
| ready | All required Phase 03 initialization completed. | shuttingDown, failed |
| shuttingDown | Reverse-order cleanup is in flight under one deadline. | stopped, failed |
| stopped | Terminal successful shutdown. | none |
| failed | Startup or shutdown failed; startup rollback has completed or timed out. | shuttingDown |

    created --> initializing --> ready --> shuttingDown --> stopped
                     |                         |
                     +-------> failed <-------+
                                  |
                                  +--> shuttingDown

`configured`, `initialized`, `starting`, and `running` remain part of the following Phase 01 target proposal. They are not fabricated before feature compilation and HTTP listen behavior exist.

| State | Meaning | Permitted next states |
| --- | --- | --- |
| created | Instance exists; no registration is closed. | configured, stopping, failed |
| configured | Configuration is validated. | initialized, stopping, failed |
| initialized | Feature/provider graphs are closed and resources initialize. | ready, stopping, failed |
| ready | Required dependencies report ready. | starting, stopping, failed |
| starting | Adapter is transitioning to accepting work. | running, stopping, failed |
| running | Application accepts work. | stopping, failed |
| stopping | New work is refused/drained and resources close. | stopped, failed |
| stopped | Terminal successful shutdown. | none |
| failed | Terminal operational state after fatal startup/runtime failure; cleanup may still run. | stopping, stopped |

Start and stop must be idempotent from compatible states. Concurrent calls share the in-flight transition rather than repeat initialization or disposal.

### Phase 04 HTTP composition

The Node integration calls the existing Core application factory. Its initialization callback performs application setup, registers the HTTP server resource, and awaits adapter listen. Core therefore reaches `ready` only after the transport accepts connections. A startup error enters Core's normal rollback and remains the cause of `ApplicationInitializationError`.

The HTTP resource registers after application resources, so reverse cleanup stops network traffic before disposing dependencies used by handlers. Core's disposal `AbortSignal` supplies the single shutdown deadline; the adapter first drains and then force-closes connections if that deadline aborts. Core stays transport-neutral and does not inspect a Node server or HTTP request.

## Hooks

Hooks should use conventional names tied to lifecycle events, with documented timeout and failure behavior. A hook registration records owner, order constraints, and whether failure is fatal.

Proposed categories:

- before configuration validation / after configuration;
- before initialization / after initialization;
- before listen / after listen;
- before stop / after stop;
- request hooks supplied through HTTP packages, not general core hooks.

Ordering follows the dependency graph first, then stable registration order. Arbitrary numeric priority should be a last resort because it becomes difficult to reason about across packages.

## Feature normalization

Automatic and manual features normalize into one internal definition. Manual composition is authoritative only when it explicitly names an action: configure, append, disable, or replace. A duplicate name without an action is an error.

Feature dependencies form a directed acyclic graph. A feature can access:

- its own providers;
- tokens exported by declared dependencies;
- application-level tokens intentionally made global.

Implicit access to every provider is prohibited. Diagnostics show the requesting feature, token, candidate owner, and missing declaration.

## Provider graph

Provider forms:

| Form | Use |
| --- | --- |
| value | Existing immutable/simple value |
| factory | Function with declared dependencies; may be async and disposable |
| class | Constructor with declared dependencies |
| alias | One token resolves to another token |
| existing instance | Externally created resource with explicit ownership/disposal policy |

Resolution is automatic once metadata is registered. The container compiles a resolver per token so runtime lookups do not repeatedly traverse definitions.

### Scopes

- Application singleton: one instance per application; default for resource/services.
- Transient: new value per resolution; suitable for cheap stateful helpers.
- Request: one per request context; opt-in and supplied by HTTP integration.

A singleton cannot depend on a request-scoped provider because that would capture request state. The graph validator reports the scope path before startup.

### Disposal

A provider may expose an explicit disposer through its definition or implement a small standard disposal contract such as Symbol.asyncDispose where the supported Node baseline permits. The exact public spelling remains pending runtime support. The container records successful initialization and disposes only those instances.

Disposal order is reverse topological order, bounded by an application shutdown deadline. Timeouts are logged with provider identity; shutdown continues so one stuck resource cannot prevent all cleanup.

### Avoiding reflection

TypeScript types disappear at runtime, while emitted constructor metadata requires decorators and often produces ambiguous interface tokens. RovixJS therefore proposes explicit provider metadata plus optional generated manifests. This is more reliable across TypeScript, JavaScript, ESM, CJS, bundlers, and minifiers.

The concise authoring syntax is PENDING. Phase 06 must compare plain provider objects, static class metadata, factory helpers, and build-time extraction using realistic applications.

## Configuration

Configuration is merged in deterministic precedence:

1. framework/feature defaults;
2. declared local configuration files;
3. environment variables;
4. explicit bootstrap overrides.

Every feature owns a namespace/schema and can expose a typed view. Validation occurs before infrastructure connects. Unknown keys may be rejected or warned according to schema policy; production defaults should be strict.

Configuration becomes an immutable snapshot after validation. Reload is deliberately limited: a key must declare reload support and its consumer must implement atomic update behavior. Database URLs, provider graphs, and route definitions are restart-bound by default.

Secret fields carry redaction metadata. Diagnostics may say that a key came from an environment variable, but never record its value.

## Error model

Base framework errors use stable machine-readable codes and preserve causes. They avoid a large inheritance tree. Request-safe errors can opt into a public status/title/detail; everything else is a 500 response in production.

Error ownership:

- core: lifecycle, graph, configuration, and feature errors;
- router: invalid/conflicting route and manifest errors;
- HTTP: request, body, response, abort, and adapter errors;
- optional package: its own stable namespace;
- application: custom codes/payload subject to central exposure policy.

The error handler is a boundary, not a recovery mechanism for corrupted process state. Fatal process errors trigger controlled shutdown.

## Concurrency and isolation

No mutable application state lives in module-level singletons. Multiple applications may coexist for tests or multi-tenant hosts. Any process-wide facility must be explicitly registered and document ownership.

Initialization may run independent graph branches concurrently only when ordering and deterministic diagnostics are preserved. Sequential initialization is the safe initial behavior; concurrency should be introduced only after startup profiles justify it.

## Diagnostics

All architectural failures should include:

- a stable diagnostic code;
- concise summary;
- owning feature/package;
- source location where available;
- dependency/route/config path;
- safe remediation advice;
- a redacted structured representation for tools.

The CLI and VS Code extension should consume the structured representation rather than parse human text.

## Non-goals

The core is not an ORM abstraction, service locator, global event bus, deployment orchestrator, frontend framework, code generator, or replacement for edge infrastructure. It does not promise transparent distributed transactions or live replacement of arbitrary server modules.
