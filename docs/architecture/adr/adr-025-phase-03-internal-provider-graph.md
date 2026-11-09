# ADR-025: Phase 03 internal provider graph

Status: Proposed architecture; provisionally implemented for Phase 03
Date: 2026-11-09
Requirements: `ARCH-003`, `ARCH-007`, `CORE-004`, `CORE-005`, `CORE-006`, `DI-001` through `DI-007`, `PERF-002`

## Context

Phase 04 needs ordered internal services, but the final public provider and feature ergonomics explicitly wait for realistic routing and application evidence in Phase 06. Phase 03 must prove automatic dependency resolution, construction, initialization, ownership, rollback, and diagnostics without freezing a developer-facing DI syntax.

## Decision

Implement a package-internal registry and compiled graph:

- definitions use explicit tokens and dependency arrays; runtime reflection and decorator metadata are absent;
- internal value, factory, class, and alias forms exercise the proposed construction needs without exporting them from the package entry point;
- compilation closes registration, rejects duplicates, validates every dependency, detects cycles with a complete token path, and computes a stable topological order using registration order as the tie-breaker;
- resolution caches one value per definition for this Phase 03 internal graph;
- class construction uses the explicit dependency order and normal constructor invocation;
- factory/class providers are container-owned by default; value providers are externally owned by default; an explicit lifecycle disposer controls cleanup;
- successful construction registers owned disposal before optional provider initialization, so partial provider startup rolls back safely;
- application instances own their registry, graph, values, and resource manager; there is no mutable module-level container.

The source file is under `src/internal`, is not re-exported by `src/index.ts`, and is blocked as a package subpath by the package export map. `stripInternal` removes the integration-only application factory from public declarations.

## Consequences

Phase 03 validates dependency ordering and failure semantics while keeping public DI decisions reversible. Graph work occurs once during startup, not on a request path.

Scopes, feature visibility, overrides, final providers, request caches, generated manifests, and concise metadata syntax are not implemented. The current singleton behavior and definition shapes are internal evidence, not a compatibility promise.

## Performance considerations

Compilation is depth-first `O(V + E)` time with maps/sets proportional to providers and edges. Initialization is one topological traversal. No repeated graph walk, constructor inspection, or reflection occurs after compilation.

## Reversal

Phase 06 may replace all internal definition shapes. It must retain explicit non-decorator metadata, early missing/cycle diagnostics, isolated application ownership, compiled resolution, and reverse dependency-safe disposal.
