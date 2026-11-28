# RovixJS VS Code Extension

Official Visual Studio Code extension for **RovixJS** (`apps/vscode-extension`), built on the versioned `@rovixjs/cli` JSON protocol (`v1.0.0`).

## Supported VS Code Versions

- **Minimum VS Code Version**: `^1.90.0`
- **Node.js Requirement**: Compatible with the workspace Node.js toolchain (`>= 20.18` recommended).

## Workspace Trust & Security Model

This extension strictly obeys VS Code Workspace Trust (`capabilities.untrustedWorkspaces.supported = "limited"`):

1. **Zero Silent Code Execution**: The extension **never** imports, evaluates, or runs your application code (`src/**`). Workspace discovery runs exclusively via `rovix inspect --json`, which performs static source scanning with bounded file limits (`maxInspectFiles`, default `500`).
2. **Untrusted Workspaces (Restricted Mode)**: In untrusted workspaces, all CLI process invocations (`rovix inspect`, `rovix doctor`, `rovix generate`) are disabled with a clear notice. Static TypeScript/JavaScript snippets remain available.
3. **Command Injection Prevention**: CLI invocations use `node:child_process.execFile` with explicit argument arrays (`shell: false`), bounded output buffers, and execution timeouts.
4. **Secret Redaction**: Any diagnostic strings emitted from `rovix inspect` or `rovix doctor` pass through credential/connection-string redaction before being rendered in editor views.

## CLI Compatibility

Before executing commands, the extension checks `rovix protocol --json` and verifies that the CLI protocol major version matches `1.x`. Incompatible CLI versions produce an explicit diagnostic and remediation prompt rather than failing silently.

## Features

- **Routes Explorer (`rovixRoutes`)**: Tree view of static, dynamic, catch-all, and class-declared routes grouped by source file with click-to-navigate.
- **Features & DI Explorer (`rovixFeatures`)**: Tree view of `defineFeature(...)` definitions, branded `createToken(...)` declarations, and RovixJS components.
- **Project Health (`rovixDiagnostics`)**: Integrates `rovix inspect` and `rovix doctor` diagnostics into both the sidebar view and editor problem markers.
- **Safe CLI Code Generation (`rovix.generate`)**: Delegates file generation directly to `rovix generate ... --json` without duplicating template logic.
- **Related-File & DI Navigation (`rovix.openRelatedFile`)**: Jump between sibling feature files (`.feature.ts`, `.route.ts`, `.controller.ts`, `.service.ts`, `.repository.ts`, `.validator.ts`, `.test.ts`) and go-to-definition for DI tokens.
- **Framework-Aware Completions & Snippets**: Context-aware `RouteContext` and DI token completions plus TypeScript/JavaScript snippets.
