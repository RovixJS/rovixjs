# RovixJS VS Code Extension

Official Visual Studio Code extension for **RovixJS** (`apps/vscode-extension`), built on the versioned `@rovixjs/cli` JSON protocol (`v1.0.0`).

## Supported Platforms & VS Code Versions

- **Minimum VS Code Version**: `^1.90.0`
- **Supported Operating Systems**: Windows, Linux, and macOS (uses `node:path` and Node `.js` binary resolution across `win32`/POSIX without shell interpolation; handles `.cmd`/`.bat` shims safely on Windows when configured).
- **Node.js Requirement**: Compatible with the workspace Node.js toolchain (`>= 20.18` recommended).

## CLI Resolution & Project Detection

1. **Workspace Project Detection**: On silent startup, the extension checks `package.json` statically for `@rovixjs/*` or `@rovixjs-internal/*` dependencies (unless `rovix.cliPath` is configured). Non-RovixJS workspaces show an informational notice without running missing CLI commands or showing false compatibility errors.
2. **CLI Resolution Order**: Resolves `rovix.cliPath` first, then walks workspace and ancestor `node_modules` directories for `@rovixjs/cli/bin/rovix.js` or `@rovixjs-internal/cli/bin/rovix.js`, then falls back to the extension's bundled CLI dependency or `rovix` on `PATH`.
3. **Compatibility Diagnosis**: Queries `rovix protocol --json` and verifies protocol major version `1.x`. Incompatible CLI versions produce an explicit diagnostic and remediation prompt rather than failing silently.

## Workspace Trust & Security Model

This extension strictly obeys VS Code Workspace Trust (`capabilities.untrustedWorkspaces.supported = "limited"`):

1. **Zero Silent Code Execution**: The extension **never** imports, evaluates, or runs your application code (`src/**`). Workspace discovery runs exclusively via `rovix inspect --json`, which performs static source scanning with bounded file limits (`maxInspectFiles`, default `500`).
2. **Untrusted Workspaces (Restricted Mode)**: In untrusted workspaces, all CLI process invocations (`rovix inspect`, `rovix doctor`, `rovix generate`) are disabled with a clear notice. Static TypeScript/JavaScript snippets remain available.
3. **Command Injection Prevention**: CLI invocations use `node:child_process.execFile` with explicit argument arrays (`shell: false` for Node/POSIX invocations), bounded output buffers, and execution timeouts.
4. **Secret Redaction**: Any diagnostic strings emitted from `rovix inspect` or `rovix doctor` pass through credential/connection-string redaction before being rendered in editor views.

## Features

- **Routes Explorer (`rovixRoutes`)**: Tree view of static, dynamic, catch-all, grouped (`routes.group`), controller (`defineController`), and class-declared routes grouped by source file with click-to-navigate.
- **Features & DI Explorer (`rovixFeatures`)**: Tree view of `defineFeature(...)` definitions, branded `createToken(...)` declarations, and RovixJS components.
- **Project Health (`rovixDiagnostics`)**: Integrates `rovix inspect` and `rovix doctor` diagnostics into both the sidebar view and editor problem markers.
- **Safe CLI Code Generation (`rovix.generate`)**: Delegates file generation directly to `rovix generate ... --json` without duplicating template logic; resolves Explorer file selections to their parent directory.
- **Related-File & DI Navigation (`rovix.openRelatedFile`)**: Jump between sibling feature files (`.feature`, `.route`, `.controller`, `.service`, `.repository`, `.validator`, `.middleware`, `.guard`, `.test`, `.spec` across `.ts`, `.mts`, `.js`, `.mjs`) and go-to-definition for DI tokens.
- **Framework-Aware Completions & Snippets**: Context-aware `RouteContext`, `defineController`, and DI token completions plus strict TypeScript-verified snippets.

## Configuration Settings

- `rovix.cliPath`: Optional path to a custom `rovix` CLI executable or `bin/rovix.js` script.
- `rovix.maxInspectFiles`: Maximum number of source files scanned during static workspace inspection (`1`–`5000`, default `500`).
- `rovix.enableDiagnostics`: Enable editor diagnostics from `rovix inspect` and `rovix doctor` (default `true`).
- `rovix.enableCompletions`: Enable framework-aware RovixJS completions and DI token suggestions (default `true`).
- `rovix.preferredStyle`: Default programming style (`"functional"` or `"class"`, default `"functional"`) preselected in the generate prompt.
