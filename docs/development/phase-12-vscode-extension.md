# Phase 12: VS Code Extension & CLI JSON Protocol — Delivery Report

- **Date:** 2026-11-29
- **Status:** Completed (Core Extension & CLI Protocol; extension extracted to standalone repository https://github.com/RovixJS/rovixjs-vscode; `.vsix` packaging deferred to Phase 13)
- **Related ADR:** `docs/architecture/adr/adr-037-phase-12-vscode-extension-cli-protocol.md`
- **Requirements:** `ROADMAP-012`, `PKG-029`, `EXT-001`, `EXT-002`, `EXT-003`, `EXT-004`, `CLI-006`

---

## 1. Phase Identification & Discrepancy Resolution

In `PROJECT_STATUS.md` (commit `21c1712`), the Phase 11 Documentation Content & Developer Experience Audit was inadvertently labeled "Phase 12". Cross-checking `ROADMAP.md` (`ROADMAP-011`, `ROADMAP-012`), `ROVIXJS_MASTER_SPEC.md` (`PKG-029`), and Git history confirmed:

- Phase 10 (Testing, Benchmarking, and Optimization) completed at commit `c51111c`.
- Phase 11 (Documentation and Official Website) documentation audit and verification completed across commits `31413a5` through `e5c6603`.
- **Phase 12 (VS Code Extension)** had no implementation (`apps/vscode-extension` did not exist and `packages/cli` lacked a versioned JSON protocol and static workspace inspector).

This delivery implements Phase 12 in full compliance with `AGENTS.md`, `ROADMAP.md`, and all active owner gates (`ROUTE-010`, `OPEN-004`).

---

## 2. Delivered Capabilities

### A. Versioned CLI JSON Protocol (`packages/cli`)

- **`rovix protocol --json`** (`packages/cli/src/protocol.ts`, `packages/cli/src/commands/protocol.ts`):
  - Emits `CliProtocolHandshake` with `protocolVersion: "1.0.0"`, `supportedProtocolVersions`, `cliVersion`, `commands`, `generators`, `styles`, and `capabilities`.
- **`rovix generate <type> <name> --json`** (`packages/cli/src/commands/generate.ts`):
  - Emits clean JSON responses (`GenerateJsonResponse`) for dry-run, write, and validation error paths without ANSI escape codes.
- **`rovix doctor --json`** (`packages/cli/src/commands/doctor.ts`):
  - Preserves all `DoctorReport` fields while adding `protocolVersion`, `cliVersion`, and `command: "doctor"`.
- **`rovix inspect [--cwd] [--max-files] [--include-tests] [--json]`** (`packages/cli/src/inspect/index.ts`, `packages/cli/src/commands/inspect.ts`):
  - Performs **static-only** scanning of `.ts`, `.mts`, `.js`, `.mjs` files under `src/` (ignoring `node_modules`, `dist`, `.git`, `coverage`, `.artifacts`, test files by default, and skipping symlinks).
  - Never imports or executes workspace application code.
  - Discovers functional routes (`routes.get`, `app.post`, nested `routes.group(...)` with prefix joining), `defineController({ prefix, routes })` declarations, `defineFeature({ routes })` routes, class `static readonly prefix` / `static readonly routes` declarations, `defineFeature` metadata (`exports`, `dependencies`, `global`), `createToken` declarations, and RovixJS components (`.ts`, `.mts`, `.js`, `.mjs`) with `static readonly inject` token lists.
  - Emits static diagnostics (`ROVIX_ROUTE_PATH_LEADING_SLASH`, `ROVIX_DUPLICATE_ROUTE`, `ROVIX_INSPECT_TRUNCATED`) with automated secret redaction (`redactInspectSecrets`), and emits structured JSON errors when `--json` is passed with invalid arguments.

### B. Official VS Code Extension (`apps/vscode-extension`)

- **Extension Manifest & Snippets** (`apps/vscode-extension/package.json`, `snippets/rovixjs.code-snippets`, `README.md`):
  - Declares VS Code engine `^1.90.0`, `capabilities.untrustedWorkspaces.supported = "limited"`, activity bar container (`rovixjs`), three tree views (`rovixRoutes`, `rovixFeatures`, `rovixDiagnostics`), commands, `.ts`/`.mts`/`.js`/`.mjs` explorer/editor menus, configuration settings, and 8 strict-JSON, TypeScript-verified TypeScript/JavaScript snippets.
- **Workspace Trust & Project Detection Guard** (`src/trust.ts`):
  - Statically detects RovixJS dependencies via `detectRovixWorkspace` on silent startup so non-RovixJS workspaces do not spawn missing CLI binaries or display false compatibility errors.
  - Blocks all CLI execution in untrusted workspaces and updates the diagnostics view with an explicit Restricted Mode notice; automatically refreshes when Workspace Trust is granted.
- **CLI Client & Cross-Platform Compatibility Checker** (`src/protocol.ts`):
  - Resolves workspace and ancestor `node_modules` CLI `.js` binaries (and extension-bundled CLI dependency fallback) before falling back to `PATH`, and handles Windows `.cmd`/`.bat` shims safely alongside `shell: false` for Node/POSIX invocations with explicit timeouts and bounded buffers.
  - Diagnoses major/minor CLI protocol version mismatches via `rovix protocol --json` with actionable remediation messages, forwarding advertised `generators` and `styles` capabilities.
- **Route & Feature Explorers, Navigation, Completions & Diagnostics**:
  - `src/routeTree.ts`: `RovixRoutesTreeProvider` and `RovixFeaturesTreeProvider` with click-to-navigate locations.
  - `src/navigation.ts`: `findRelatedFiles` across sibling feature files (`.ts`, `.mts`, `.js`, `.mjs`) and `RovixTokenDefinitionProvider` for DI tokens and components.
  - `src/completion.ts`: `RovixCompletionProvider` offering `RouteContext` members/methods (including mid-identifier completion while typing), top-level RovixJS APIs (`defineController`, `defineFeature`, etc.), and workspace-discovered DI tokens.
  - `src/commands.ts`: Resolves Explorer file selections (`targetUri`) to their parent directory within the workspace root, honors QuickPick Escape cancellation, and surfaces `inspect` failures in `RovixDiagnosticsTreeProvider`.
  - `src/diagnostics.ts`: `applyWorkspaceDiagnostics` and `RovixDiagnosticsTreeProvider` with secret redaction.
  - `src/extension.ts`: `activate` / `deactivate` lifecycle with debounced file-watcher refresh (`350ms`) filtering out `node_modules`, `dist`, `.git`, `coverage`, and `.artifacts`.

---

## 3. Verification Evidence

Executed `pnpm validate`, `pnpm verify:docs`, and `git diff --check`:

- `prettier --check .`: Passed
- `eslint . --max-warnings 0`: Passed (0 errors, 0 warnings)
- `tsc -b --pretty false` and `tsc -b`: Passed across all 15 `packages/*` and `apps/vscode-extension`
- `vitest run --coverage`: **626/626 tests passed across 46 test files** (`tests/cli-protocol-inspect.test.ts`: 11 tests; `tests/vscode-extension.test.ts`: 10 tests, including all 4 real `create-rovixjs` generated starters and strict TypeScript compilation of all 8 snippets)
- `pnpm test:contracts`: Passed (15 workspace ESM package exports validated)
- `pnpm validate:packages`: Passed (15 packed tarballs validated in clean ESM & TypeScript consumer)
- `pnpm validate:workspace`: Passed (18 workspace entries verified)
- `pnpm verify:docs`: Passed (35 files, 299 blocks, 253 links, 125/125 TS, 107/107 runtime, 23/23 CLI)
- `git diff --check`: Passed

---

## 4. Known Limitations

- Real VS Code Extension Host UI testing (inside Electron) and Marketplace `.vsix` packaging/signing are deferred to release preparation (Phase 13). Headless CI verifies all extension modules, trust policies, compatibility checks, tree builders, navigation, completions, diagnostics, and live `rovix` subprocess integration via `VsCodeHost` test doubles.
- Static inspection uses a bounded scanner rather than a full TypeScript compiler program (`EXT-004` defers language-server work until route/feature schemas stabilize).
