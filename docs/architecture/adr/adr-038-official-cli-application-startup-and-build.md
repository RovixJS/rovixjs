# ADR-038: Official CLI Application Startup and Build Commands (`rovix start`, `rovix build`)

- **Status**: Accepted
- **Date**: 2026-11-29
- **Supersedes (Partially)**: `ADR-032` Section 1 ("No lifecycle command duplication")
- **Authority**: `ROVIXJS_MASTER_SPEC.md`, `docs/architecture/DECISIONS.md`, `packages/cli`

---

## Context

In `ADR-032`, the initial developer CLI (`@rovixjs/cli` / `@rovixjs-internal/cli`) focused strictly on code generation (`rovix generate`) and offline project diagnostics (`rovix doctor`), intentionally leaving `dev`, `build`, and `start` scripts to raw `tsx` / `tsc` / `node` commands.

As RovixJS matured across Phases 10–12 and real-world applications (including the official website SSR backend and generated starter applications), relying on separate manual invocations (`tsx watch`, `tsc`, `node dist/...`) created inconsistent developer workflows, uneven signal/process cleanup across Windows and POSIX shells, and duplicated startup boilerplate across projects.

---

## Decision

1. **Single Official Executable (`rovix`)**:
   - All CLI workflows live inside `@rovixjs/cli` (`packages/cli`) under the single official binary `rovix`.
   - Competing aliases (such as `rvx`) and duplicate CLI wrappers are prohibited.

2. **First-Class Startup and Build Commands**:
   - `rovix start`: Starts the application in development mode (`--watch`, `--debug` / `--inspect` / `--inspect-brk`, `--port`, `--host`, `--entry`, `--tsconfig`, `--cwd`) or production mode (`--prod`).
   - `rovix build`: Compiles TypeScript applications via the project's local `typescript` (`tsc`) installation (or explicit `rovix.buildScripts` in `package.json` for custom bundlers such as Vite SSR), with `--clean`, `--tsconfig`, and `--verbose`.

3. **Zero New Runtime Dependencies & Cross-Platform Safety**:
   - Implemented exclusively with Node.js built-ins (`node:child_process`, `node:fs`, `node:fs/promises`, `node:module`, `node:path`, `node:url`).
   - Executes child processes directly via `process.execPath` (`shell: false`) without shell command concatenation of user inputs.
   - Binds `--debug` / `--inspect` to loopback `127.0.0.1:9229` by default to prevent accidental public network exposure.
   - Enforces graceful `SIGINT` / `SIGTERM` propagation, bounded child termination (`SIGTERM` followed by `SIGKILL` fallback), and debounced file-watcher cleanup to eliminate orphan processes on Windows, Linux, and macOS.

4. **Starter & Website Integration**:
   - `create-rovixjs` starter manifests declare `"start": "rovix start"`, `"start:dev": "rovix start --watch"`, `"start:debug": "rovix start --debug --watch"`, `"start:prod": "rovix start --prod"`, `"build": "rovix build"`, and preserve `"dev"`, `"generate"`, `"test"`, and `"typecheck"` for backward compatibility.
   - Optional `"rovix"` metadata in `package.json` or `rovix.config.json` (`entry`, `prodEntry`, `buildScripts`, `watchPaths`, `tsconfig`) supports custom SSR/Vite projects such as `rovixjs-website` without duplicating CLI logic.

---

## Consequences

- Developers gain a cohesive NestJS-like `rovix start` / `rovix build` experience while preserving RovixJS's zero-decorator, pure-ESM, zero-dependency CLI foundation.
- `ADR-032` remains preserved in historical records; its restriction against `rovix start` / `rovix build` is superseded by this ADR.
