# RovixJS Agent Instructions

This file is the mandatory starting point for every AI coding agent working in this repository, including OpenAI Codex, Google Gemini, Google Antigravity, and future agents.

## Source of truth

Treat the repository documentation and verified implementation as the source of truth. Previous chat history, summaries from another agent, and undocumented assumptions are not authoritative.

Use these sources in this order:

1. `AGENTS.md` for working rules and handoff requirements.
2. `ROVIXJS_MASTER_SPEC.md` for requirement IDs and their approval status.
3. `docs/architecture/DECISIONS.md` and the linked ADRs for decision status and rationale.
4. `docs/architecture/ARCHITECTURE.md` for the canonical architecture summary.
5. `PROJECT_STATUS.md` for verified implementation status, limitations, and the latest completed phase.
6. `ROADMAP.md` for sequencing and phase dependencies.
7. Relevant development reports, package documentation, source code, tests, and configuration for implementation evidence.

Implementation does not silently promote a `PROPOSED`, `PENDING`, or `DEFERRED` requirement. If documentation and code disagree, inspect the relevant history and ADRs, identify the conflict, and stop before making an architectural assumption.

## Required startup sequence

Before implementing a task:

1. Read this file, `PROJECT_STATUS.md`, `docs/architecture/ARCHITECTURE.md`, `docs/architecture/DECISIONS.md`, and the relevant section of `ROADMAP.md`.
2. Read the relevant requirements in `ROVIXJS_MASTER_SPEC.md`, linked ADRs, development report, package README, source, and tests.
3. Inspect the workspace scripts and package dependency graph when the task can affect builds, exports, or boundaries.
4. Inspect `git status` and preserve unrelated user changes.
5. State assumptions and unresolved questions. Do not use a prior conversation as evidence.

For a documentation-only task, verify claims against code and tests but do not modify implementation files. For an implementation task, update the corresponding tests and canonical status documents in the same change when their claims change.

## Architecture protection

- Never independently redesign, replace, or declare approval of the architecture.
- Never introduce NestJS-style Controller/Service/Module layering, mandatory decorators, reflection-heavy dependency injection, excessive inheritance, or framework-specific ceremony unless the owner explicitly approves a recorded decision.
- Preserve RovixJS's feature-oriented, function-first identity. Use classes where lifecycle, state, constructor injection, or substitutability makes them clearer.
- Keep the mandatory core lightweight. Dependency-heavy capabilities belong in justified optional packages or adapters.
- Preserve transport neutrality in shared HTTP, routing, middleware, and application contracts. Engine-native behavior stays in an adapter and must not silently leak into portable APIs.
- Respect package boundaries and inward dependency direction. Currently: `router -> http`, `node -> http`, and `node -> core`; `core` imports none of HTTP, Router, Node, engines, ORMs, or optional integrations.
- Do not add a package without a distinct optional dependency, installation, platform, security, compatibility, or release-cadence boundary. Do not scaffold empty packages.
- Precompute graphs, routes, middleware, and schemas at startup where practical. Avoid request-time reflection, discovery, sorting, or repeated composition.
- Keep application state isolated. Do not add mutable global containers or application singletons.

The approved product direction includes:

- Node.js as the primary runtime, with TypeScript-first development and supported JavaScript usage;
- a lightweight mandatory core with optional modules;
- feature-oriented applications;
- simple constructor-based DI with automatic resolution and explicit overrides, with final public syntax still owner-gated;
- hybrid registration: useful automatic defaults plus explicit manual registration and overrides;
- developer-selected database adapters, including complete Prisma and Drizzle integrations;
- built-in validation support plus external validation adapters;
- built-in and customizable centralized error handling;
- an official Pino logging integration without forcing Pino into the mandatory core;
- built-in testing support;
- an official interactive and non-interactive `npx` CLI that generates a complete runnable project, including the selected database integration;
- production-oriented security, performance, memory efficiency, and developer experience;
- transport-neutral HTTP contracts and the Phase 05 manual routing/middleware engine.

These directions are constraints, not permission to invent unresolved APIs.

## Current decision gates

The latest completed delivery is Phase 05. Do not start Phase 06 or another phase unless the assigned task explicitly authorizes it.

Two Phase 05 follow-ups require explicit owner approval before implementation or finalization:

- `ROUTE-010`: final file-based routing and public manual-routing syntax.
- `OPEN-004`: production route-manifest syntax and schema.

Also preserve every other `PENDING` or partially accepted item listed in `docs/architecture/DECISIONS.md`. A prototype, passing test, or existing private `0.0.0` API is implementation evidence, not architectural approval or a public compatibility promise.

## Development rules

- Read the relevant implementation, tests, ADRs, and documentation before editing.
- Follow strict TypeScript and the existing ESM, export-map, formatting, and lint conventions.
- Prefer small, explicit, maintainable changes over new abstractions, dependencies, boilerplate, or terminology.
- Prioritize security, performance, bounded resource use, memory efficiency, developer experience, and clear diagnostics.
- Maintain backward compatibility unless a breaking change is explicitly approved and documented.
- Never silently remove behavior, exports, tests, validation, security controls, or error information.
- Do not add runtime dependencies without package-level need, dependency review, and architectural justification.
- Preserve stable error causality while keeping client-visible and structured diagnostics free of secrets.
- Keep hot paths allocation-conscious and non-blocking. Document unavoidable synchronous startup or tooling work.

## Decision management

- Do not independently resolve a `PENDING` decision or promote a proposal to accepted.
- Before a significant architectural change, document the problem, constraints, alternatives, dependency effects, security/performance consequences, compatibility plan, and reversal path.
- Obtain owner approval before implementation when the change crosses an unresolved decision gate.
- Once approved, update the master requirement status, decision index, relevant ADR, architecture summary, roadmap/status documents, and implementation documentation consistently.
- Never rewrite or delete historical ADRs. Supersede them with a new ADR and explicit links.
- Clearly label assumptions, prototypes, limitations, and unresolved questions.

## Quality assurance

Add tests proportionate to the change, including edge cases, invalid input, concurrency, cleanup, and failure paths where relevant. Use the root scripts as the normal validation interface:

```sh
pnpm format:check
pnpm lint
pnpm typecheck
pnpm build
pnpm test
pnpm validate:packages
pnpm validate:workspace
pnpm validate
git diff --check
```

Run the full `pnpm validate` gate for implementation, dependency, build, export, or package-boundary changes. For narrowly scoped documentation changes, at minimum run formatting checks, link/path checks appropriate to the change, and `git diff --check`; run broader validation when documentation changes executable examples or configuration.

Never claim a command, test, coverage result, benchmark, build, or compatibility check passed unless it was actually run in the current worktree or is clearly labeled as historical evidence with its source. Do not invent numeric gates. Do not commit or push an unverified implementation.

## Documentation and handoff

When work changes project reality, update the relevant canonical documents:

- architecture or boundaries: `docs/architecture/ARCHITECTURE.md`;
- decision status: `docs/architecture/DECISIONS.md` and the relevant ADR;
- implementation status or limitations: `PROJECT_STATUS.md`;
- sequencing or phase status: `ROADMAP.md`;
- detailed delivery evidence: the relevant `docs/development/` report.

A handoff must state the scope, files changed, decisions preserved or requested, checks actually run with results, remaining limitations, and current Git status. A fresh agent must be able to continue from repository state alone.

## Git safety

- Preserve history. Never reset, force-push, rebase shared history, rewrite commits, or discard unrelated changes without explicit approval.
- Keep changes focused on the assigned task and do not overwrite concurrent user work.
- Review the final diff before handoff.
- Do not commit, tag, publish, or push unless explicitly requested.
- Report commit hashes, branch state, and push status exactly. Distinguish an uncommitted worktree from a committed or pushed change.
