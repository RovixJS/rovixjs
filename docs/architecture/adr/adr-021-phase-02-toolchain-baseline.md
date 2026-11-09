# ADR-021: Phase 02 toolchain baseline

Status: Proposed architecture; provisionally implemented for Phase 02  
Date: 2026-11-09  
Requirements: `BUILD-001` through `BUILD-016`, `TEST-001`, `TEST-002`, `TEST-007`

## Context

Phase 02 needs a reproducible, strict development substrate without treating pending runtime and distribution choices as approved. Multiple transform pipelines would add module and source-map risk before any framework behavior exists.

## Decision

Provisionally implement:

- pnpm workspaces with one lockfile and no task orchestrator;
- strict TypeScript project references with `tsc` as the JavaScript, declaration, and type-check authority;
- ESM-only package output with explicit exports and no CommonJS claim;
- ESLint flat configuration with type-aware TypeScript rules and Prettier for layout;
- Vitest configuration plus real linked and packed consumer processes;
- Changesets configuration with private-package versioning and publication disabled;
- GitHub Actions validation without publishing or release credentials.

Do not install Babel, Webpack, direct esbuild, Rollup, tsup, or SWC during Phase 02. Their evaluations and future evidence gates are recorded in `docs/development/toolchain.md`.

## Consequences

There is one compilation path and every current package produces native ESM JavaScript, declarations, declaration maps, and source maps. Packed consumers catch export or monorepo-linking mistakes. CLI/deployment bundling remains available later without burdening framework libraries now.

The minimum consumer Node.js version, CommonJS support, supported operating-system matrix, coverage thresholds, final package identities, and release metadata remain pending. Provisional implementation does not change the statuses of ADR-011 through ADR-014 or any `PROPOSED`/`PENDING` master-spec entry.

## Reversal

An approved later ADR may change compiler/module settings or add a targeted transform/bundling tool. It must retain `tsc` declaration/type authority, package-consumer tests, and a documented migration path.
