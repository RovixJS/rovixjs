# Build System and Development Toolchain

Status: Phase 01 recommendation  
Related requirements: BUILD-001 through BUILD-016

## Recommendation

Use a pnpm workspace, TypeScript project references, strict tsc type checking/declaration output, ESLint flat configuration, Prettier, Vitest, a dedicated HTTP load tool, and Changesets. Use esbuild selectively for developer tools or deployment bundles. Keep framework libraries unbundled by default and target Node's native module model explicitly.

This separates type correctness, transpilation, bundling, linting, formatting, testing, benchmarking, and release management instead of expecting one tool to solve every concern.

## Tool evaluation

| Tool | Decision | Reason |
| --- | --- | --- |
| TypeScript compiler | Adopt | Authoritative type checking, declarations/maps, Node-aware module resolution, project references, incremental builds. |
| Babel | Do not adopt by default | Valuable for custom transforms/legacy compatibility, but adds another transform layer without a current requirement. It does not replace type checking. |
| Webpack | Do not use for core | Strong application bundler but unnecessary for ordinary Node library packages; keep consumer compatibility and evaluate for a specific deployment only. |
| esbuild | Selective adoption | Very fast transforms/bundles and source maps; useful for CLI packaging and optional deploy bundles. It still needs tsc for type correctness/declarations. |
| Rollup | Reserve | Excellent library bundling/tree-shaking and format control, but bundling server libraries is not yet justified. Reconsider if multi-entry packaging requires it. |
| tsup | Reserve | Convenient esbuild wrapper, but a direct small build configuration avoids wrapper policy/upgrade risk until package needs are known. |
| SWC | Reserve | Fast transforms and extensible compilation, but adds native tooling/configuration with no measured bottleneck yet. |
| Vite | Adopt later for web surfaces | Appropriate for docs/website frontend and extension webviews. It is not the server framework build or reload architecture. |
| Node native modules | Adopt | Explicit package type/exports, ESM, conditional exports if approved, built-ins, Worker Threads, signals, and source-map support minimize runtime layers. |
| ESLint | Adopt | Semantic/static rules, TypeScript-aware correctness rules, and architecture import restrictions. Use flat config. |
| Prettier | Adopt | Deterministic formatting kept separate from semantic lint rules. |
| Vitest | Adopt | Fast TS-friendly unit/integration projects, workspace support, mocking, coverage, and focused benchmarks. |
| Changesets | Adopt | Human release intent, independent package versioning, changelogs, coordinated prereleases/publication. |

## Workspace

pnpm is proposed because strict linking helps reveal undeclared dependencies and workspaces/filtering support a modular repository. Phase 02 should pin the package-manager version and commit one lockfile.

Start with native pnpm filtering and tsc build mode. Add Turborepo, Nx, or another task orchestrator only if measurement shows scheduling or remote caching materially improves CI. A monorepo does not automatically need another coordinator.

## TypeScript strategy

Baseline proposals:

- strict type checking with no implicit weakening in package configs;
- project references/composite builds for dependency order;
- declaration and declaration-map emission for public packages;
- source maps for JavaScript;
- explicit root/output directories;
- Node-compatible module/module-resolution settings;
- no mandatory legacy decorator metadata;
- separate checks for public API types and package exports;
- checked JavaScript fixtures/templates where useful.

tsc remains authoritative even if esbuild later emits JavaScript. Transpilation success is not type-check success.

Exact target, lib, module option, and TypeScript version depend on the approved Node baseline. NodeNext follows current Node behavior but is a moving target; a pinned release-specific Node module mode may offer a steadier compatibility contract. Phase 02 must prove the selected combination with packed consumer fixtures.

## ESM and CommonJS

ESM-primary is proposed because it matches the platform direction and supports static analysis. The package manifest should always state type explicitly.

CommonJS compatibility has three possible levels:

1. ESM-only packages that CommonJS consumers access through supported dynamic import or modern Node interop.
2. A CommonJS facade for selected entry points.
3. Full conditional dual output.

Level 3 is not free. It can create two module instances, divergent default/named export behavior, format-specific dependencies, declaration mismatches, and twice the consumer matrix. No dual-support claim should be approved until import and require fixtures test every public entry point on every supported Node release.

The placeholder root manifest's CommonJS setting is not a decision.

## Bundling policy

Framework libraries stay unbundled unless a package has evidence that bundling improves correctness, startup, or distribution. External dependencies remain visible to package managers, licenses, scanners, and native resolution.

Initial bundle candidates:

- CLI executable, to reduce startup/file count while externalizing native or user-selected package managers;
- VS Code extension and webviews;
- documentation/website frontend through Vite;
- opt-in application deployment bundles for serverless/cold-start targets.

Bundles must preserve source maps, licenses, dynamic/native dependency behavior, and stack trace quality.

## Development loop

Proposed baseline:

1. incremental tsc/build watch;
2. Node process watch/restart of emitted output;
3. route/feature manifest regeneration on source changes;
4. Vitest watch for affected tests;
5. readable development logs and diagnostics.

An on-the-fly TypeScript runner may improve application DX, but its module semantics must match production. Phase 02 should compare native type stripping where supported, a small runner, and compiled watch. Server state hot replacement is not required.

## Production build

A production build:

- validates types, lint, tests, exports, and manifests;
- emits deterministic package/application output;
- excludes source tests, fixtures, private configs, and secrets;
- records build/runtime compatibility metadata;
- produces external source maps that deployment can store securely;
- checks package contents by packing and installing into clean fixtures;
- runs smoke tests against the exact artifact.

Minification is not a default for server libraries because stack clarity and startup/runtime behavior may be more valuable. Deploy bundles can opt in after measurement.

## Source maps and debugging

Development maps include source content for convenient debugging. Production maps should normally be external and withheld from public serving while available to error processing. Package declaration maps improve IDE navigation; whether TypeScript source ships is a package-size and source-policy decision.

## Lint and format

ESLint owns correctness, risky APIs, import boundaries, async mistakes, security-relevant patterns, and public package rules. Prettier owns layout. Duplicated stylistic lint rules should be disabled.

Architecture rules should prevent forbidden directions such as core importing adapters and runtime importing CLI/testing. Generated code is formatted but should be validated primarily by building/running generated applications.

## Testing and benchmarks

Vitest runs isolated projects by layer. Benchmarks do not run in the normal fast unit test loop. Focused microbenchmarks can use Vitest's benchmark facility; HTTP load/latency and memory use dedicated scripts and stable runners.

Benchmark built package output rather than source transforms so results represent user behavior.

## Release management

Changesets records release intent in code review, updates versions/changelogs, and coordinates dependent packages. Release CI must use npm trusted publishing/provenance if the selected registry/account supports it, protected environments, least-privilege credentials, and artifact inspection.

Phase 01 does not configure or publish anything.

## Toolchain risks

- Too many transform tools can produce module behavior that passes locally and fails for consumers.
- NodeNext and current module interop evolve with runtime/compiler versions.
- Native binary build tools can complicate less common platforms.
- Monorepo linking can hide missing declarations without packed consumer tests.
- Benchmark transforms can distort framework hot-path results.
- Dual-format output can create identity and declaration hazards.

These risks favor the smallest viable toolchain and evidence-driven additions.

## Reference basis

- TypeScript module options and library guidance: https://www.typescriptlang.org/docs/handbook/modules/guides/choosing-compiler-options
- Node package and module rules: https://nodejs.org/api/packages.html
- esbuild Node platform/source maps: https://esbuild.github.io/api/
- Babel purpose: https://babeljs.io/docs/
- Rollup purpose: https://rollupjs.org/
- SWC compilation: https://swc.rs/docs/configuration/compilation
- Vite scope: https://vite.dev/guide/
- ESLint configuration: https://eslint.org/docs/latest/use/configure/
- Prettier scope: https://prettier.io/docs/
- Vitest benchmarks: https://vitest.dev/guide/benchmarking.html
- Changesets: https://github.com/changesets/changesets
