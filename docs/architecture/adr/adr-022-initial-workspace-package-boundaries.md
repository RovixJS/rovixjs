# ADR-022: Initial workspace package boundaries

Status: Proposed architecture; provisionally implemented for Phase 02  
Date: 2026-11-09  
Requirements: `PKG-001` through `PKG-004`, `PKG-032`, `ARCH-005`, `ARCH-010`

## Context

The Phase 01 package map is a target inventory, not permission to create dozens of empty packages. Phase 02 needs enough real workspace boundaries to prove independent builds, exports, and future dependency direction while avoiding premature optional APIs.

## Decision

Establish private package boundaries for `core`, `http`, `router`, and `node`, which are the foundational packages needed by Phases 03 through 05. Establish one private tooling consumer that depends on them through `workspace:*` and tests ESM export behavior.

Do not scaffold optional integrations, HTTP engines, databases, the public testing package, or the CLI package until their implementation phase supplies a real contract or vertical slice.

Use private names under `@rovixjs-internal/*` and version `0.0.0`. These names and versions are explicitly non-public placeholders.

## Consequences

The workspace exercises real multi-package builds and package boundaries without presenting empty optional modules as product capability. There are no runtime dependencies or cross-package runtime imports in Phase 02. Later phases can add explicit workspace relationships when real contracts exist.

Final package consolidation, npm scope/names, licensing, ownership, Node.js engines, and publication policy remain pending.

## Reversal

Before publication, package boundaries may be consolidated or renamed through an approved ADR and consumer migration plan. No Phase 02 placeholder identity may be treated as externally stable.
