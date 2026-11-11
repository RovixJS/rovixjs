# Project Status

Last verified: 2026-11-11

Latest completed delivery: Phase 05 - Routing and Middleware Engine

Phase 05 commit: `43a9deb0c036eb948d55c5bac20d198b93ffebe9` (`feat(router): implement routing and middleware engine`)

## Current state

RovixJS is an unpublished private pnpm monorepo with four framework packages: Core, HTTP, Router, and Node. Phases 01 through 05 have delivered the architecture baseline, development toolchain, Core lifecycle foundation, HTTP/Node foundation, and manual routing/middleware engine.

Phase 05 is complete for its assigned manual-engine scope. File-route discovery and the deterministic production route-manifest compiler are not implemented because their final contracts remain owner-gated. This deferred work does not make the implemented manual router incomplete, and it must not be started by guessing the pending syntax or schema.

All current `@rovixjs-internal/*` packages are private at `0.0.0`. Their names and APIs are reversible prototypes, not public release or compatibility commitments.

## Completed phases

| Phase                               | Status    | Delivered capability                                                                                                                                                                                    | Evidence                                                                     |
| ----------------------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| 01 - Specification and architecture | Completed | Master requirement ledger, architecture proposals, decision registry, security/performance/testing/build/CLI designs, and thirteen-phase roadmap                                                        | `ROVIXJS_MASTER_SPEC.md`, `docs/architecture/`                               |
| 02 - Monorepo and toolchain         | Completed | Pinned pnpm workspace, strict TypeScript projects, ESM package boundaries, ESLint, Prettier, Vitest, Changesets configuration, CI, and linked/packed consumer validation                                | `docs/development/monorepo.md`, `docs/development/toolchain.md`, ADR-021/022 |
| 03 - Core lifecycle                 | Completed | Isolated application lifecycle, transactional initialization, rollback, bounded reverse cleanup, immutable/redacted configuration, safe errors/diagnostics, logger boundary, and private provider graph | `docs/development/phase-03-core-lifecycle.md`, ADR-023 through ADR-025       |
| 04 - HTTP integration               | Completed | Transport-neutral HTTP contracts, streaming request boundary, cancellation, dependency-free `node:http` adapter, safe error boundary, graceful drain, and Core resource/lifecycle composition           | `docs/development/phase-04-http-integration.md`, ADR-026/027                 |
| 05 - Routing and middleware         | Completed | Manual static/dynamic/catch-all matcher, conflicts and path safety, method-specific tries, compiled middleware, 400/404 behavior, and real Node/Core integration                                        | `docs/development/phase-05-routing-middleware.md`, ADR-028                   |

Implementation of a proposed design records evidence; it does not automatically change the proposal or pending status in the master specification or decision registry.

## Current capabilities

### Core

- Six-state isolated application lifecycle with coalesced initialization and shutdown.
- Immutable validated configuration with safe cloning, freezing, explicit secret paths, and redacted serialization.
- Reverse-order, exactly-once resource cleanup under one deadline with aggregated failures.
- Stable Core error codes, preserved causes, metadata-only diagnostics, and a minimal structured logger boundary.
- Private explicit-token provider graph with stable topological construction, missing/cycle diagnostics, caching, initialization, and disposal.

### HTTP and Node

- Transport-neutral request, response, handler, error-handler, middleware, server configuration, and adapter contracts.
- Streaming request bodies and cancellation without automatic buffering.
- Side-effect-free `node:http` adapter construction, asynchronous listen, real resolved addresses, retained startup causes, and idempotent/coalesced lifecycle operations.
- Safe fallback 500 behavior, customizable request error translation, and isolated error observation.
- Graceful connection drain with abort-driven forced close under Core's shutdown deadline.

### Router and middleware

- Static, dynamic, and terminal catch-all routes with deterministic precedence independent of registration order.
- Root and nested group routes, one or many methods, route IDs, metadata, and exact method matching.
- Construction-time structural conflict checks and route-definition validation.
- Safe request-target parsing, duplicate/trailing separator policy, once-decoded parameters, frozen null-prototype parameter records, and fixed malformed-target 400 behavior.
- Application, nested group, and route middleware compiled once with short-circuiting, reverse unwind, normal error recovery, and guarded continuation.
- An ordinary transport-neutral `router.handle` that works through the existing Node/Core application lifecycle.

### Quality and packaging

- Strict TypeScript, type-aware linting, formatting, project builds, V8 coverage, package export maps, linked ESM smoke tests, and clean packed ESM/TypeScript consumer tests.
- CI validation on the currently configured toolchain matrix. The matrix is evidence, not the final consumer support policy.
- No third-party framework runtime dependency in Core, HTTP, Router, or the built-in Node adapter.

## Phase 05 verification record

The Phase 05 delivery at commit `43a9deb0c036eb948d55c5bac20d198b93ffebe9` recorded:

- 83 passing Vitest tests across 8 files;
- overall V8 coverage: 87.56% statements, 79.71% branches, 89.02% functions, and 87.46% lines;
- Router V8 coverage: 86.87% statements, 82.53% branches, 88.37% functions, and 86.61% lines;
- passing formatting, lint, strict type checking, build, tests, linked/packed consumer checks, workspace/package validation, and `git diff --check`.

These figures are historical delivery evidence from `docs/development/phase-05-routing-middleware.md` and the committed coverage record. They are not coverage thresholds; exact gates remain pending under `TEST-010`.

## Deferred functionality and known limitations

- No file-route discovery or production route-manifest compiler.
- No final public manual-routing, file-routing, or manifest schema.
- No automatic HEAD/OPTIONS behavior, 405 negotiation, trailing-slash redirects, host/version constraints, or optional/constrained route parameters.
- No public DI/feature API, scopes, feature visibility, overrides, discovery, or final dependency metadata syntax.
- No body parsers/limits, expanded response streaming/files/redirects/cookies, shared request injection, or complete HTTP adapter conformance package.
- No Pino package, validation/security/auth packages, Prisma/Drizzle packages, other optional integrations, CLI/generator, documentation site, VS Code extension, or public testing package.
- No process-signal/automatic-exit integration, default HTTP engine decision, or comparative engine benchmark.
- No approved minimum Node.js version, CommonJS policy, public npm scope/names, license, support matrix, numeric performance budgets, coverage thresholds, or release policy.
- No public release exists.

## Owner approval required

- `ROUTE-010`: final file-based routing and public manual-routing syntax.
- `OPEN-004`: production route-manifest syntax and schema.

Neither decision may be implemented, finalized, or inferred from the private Phase 05 prototype without explicit owner approval. Other pending decisions are indexed in `docs/architecture/DECISIONS.md`.

## Immediate next steps

1. Obtain owner decisions for `ROUTE-010` and `OPEN-004` before any file discovery or manifest implementation.
2. Record an approved decision in the master specification, decision index, and a new or updated ADR without rewriting historical records.
3. Implement only the next explicitly assigned scope with tests and update the canonical status documents after validation.
4. Do not begin Phase 06 merely because Phase 05 is complete; Phase 06 requires an explicit task and owner direction on its pending public API decisions.
