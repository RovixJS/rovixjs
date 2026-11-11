# Contributing to RovixJS

RovixJS has completed the Phase 05 manual routing and middleware delivery. Contributions must follow [AGENTS.md](./AGENTS.md), preserve approved architecture and package direction, and stay within the explicitly assigned phase/task. Do not infer pending decisions or begin Phase 06 without owner direction.

## Prerequisites

- Node.js compatible with the pinned development tools. This is a repository-tooling constraint, not the unresolved RovixJS consumer runtime baseline.
- pnpm `12.9.1`, as pinned by the root `packageManager` field.

Install dependencies with:

```sh
pnpm install --frozen-lockfile
```

Use `pnpm install` without `--frozen-lockfile` only when intentionally changing dependencies and the lockfile in the same review.

## Validation

Run the complete local gate before submitting a change:

```sh
pnpm validate
```

Individual commands are documented in [docs/development/toolchain.md](./docs/development/toolchain.md).

## Package changes

- Keep framework runtime packages independent and ESM-first.
- Use `workspace:*` for private internal workspace dependencies.
- Do not add a package without satisfying the package-boundary rule in `docs/architecture/package-structure.md`.
- Do not add runtime dependencies to `core` without an architectural justification.
- Do not add CommonJS exports, a Node.js `engines` range, a public package name, a license, or publishing metadata until the corresponding pending decision is approved.
- Add a Changeset only when versioned public packages and a release policy exist. Current packages are private and excluded from versioning.

## Generated artifacts

Do not commit `node_modules`, `dist`, coverage reports, TypeScript build-info files, temporary package tarballs, or local environment files.
