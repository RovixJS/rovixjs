# Phase 03 Core Lifecycle Implementation

Status: Implemented and locally validated; architectural decisions remain provisional
Date: 2026-11-09
Authority: `ROVIXJS_MASTER_SPEC.md`; implementation does not change requirement status

## Scope

Phase 03 supplies the engine-independent lifecycle foundation in `packages/core`. It deliberately contains no HTTP listener, router, middleware pipeline, process signal handler, database/cache integration, feature discovery, environment loader, or finalized public DI/feature API.

## Requirement checklist

| Requirement IDs                                                   | Phase 03 work                                                                                                                                             | Verification                                                                                 |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `VISION-003` through `VISION-005`, `VISION-007`, `VISION-010`     | Keep the runtime small, explicit, dependency-free, non-reflective, and usable through one application factory.                                            | Strict build, lint, package content, and consumer checks.                                    |
| `ARCH-002`, `ARCH-003`, `ARCH-005`, `ARCH-007`, `ARCH-009`        | Function-first factory plus stateful lifecycle/resource classes; internal constructor graph; precomputed order; explicit readiness/disposal.              | Lifecycle and provider suites; no core runtime dependencies.                                 |
| `RUNTIME-001`                                                     | Await asynchronous validation, initialization, and disposal without blocking APIs.                                                                        | Async initialization/disposal tests.                                                         |
| `PKG-001`, `REL-003`                                              | Implement only core; export an allowlisted entry point and block internal subpaths.                                                                       | Workspace and packed-package consumer tests.                                                 |
| `CORE-001`                                                        | Six explicit Phase 03 states with validated transitions and no false readiness.                                                                           | Transition, success, failure, invalid-state, and race tests.                                 |
| `CORE-002`                                                        | Configuration, internal providers, resource registration, and graceful signal-neutral shutdown foundation. Feature ergonomics remain deferred.            | Integrated application/provider tests.                                                       |
| `CORE-003`                                                        | Provisionally implement the subset meaningful before HTTP: `created`, `initializing`, `ready`, `shuttingDown`, `stopped`, `failed`.                       | ADR-023 and transition tests. The larger proposed state model is not promoted.               |
| `CORE-004`, `CORE-009`                                            | Stable topological provider initialization, transactional rollback, reverse cleanup, one deadline, aggregated failures, and shared concurrent operations. | Rollback, timeout, multiple-failure, ordering, and concurrency tests.                        |
| `CORE-005`                                                        | Close internal provider registration when compilation starts.                                                                                             | Late-registration test.                                                                      |
| `CORE-006`                                                        | Store all mutable lifecycle, provider, configuration, and resource state per application.                                                                 | Multi-application isolation test.                                                            |
| `CORE-007`, `ERROR-003`, `ERROR-004`                              | Stable categorized base errors with causes, metadata-only diagnostics, and shallow specialization.                                                        | Failure-cause and diagnostic tests. HTTP exposure remains deferred.                          |
| `CORE-008`                                                        | Only the non-HTTP code/cause/context foundation is implemented. HTTP status and public exposure policy remain deferred.                                   | Phase-boundary audit.                                                                        |
| `DI-001`, `DI-002`, `DI-003`, `DI-005`, `DI-006`                  | Internal explicit-token graph with value/factory/class/alias evidence, recursive validation, cycles/missing paths, topological construction, and caching. | Provider registration, class construction, alias, missing, cycle, order, and disposal tests. |
| `DI-004`, `DI-007`, `DI-008`, `FEATURE-001` through `FEATURE-005` | Intentionally not finalized. No scopes, public metadata syntax, overrides, feature definitions, discovery, or visibility API.                             | Internal graph is absent from public entry point and public declarations.                    |
| `CONFIG-001`, `CONFIG-003`, `CONFIG-004`                          | Optional defaults/input merge, external validation callback, plain-data cloning, deep freeze, safe raw access, explicit secret paths, and redacted JSON.  | Configuration merge, validation, mutation, redaction, unsafe-value, and secret-leak tests.   |
| `CONFIG-002`, `CONFIG-005`                                        | Only defaults and explicit input are present. File/environment precedence, source diagnostics, and reload are deferred.                                   | API and dependency audit.                                                                    |
| `LOG-001`, `LOG-002`                                              | Minimal structured lifecycle boundary compatible with a later Pino adapter; no logging dependency or custom logging framework.                            | Event and logger-failure isolation test.                                                     |
| `SEC-003`, `SEC-004`, `SEC-007`                                   | Redacted diagnostics, forbidden config keys/accessors, bounded cleanup, and no arbitrary cause/config values in lifecycle logs.                           | Negative configuration, timeout, and secret serialization tests.                             |
| `PERF-002`, `PERF-004`                                            | Compile the graph once, cache provider values, use simple arrays/maps, initialize sequentially, and avoid reflection or repeated resolution.              | Design audit and build inspection. No unmeasured benchmark claim.                            |
| `TEST-001`, `TEST-002`, `TEST-006`, `TEST-007`                    | Unit/package integration tests plus linked and packed ESM/TypeScript consumers.                                                                           | Vitest, contract smoke, and package validation commands.                                     |
| `DEPLOY-003`                                                      | Provide readiness state and bounded dependency cleanup only. Traffic drain/process exit behavior remains later-phase work.                                | Lifecycle shutdown tests and phase-boundary audit.                                           |
| `ROADMAP-003`                                                     | Deliver lifecycle/config/error/provider primitives without HTTP.                                                                                          | Full Phase 03 validation and boundary audit.                                                 |

## Initialization order

1. Transition `created → initializing` and publish a metadata-only lifecycle event.
2. Merge explicit defaults/input, run the supplied validator, clone/freeze the result, and store the snapshot.
3. Register and compile the internal provider graph.
4. Construct and initialize providers sequentially in stable topological order.
5. Run the application initialization callback, which may register owned resources.
6. Transition to `ready` only after every required step succeeds.

Concurrent `initialize()` calls share one in-flight promise. Registration and graph compilation are per application; no module-level container exists.

## Rollback and disposal

Resource registration order records successful ownership acquisition. On startup failure, cleanup traverses the array backward. Every cleanup is attempted even if an earlier attempt throws. The original startup error is the `cause` of `ApplicationInitializationError`; cleanup errors are a separate ordered collection.

Shutdown and rollback use one monotonic deadline, not a full timeout per resource. Disposers receive an `AbortSignal`. An attempt is never called twice, including after failure or timeout. Shutdown after failed startup therefore changes the lifecycle to `stopped` without repeating rollback.

## Configuration and diagnostics

The snapshot accepts plain data only. Defaults and explicit input are a deliberately small source foundation; external loaders can prepare input without becoming a core dependency. Validation libraries integrate through the callback.

Secret metadata uses path segments rather than ambiguous dot strings. Raw access is explicit through `get()`. `redacted()` and JSON serialization return frozen copies with marked values replaced. Structured framework diagnostics omit causes and values; the original cause remains available for controlled programmatic inspection.

## Logging boundary

`CoreLogger` accepts structured lifecycle events at debug/info/warn/error levels. It is only an adapter seam: Pino remains an optional official integration and no formatting, transport, child logger, or request correlation API is defined in Phase 03. A logger exception is ignored so observability cannot corrupt lifecycle state.

## Performance notes

Provider compilation is `O(V + E)` and runs once. Initialization is sequential for deterministic failure and cleanup order. Resource cleanup is one reverse traversal. There is no runtime reflection, decorator metadata, global container, or dependency graph work on a future request path.

No lifecycle benchmark is added in Phase 03: numeric budgets and the stable benchmark environment remain `PENDING`, and the current suite is dominated by test-runner startup at this scale. The implementation makes no unmeasured performance claim. Phase 10 retains comprehensive baseline and regression work.

## Remaining limitations and unresolved decisions

- The final lifecycle may add configured/initialized/starting/running states when features and HTTP make them observable.
- Cleanup cancellation is cooperative; JavaScript cannot forcibly terminate a disposer that ignores its signal.
- Secret redaction protects declared paths and cannot infer undeclared secrets.
- Environment/file sources, schema adapters, source provenance, and reload are not implemented.
- Internal providers are application singletons only; public forms, scopes, feature visibility, overrides, and metadata syntax remain Phase 06 work (`DI-007`, `OPEN-005`).
- Pino itself and request logging remain optional later packages.
- Node support, npm identity, license, module compatibility, and numeric performance budgets remain pending owner decisions.

## Phase boundary

Phase 03 itself remains limited to Core and contains no HTTP imports. Phase 04 now builds on this boundary with contracts in `packages/http` and a Node adapter in `packages/node`; see the Phase 04 delivery report. `packages/router` remains a Phase 02 placeholder, and no route matcher, middleware, authentication, database adapter, CLI, extension, or website behavior is present.
