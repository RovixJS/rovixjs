# Toolchain, testing, and CI

Status: Phase 02 implementation guide  
Related requirements: `BUILD-001` through `BUILD-016`, `TEST-001` through `TEST-010`

## Selected tools

| Tool                             | Phase 02 role                                                                                                           |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| pnpm 12.9.1                      | Workspace graph, exact dependency installation, lockfile, filtering, and scripts                                        |
| TypeScript 6.0.3                 | Authoritative strict type checking, project references, ESM JavaScript, declarations, declaration maps, and source maps |
| ESLint 10 with typescript-eslint | Flat, type-aware correctness rules and deterministic import organization                                                |
| Prettier 3.9.10                  | Formatting only; semantic rules remain in ESLint                                                                        |
| Vitest 5.1.0 with V8 coverage    | Unit, integration, and future contract-test foundation                                                                  |
| Changesets 3.0.3                 | Future independent version intent; publication and versioning of private Phase 02 packages are disabled                 |

TypeScript 7.0.2 was evaluated but not selected because the current typescript-eslint release supports TypeScript versions below 6.1. Selecting it would either remove type-aware lint support or use an unsupported combination. This can be revisited when the compatibility range changes.

## Build-tool evaluation

- `tsc` is selected for every current package. It is the only compilation pipeline and owns both JavaScript and declarations.
- Babel is not installed because there is no legacy target, custom syntax transform, or Babel plugin requirement.
- Webpack is not installed because Phase 02 produces unbundled Node.js libraries, not a deployment application bundle. Consumer compatibility remains a future test concern.
- esbuild is not a direct dependency and does not compile framework packages. Vitest brings Vite/esbuild as test tooling; direct esbuild adoption remains reserved for a real CLI or deployment bundle.
- Rollup and tsup are not installed because no multi-entry library-bundling requirement exists.
- SWC is not installed because there is no measured compiler bottleneck or transform requirement.
- Vite is present only transitively through Vitest. It is not the framework build system or server runtime.

This keeps declarations and JavaScript on one deterministic compiler path and adds no framework runtime dependency.

## TypeScript configuration

The type-aware ESLint project maps internal workspace package names directly to source entry points. This keeps lint independent of generated `dist` declarations and ensures a fresh CI checkout can lint before the build step. Package builds continue to resolve through declared workspace dependencies and TypeScript project references.

`tsconfig.base.json` defines the shared strict policy, including `strict`, exact optional properties, unchecked indexed-access protection, unknown catch values, override checks, unused checks, and consistent casing. It uses native `NodeNext` module and resolution semantics, `verbatimModuleSyntax`, and an ES2022 syntax target.

`tsconfig.package.json` adds composite projects, declarations, declaration maps, source maps, inline source information, and no-emit-on-error behavior. Every package supplies its own `src` root, `dist` output, and build-info location. The root `tsconfig.json` is a solution file containing project references.

The ES2022 compilation target is a conservative emitted-syntax choice, not a final minimum supported Node.js decision. Package manifests intentionally omit `engines` while `ARCH-011` and `OPEN-001` remain pending.

## Module strategy

All authored and emitted packages are native ESM with explicit export maps. The package contract suite verifies ESM runtime imports and TypeScript type resolution from packed artifacts. CommonJS output is absent and remains `PENDING` under `BUILD-005` and `OPEN-002`.

## Commands

| Command                   | Purpose                                                    |
| ------------------------- | ---------------------------------------------------------- |
| `pnpm build`              | Build every project reference with `tsc -b`                |
| `pnpm clean`              | Remove TypeScript-managed package build output             |
| `pnpm typecheck`          | Run authoritative strict project checks                    |
| `pnpm lint`               | Run ESLint flat configuration with zero warnings allowed   |
| `pnpm format`             | Write Prettier formatting for Phase 02-managed files       |
| `pnpm format:check`       | Verify formatting without changing files                   |
| `pnpm test:unit`          | Run Vitest workspace tests                                 |
| `pnpm test:coverage`      | Run Vitest with V8 coverage reports                        |
| `pnpm test:contracts`     | Test workspace-linked ESM imports and export encapsulation |
| `pnpm validate:packages`  | Pack and test clean external ESM/TypeScript consumers      |
| `pnpm validate:workspace` | Inspect and validate the resolved workspace graph          |
| `pnpm validate`           | Run the complete local Phase 02 gate                       |

Coverage is configured but no numeric threshold is invented while framework behavior does not exist and `TEST-010` remains pending. The existing Vitest test verifies workspace/package metadata; it does not pretend to test future framework behavior.

## CI process

`.github/workflows/ci.yml` performs frozen dependency installation, formatting, linting, strict TypeScript checks, all package builds, tests, packed-package validation, and workspace-resolution validation.

The exact Node.js versions in the workflow are toolchain evidence only. They are not a consumer support promise or resolution of `OPEN-001`. The first public compatibility matrix, operating-system policy, and lowest supported Node.js release still require owner approval and later compatibility evidence.

No publishing credentials, npm publication, release automation, repository URL, maintainer identity, or license metadata is configured.
