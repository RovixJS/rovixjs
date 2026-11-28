# ADR-037: Phase 12 VS Code Extension and Versioned CLI JSON Protocol

Status: Proposed  
Requirements: EXT-001, EXT-002, EXT-003, EXT-004, CLI-006, PKG-029, ROADMAP-012

## Context

`ROADMAP.md` (`ROADMAP-012`) and `ROVIXJS_MASTER_SPEC.md` (`PKG-029`, `EXT-001` through `EXT-004`) specify an official VS Code extension under `apps/vscode-extension` that integrates with RovixJS through a stable, versioned CLI JSON protocol rather than importing private framework internals or duplicating code generators.

To satisfy the Phase 12 exit gates without violating RovixJS architectural constraints or owner-gated decisions (`ROUTE-010`, `OPEN-004`):

1. **Zero Silent Project Code Execution**: IDE tooling must never import, `eval`, or execute untrusted workspace source files (`src/**`) to discover routes, features, or DI tokens.
2. **CLI Compatibility Diagnosis**: The extension must inspect the CLI protocol version before running workspace actions and surface actionable remediation when versions are incompatible.
3. **No Duplicated Generators (`EXT-001`)**: File generation in VS Code must delegate directly to `@rovixjs/cli` (`rovix generate ... --json`).
4. **Workspace Trust Compliance**: Untrusted workspaces (VS Code Restricted Mode) must disable CLI subprocess execution while preserving static snippets.
5. **Large-Workspace Performance**: Discovery must ignore build/dependency directories (`node_modules`, `dist`, `.git`, `coverage`), enforce bounded file scanning (`--max-files`), and debounce file-watcher refreshes.

## Decisions

1. **Versioned CLI JSON Protocol (`v1.0.0`) in `@rovixjs-internal/cli`**:
   - Add `rovix protocol --json` returning `CliProtocolHandshake` (`protocolVersion`, `supportedProtocolVersions`, `cliVersion`, `commands`, `generators`, `styles`, `capabilities`).
   - Add `--json` output to `rovix generate` returning structured `files`, `writtenFiles`, `skippedFiles`, `success`, and `error` fields without ANSI escape sequences.
   - Add `protocolVersion`, `cliVersion`, and `command: "doctor"` metadata to `rovix doctor --json` while preserving existing `DoctorReport` fields.
   - Add `rovix inspect [--cwd] [--max-files] [--include-tests] [--json]` implementing static source scanning for manual/class routes, `defineFeature(...)`, `createToken(...)`, RovixJS components, `static readonly inject` dependencies, and static diagnostics with secret redaction.

2. **VS Code Extension Architecture (`apps/vscode-extension`)**:
   - Structure the extension around a narrow, typed `VsCodeHost` abstraction (`src/vscode-api.ts`) with pure, testable core modules (`trust.ts`, `protocol.ts`, `routeTree.ts`, `navigation.ts`, `completion.ts`, `diagnostics.ts`, `commands.ts`) and a thin native VS Code host adapter in `src/extension.ts`.
   - Maintain zero third-party runtime dependencies beyond `@rovixjs-internal/cli` (`workspace:*`) and Node.js built-ins; use `execFile` with explicit argument arrays (`shell: false`), timeouts, and bounded output buffers.
   - Defer any dedicated Language Server (`EXT-004`) until route/feature manifest schemas (`ROUTE-010`, `OPEN-004`) receive owner approval.

## Consequences

- `apps/vscode-extension` builds under strict TypeScript (`erasableSyntaxOnly`, `NodeNext`, `strict: true`) and passes ESLint and Vitest suites without requiring VS Code Electron binaries in headless CI.
- Real VS Code Extension Host activation and `.vsix` Marketplace packaging remain outside headless CI and belong to release packaging once `@rovixjs` public scope and publishing gates (`Phase 13`) are authorized.
- Existing owner gates (`ROUTE-010`, `OPEN-004`, `OPEN-006`) remain untouched and respected.
