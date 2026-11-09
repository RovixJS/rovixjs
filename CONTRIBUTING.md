# Contributing to RovixJS

RovixJS is currently in Phase 02. Contributions must preserve the approved Phase 01 architecture and must not implement Phase 03 or later runtime behavior.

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
- Add a Changeset only when versioned public packages and a release policy exist. Phase 02 packages are private and excluded from versioning.

## Generated artifacts

Do not commit `node_modules`, `dist`, coverage reports, TypeScript build-info files, temporary package tarballs, or local environment files.
