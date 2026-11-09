# ADR-023: Phase 03 lifecycle transaction and resource ownership

Status: Proposed architecture; provisionally implemented for Phase 03
Date: 2026-11-09
Requirements: `ARCH-009`, `CORE-001` through `CORE-006`, `CORE-009`, `RUNTIME-001`, `DEPLOY-003`, `PERF-004`

## Context

Phase 03 needs deterministic initialization and shutdown before an HTTP adapter, feature compiler, or process-signal integration exists. The Phase 01 nine-state lifecycle is a target proposal that includes HTTP-specific distinctions such as `starting` and `running`. Reporting those states without the corresponding work would create false precision.

Startup can allocate resources before a later step fails. Cleanup must preserve the startup failure, continue after individual disposal failures, and cannot wait forever for an uncooperative resource.

## Decision

Provisionally implement six observable states:

    created --> initializing --> ready --> shuttingDown --> stopped
                     |                         |
                     +-------> failed <-------+
                                  |
                                  +--> shuttingDown

- `initialize()` is allowed from `created`. Concurrent calls share one promise, and calls after readiness reuse the completed promise.
- `shutdown()` is safe from `created`, `initializing`, `ready`, or startup `failed`. Concurrent and repeated calls share one promise or resolve after a successful stop.
- Shutdown requested during initialization waits for that transaction to settle, then cleans up.
- Initialization failure stops later work, disposes every registered resource in reverse registration order, records all cleanup failures, and throws an `ApplicationInitializationError` whose `cause` is the original failure.
- A resource is marked attempted before its disposer runs. Disposal, including a failed or timed-out attempt, is exactly once.
- All resources share one monotonic cleanup deadline. Each disposer receives an `AbortSignal`; timeout aborts the signal, records a typed failure, and cleanup proceeds to the remaining entries without extending the total deadline.
- A provider-created instance is registered for cleanup immediately after construction and before its initializer runs. This also cleans an instance whose own initialization fails after allocating state.
- Resource labels are diagnostic metadata and must not contain secrets.

The core API remains signal-neutral. `SIGTERM`, `SIGINT`, process exits, HTTP draining, and accepting/refusing traffic belong to `packages/node` and the Phase 04 adapter lifecycle.

## Consequences

The lifecycle has no invalid intermediate success state: `ready` means all Phase 03 initialization completed. Startup rollback is predictable and bounded, and one broken disposer cannot hide the primary startup error or prevent later cleanup attempts.

A timed-out JavaScript promise cannot be forcefully terminated. Aborting the supplied signal is cooperative; the underlying operation may continue if an adapter ignores it. Exactly-once semantics deliberately avoid a second automatic call whose effects may duplicate a partially completed cleanup.

`configured`, `initialized`, `starting`, and `running` remain unimplemented proposals. Later phases may add them only when their transitions correspond to configuration/feature compilation and transport behavior.

## Performance considerations

Initialization and cleanup are sequential to preserve deterministic diagnostics and resource ordering. Resource registration is an array append; cleanup is one reverse traversal. Concurrent branch initialization is deferred until profiles show startup benefit that justifies more complex rollback ordering.

## Reversal

Later accepted ADRs may add observable states or cancellation contracts. They must preserve shared in-flight operations, original failure causality, reverse exactly-once cleanup, and a bounded overall shutdown.
