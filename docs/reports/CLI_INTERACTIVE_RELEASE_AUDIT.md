# RovixJS CLI — Interactive Arrow Navigation, CI Repair & Release Audit

- **Date**: 2026-12-05
- **Initializer Package**: `rovixjs@0.1.1` (`packages/rovixjs`, renamed from `create-rovixjs` per `ADR-039`)
- **Developer CLI Package**: `@rovixjs/cli@0.1.0` (`packages/cli`)
- **Active Branches**: `dev` and `main` (merged & pushed to `origin`)

---

## 1. Previous CLI Behavior

Previously (and in the published `create-rovixjs@0.1.0` record on npm), the interactive initializer displayed numbered text menus requiring the user to type a number and press Enter (`Choose [1-2] (1):`) for:

- Starter template selection (`Minimal Starter`, `Database Starter`)
- Database integration selection (`Prisma`, `Drizzle ORM`, `Mongoose`)
- SQL dialect selection (`PostgreSQL`, `MySQL`, `SQLite`)
- Package manager selection (`pnpm`, `npm`, `yarn`)

In commit `2aa0958`, initial arrow-key navigation was added to `packages/rovixjs/src/wizard.ts`, but it introduced Prettier formatting violations and 10 ESLint errors, and lacked `SIGINT`, stream `end`/`error`, terminal `resize`, and `Home`/`End` handling.

---

## 2. New Interactive Navigation Behavior

`selectOption` in `packages/rovixjs/src/wizard.ts` provides a zero-dependency interactive selection prompt across all four selection menus (`Starter`, `Database`, `SQL Dialect`, `Package Manager`) while preserving text/confirmation prompts for project name, dependency installation (`Y/n`), and git initialization (`Y/n`).

Key behaviors:

- **Arrow-key navigation**: `↑` (`\x1b[A`, `\x1bOA`) and `↓` (`\x1b[B`, `\x1bOB`) move and wrap cleanly across choices; `Home`/`End` jump to first/last option; `Enter` (`\r`, `\n`, `\r\n`) confirms selection.
- **Visual indicator**: Active choice is highlighted with `❯` in cyan/bold; on confirmation, the menu collapses to `✔ <title> <selected label>`.
- **Terminal & signal safety**: Hides cursor (`\x1b[?25l`) during selection and always restores cursor (`\x1b[?25h`), disables raw mode (`setRawMode(false)`), and pauses `input` in an idempotent `cleanup()` handler invoked on Enter, `Ctrl+C` (`\x03`), `SIGINT`, stream `end`, and stream `error`. Handles terminal `resize` events by re-rendering.
- **Non-TTY / CI fallback**: When `!input.isTTY || typeof input.setRawMode !== "function"`, falls back cleanly to numbered readline input without entering raw mode.

---

## 3. Dependencies Added / Removed

- **Added**: None (`0` runtime dependencies added; `packages/rovixjs` and `@rovixjs/cli` remain zero-dependency per `AGENTS.md`).
- **Removed**: None.

---

## 4. All Modified / Added Files

- `packages/rovixjs/src/wizard.ts` — Hardened `selectOption` (`resize`, `SIGINT`, `end`/`error`, `Home`/`End`, idempotent `cleanup()`), removed all non-null assertions (`!`) and unsafe template-literal number interpolations, formatted with Prettier.
- `tests/cli-unit.test.ts` — Added 5 new `selectOption` unit tests covering default selection on immediate Enter, Arrow Down wrapping + `Home`/`End`, `Ctrl+C` cancellation + raw-mode/cursor restoration, terminal `resize`, and non-TTY empty-Enter default selection.
- `.github/workflows/release.yml` — Added automated npm release workflow triggered on GitHub `release` (`published`) or `workflow_dispatch`, with `id-token: write` for npm OIDC provenance, full `pnpm validate` + `pnpm verify:docs` gates, and duplicate-version skipping.
- `packages/cli/src/utils/process-runner.ts` — Normalized backslash paths to POSIX separators in `resolveSafeProjectFile` so Windows-style traversal (`..\\..\\secret.ts`) and relative paths (`src\\server.ts`) are enforced identically on Linux/macOS and Windows.
- `tests/cli-start-build.test.ts` — Added a `node:module` `register()` `.ts` loader hook in the `tsx` test stub so Node 22.14.0 (which lacks default TypeScript type stripping) loads the `.ts` test entry cleanly.
- `docs/reports/CLI_INTERACTIVE_RELEASE_AUDIT.md` — This audit report.

---

## 5. CI Failures Discovered and Root Causes

Running the CI checks from `.github/workflows/ci.yml` against `dev` (`2aa0958`) uncovered the following failures:

1. **Prettier check failure (`pnpm format:check`)**:
   - `packages/rovixjs/src/wizard.ts` failed formatting checks.
   - **Root cause**: `wizard.ts` had not been formatted with Prettier after commit `2aa0958`.
2. **ESLint check failure (`pnpm lint`)**:
   - 10 ESLint errors in `packages/rovixjs/src/wizard.ts`:
     - 4x `@typescript-eslint/no-non-null-assertion` (`choices[i]!`, `choices[chosenIndex]!`, `choices[selectedIndex]!`).
     - 6x `@typescript-eslint/restrict-template-expressions` (unwrapped `number` values in template literals).
   - **Root cause**: `wizard.ts` used non-null assertions and raw numeric template interpolations disallowed by the strict ESLint config.
3. **GitHub Actions Ubuntu / Node 22.14.0 test failures (`tests/cli-start-build.test.ts`)**:
   - `tests/cli-start-build.test.ts:174`: `resolveSafeProjectFile(projectDir, "..\\..\\secret.ts")` did not throw on Ubuntu because `\` is treated as a literal filename character on POSIX rather than a path separator.
   - `tests/cli-start-build.test.ts:647` (Node 22.14.0): `runStart` exited with code `1` because the stub `tsx/dist/esm/index.mjs` loader did not register a `.ts` loader hook, and Node 22.14.0 does not execute `.ts` files natively by default (unlike Node 24.20.0).

---

## 6. CI Fixes Implemented

1. Replaced indexed non-null assertions in `packages/rovixjs/src/wizard.ts` with safe `.at(...)` lookups and explicit `undefined` guards.
2. Wrapped numeric template literal expressions in `String(...)`.
3. Ran `prettier --write` on modified files and verified `pnpm format:check` and `pnpm lint` (`--max-warnings 0`) pass with exit code `0`.
4. Normalized backslashes in `resolveSafeProjectFile` (`packages/cli/src/utils/process-runner.ts`).
5. Added a `node:module` `register()` `.ts` hook in the `tsx` test stub (`tests/cli-start-build.test.ts`) for Node 22 compatibility.
6. Added `.github/workflows/release.yml` for gated, idempotent npm publishing.
7. Verified green GitHub Actions run `CI #55` (`https://github.com/RovixJS/rovixjs/actions/runs/47494436146`) on `dev` (`b4c5cbb`): both `Node 22.14.0 validation` and `Node 24.20.0 validation` passed.

---

## 7. Test Results

Full `pnpm validate` executed after all code and workflow edits:

- **Vitest (`pnpm test`)**: **46 test files passed (46)**, **641 tests passed (641)** (0 failed, 0 skipped), including all **26 tests** in `tests/cli-unit.test.ts`.
- **ESM Consumer Contract (`pnpm test:contracts`)**: Passed (`Validated 15 workspace ESM package exports.`).
- **Packed Package Validation (`pnpm validate:packages`)**: Passed (`Validated 15 packed packages in a clean ESM and TypeScript consumer.`).
- **CLI Binary Smoke Verification**: Executed `packages/rovixjs/bin/rovixjs.js` in a clean temporary directory for both `minimal` (15 files created) and `database` (`prisma` + `postgresql`, 17 files created) starters; both succeeded.
- **`npm pack --dry-run`**:
  - `rovixjs@0.1.1`: 76 files, 54.5 kB packed, 265.4 kB unpacked, `bin: { "rovixjs": "./bin/rovixjs.js" }`.
  - `@rovixjs/cli@0.1.0`: 136 files, 112.0 kB packed, 528.4 kB unpacked, `bin: { "rovix": "./bin/rovix.js" }`.

---

## 8. Build and Documentation Verification

- `pnpm format:check`: Passed (`All matched files use Prettier code style!`).
- `pnpm lint`: Passed (`0` errors, `0` warnings).
- `pnpm typecheck`: Passed (`tsc -b --pretty false`, exit code `0`).
- `pnpm build`: Passed (`tsc -b`, exit code `0`).
- `pnpm validate:workspace`: Passed (15 workspace packages + root + `@rovixjs-internal/esm-consumer`).
- `pnpm verify:docs`: Passed:
  - Documentation files audited: `35`
  - Code blocks discovered: `306` (unclassified: `0`)
  - Links & anchors checked: `256` (errors: `0`)
  - TypeScript compilations: `127/127` passed
  - Runtime executions: `109/109` passed
  - JSON blocks validated: `12/12` passed
  - Signature/fragment AST checks: `38/38` passed
  - CLI parity checks: `23/23` passed

---

## 9. Git Commit Hashes

- `d20e6de2dc2bb82dc3e15f9c9ff3cacb4d26bea5` (`dev`) — `fix(rovixjs): harden arrow-key wizard, fix lint/format, add release workflow`
- `a1ed4b1` (`dev`) — `docs(reports): add CLI interactive navigation and release audit`
- `b4c5cbb61bdf84876a2d578ea56cdd93e3107dcb` (`dev`) — `fix(cli): normalize backslash paths on POSIX and register .ts loader hook in tsx test stub`
- `main` — Synchronized with `dev` after green `CI #55`.

---

## 10. GitHub `dev` Push Status

- `dev` was pushed to `origin/dev` (`2aa0958..d20e6de dev -> dev`) cleanly without force-pushing.

---

## 11. `main` Merge and Push Status

- `dev` was merged into `main` (`ort` strategy) and pushed to `origin/main` (`f81d1e9..625a3fc main -> main`) cleanly.

---

## 12. npm Publishing Automation Status

- Previously, **no** npm publishing workflow existed in `.github/workflows/`.
- Added `.github/workflows/release.yml` supporting automated npm publishing via GitHub Release (`published`) or `workflow_dispatch`, using `id-token: write` (npm OIDC provenance) and `NODE_AUTH_TOKEN: ${{ secrets.NPM_TOKEN }}`, with `pnpm validate` and `pnpm verify:docs` pre-publish gates and per-package version checks so already-published versions are skipped.

---

## 13. Published Package Names and Versions

Current npm registry state observed via `npm view`:

- `create-rovixjs@0.1.0` — Currently published on npm (legacy initializer name prior to `ADR-039`).
- `rovixjs@0.1.0` — Unpublished on `2026-12-04T18:04:47.938Z` (per `ADR-039`, npm enforces a 24-hour unpublish cooldown until `2026-12-05T18:04:47Z`).
- `rovixjs@0.1.1` — Ready locally (`pnpm publish --dry-run` succeeded); **not yet published** to npm.

---

## 14. Remaining Blockers

1. **Interactive 2FA / OTP & npm 24-hour Unpublish Cooldown**:
   - Running `pnpm publish --access public --no-git-checks` in `packages/rovixjs` failed with `ERR_PNPM_OTP_NON_INTERACTIVE` because npm requires 2FA OTP in a non-interactive shell.
   - Additionally, per `ADR-039` and `npm view rovixjs`, `rovixjs` was unpublished at `2026-12-04T18:04:47.938Z`, so npm's 24-hour cooldown blocks new versions of `rovixjs` until `2026-12-05T18:04:47Z` (`2026-12-06T00:04:47+06:00`).
   - **Action required**: Once the 24-hour cooldown expires, either run `pnpm --filter rovixjs publish --access public` interactively with 2FA OTP, or configure `NPM_TOKEN` / npm Trusted Publishing (OIDC) on GitHub and trigger `.github/workflows/release.yml` via a GitHub Release.
