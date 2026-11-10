# Monorepo and package conventions

Status: Phase 02 implementation guide  
Related requirements: `BUILD-001`, `BUILD-004`, `PKG-001` through `PKG-004`, `PKG-032`, `REL-001`, `REL-003`

## Structure

```text
rovixjs/
  .changeset/                  private version-intent configuration
  .github/workflows/           continuous-integration validation
  docs/                        architecture and developer documentation
  packages/
    core/                      lifecycle, configuration, resources, internal providers
    http/                      engine-neutral HTTP contracts and configuration
    node/                      Node.js HTTP adapter and Core composition
    router/                    manual route matcher and dispatch pipeline
  scripts/                     repository validation scripts
  tests/                       toolchain and workspace tests
  tooling/
    esm-consumer/              private workspace-link and export fixture
```

Only the four packages needed by the current implementation phases are established. Core has Phase 03 runtime behavior; HTTP and Node have the Phase 04 foundation; Router has the Phase 05 manual matcher and dispatch pipeline. Optional capabilities, file-route tooling, external engine adapters, database integrations, the public testing package, and the CLI package remain unscaffolded until their phase and package boundary are justified.

## Workspace rules

- pnpm `12.9.1` is pinned in the root manifest and one `pnpm-lock.yaml` covers the workspace.
- Workspace packages live under `packages/*`; private tooling fixtures live under `tooling/*`.
- Internal dependencies must use the explicit `workspace:*` protocol. Ordinary semver ranges must not silently link a local package.
- Runtime dependencies belong in the package that imports them. Build, lint, test, and release tools stay at the private root unless package isolation requires otherwise.
- Every framework package owns a manifest, TypeScript project, explicit export map, README, build script, and clean script.
- Package source uses `src/`; emitted JavaScript, declarations, declaration maps, and source maps use `dist/`.
- Tests and build metadata are excluded from packed package contents.

## Package identity and exports

`@rovixjs-internal/*` and version `0.0.0` are deliberately private placeholders. They do not select the final npm scope, names, license, support policy, or first release version.

Each Phase 02 framework package exposes only `.`:

```json
{
  "exports": {
    ".": {
      "types": "./dist/index.d.ts",
      "import": "./dist/index.js",
      "default": "./dist/index.js"
    }
  }
}
```

There is no `require` condition and no CommonJS compatibility claim. Private subpaths are blocked by the export map. Future subpath exports require a stable, cohesive public capability rather than exposure of internal directory layout.

## Adding a package

A new public package must satisfy at least one boundary criterion from `docs/architecture/package-structure.md`: optional dependency, independent installation, platform boundary, compatibility/release cadence, security boundary, or replaceable adapter. The proposal must also state dependency direction, ownership, tests, export surface, and why an internal module is insufficient.

Do not create empty optional-package shells. A later phase should establish an optional package together with its real contract or vertical slice.

## Dependency conventions

- Exact versions are used for root development tools.
- The lockfile is committed and CI installs with `--frozen-lockfile`.
- Automatic peer installation and implicit local linking are disabled.
- Install scripts are denied unless explicitly allowlisted. Phase 02 allows only esbuild's install step because Vitest's Vite dependency requires its platform binary.
- Runtime, peer, optional, and development dependencies retain the classifications defined in `docs/architecture/dependency-management.md`.
- Dependency additions must be evaluated for maintenance, security, Node compatibility, install/build impact, and actual architectural value.

The Phase 05 package direction is `router -> http`, `node -> http`, and `node -> core`. HTTP has no runtime dependency, and Core never imports HTTP, Router, or Node. These internal links use `workspace:*`; no third-party runtime package was added.

## Package validation

`pnpm validate:workspace` confirms pnpm can resolve the complete workspace graph. The private ESM consumer imports every linked package and verifies private subpaths remain blocked.

`pnpm validate:packages` packs every framework package, installs the tarballs into a clean temporary consumer without registry access or lifecycle scripts, imports every public entry point in Node.js, and compiles a strict TypeScript consumer. Temporary artifacts are deleted after validation.
