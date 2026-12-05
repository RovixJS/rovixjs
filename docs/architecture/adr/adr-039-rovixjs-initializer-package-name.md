# ADR-039: RovixJS Initializer Package Name

- **Status**: Accepted
- **Date**: 2026-12-05
- **Authority**: Explicit project-owner approval; `ROVIXJS_MASTER_SPEC.md` (`VISION-001`, `CLI-001` through `CLI-009`, `REL-001` through `REL-005`)
- **Supersedes**: The initializer package-name, executable-name, and invocation clauses of ADR-032, ADR-036, and ADR-038. All other decisions in those ADRs remain active.

---

## Context

The Phase 09 initializer was originally released as the unscoped npm package `create-rovixjs`. The project owner selected the shorter permanent package identity `rovixjs` for the public initializer.

npm package names determine npmjs.com URLs and page headings; an existing package cannot be renamed in place. The replacement must therefore be published as a distinct package at `https://www.npmjs.com/package/rovixjs`. The previously published `create-rovixjs` record remains a separate compatibility record.

The name and version combination `rovixjs@0.1.0` was published and then unpublished on 2026-12-04. npm does not permit reuse of an unpublished name/version combination and blocks new versions of a fully unpublished package for 24 hours. The first replacement release is consequently `rovixjs@0.1.1`.

## Decision

1. The official standalone initializer package is `rovixjs`, located at `packages/rovixjs`.
2. Its executable is `rovixjs`, invoked primarily as:

   ```sh
   npx rovixjs@latest my-app
   ```

   Equivalent direct-package execution through `pnpm dlx` and `yarn dlx` is supported.

3. The initializer remains separate from the ongoing developer CLI package `@rovixjs/cli`, whose executable remains `rovix`.
4. `rovixjs@0.1.1` is the first publishable replacement version. The other public framework packages remain at `0.1.0` until their next coordinated release.
5. `create-rovixjs@0.1.0` must remain installable until `rovixjs` has been published and verified. It may then be deprecated with a migration message pointing to `rovixjs`; it must not be unpublished as part of this migration.
6. Historical Phase 09 delivery reports retain the original `create-rovixjs` name as immutable evidence. Current documentation, package validation, examples, and tooling use `rovixjs`.

## Consequences

- The npm page for the new identity is `/package/rovixjs`; `/package/create-rovixjs` cannot display the new package name.
- `npm create rovixjs` and `pnpm create rovixjs` resolve the conventional `create-rovixjs` package and are no longer canonical commands. Documentation uses direct `npx`/`dlx` execution.
- Release automation and package tests must allow the initializer version to differ temporarily from the coordinated `@rovixjs/*` version.
- Deprecation of the old package is ordered after successful replacement publication so users always retain a working initializer.

## Validation and rollback

- Validate the renamed workspace package through formatting, linting, strict type checking, builds, unit tests, consumer contracts, packed-package checks, workspace checks, and documentation verification.
- Verify `npm view rovixjs` after publication before deprecating `create-rovixjs`.
- If replacement publication fails, retain `create-rovixjs@0.1.0` without deprecation and retry `rovixjs` with the same repository commit after the registry gate clears.
