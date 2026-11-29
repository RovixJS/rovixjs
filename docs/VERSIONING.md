# RovixJS Documentation Versioning & Compatibility Policy

Status: Active Pre-Release Documentation Baseline (`0.0.0`)

## 1. Current Version Channel

RovixJS is currently an **unpublished pre-release workspace** (`0.0.0` across all 15 packages under `@rovixjs-internal/*` plus `create-rovixjs`). No `v1.0.0` release or public npm publication exists yet (`REL-001`, `OPEN-006`).

| Channel                              | Package Scope                            | Version               | Stability                          | Verification Target                             |
| :----------------------------------- | :--------------------------------------- | :-------------------- | :--------------------------------- | :---------------------------------------------- |
| **`dev` (Current)**                  | `@rovixjs-internal/*` (`create-rovixjs`) | `0.0.0`               | Experimental / Active Development  | Built workspace `dist` + packed `.tgz` consumer |
| **Future Public Release (Phase 13)** | Pending owner decision (`OPEN-006`)      | SemVer via Changesets | Deferred to Phase 13 release gates | Public npm registry artifacts                   |

For machine-readable version metadata consumed by documentation tools and website builds, see [versions.json](./versions.json).

---

## 2. Runtime & Toolchain Support Matrix

| Dependency / Runtime | Current Verified Baseline                             | Notes                                                                                                   |
| :------------------- | :---------------------------------------------------- | :------------------------------------------------------------------------------------------------------ |
| **Node.js**          | `>= 20.18.0` (CI verified on `22.14.0` and `24.20.0`) | Pure ESM (`"type": "module"`, `NodeNext`). Final minimum Node release remains tracked under `OPEN-001`. |
| **TypeScript**       | `6.0.3` (strict `tsconfig.base.json`)                 | `strict`, `exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`, `erasableSyntaxOnly`, `NodeNext`.   |
| **Package Managers** | `pnpm` (`12.9.1`), `npm`, `yarn`                      | Verified across `create-rovixjs` and isolated `.tgz` consumers.                                         |
| **Module Format**    | ESM-first                                             | CommonJS dual-build support remains an open decision (`OPEN-002`).                                      |

---

## 3. Package Inventory (`0.0.0` Workspace Baseline)

| Package                   | Workspace Name                    | Runtime Dependencies                         | Peer Dependencies (Optional) |
| :------------------------ | :-------------------------------- | :------------------------------------------- | :--------------------------- |
| `packages/core`           | `@rovixjs-internal/core`          | Zero                                         | —                            |
| `packages/http`           | `@rovixjs-internal/http`          | Zero                                         | —                            |
| `packages/router`         | `@rovixjs-internal/router`        | `http`                                       | —                            |
| `packages/node`           | `@rovixjs-internal/node`          | `core`, `http`, `router`                     | —                            |
| `packages/validation`     | `@rovixjs-internal/validation`    | Zero                                         | —                            |
| `packages/security`       | `@rovixjs-internal/security`      | `core`, `http`                               | —                            |
| `packages/database`       | `@rovixjs-internal/database`      | `core`                                       | —                            |
| `packages/db-prisma`      | `@rovixjs-internal/db-prisma`     | `core`, `database`                           | `@prisma/client`             |
| `packages/db-drizzle`     | `@rovixjs-internal/db-drizzle`    | `core`, `database`                           | `drizzle-orm`                |
| `packages/db-mongoose`    | `@rovixjs-internal/db-mongoose`   | `core`, `database`                           | `mongoose`                   |
| `packages/logger-pino`    | `@rovixjs-internal/logger-pino`   | `core`, `http`                               | `pino`                       |
| `packages/observability`  | `@rovixjs-internal/observability` | `core`, `http`                               | —                            |
| `packages/testing`        | `@rovixjs-internal/testing`       | `core`, `http`, `router`, `node`, `database` | —                            |
| `packages/create-rovixjs` | `create-rovixjs`                  | Zero                                         | —                            |
| `packages/cli`            | `@rovixjs-internal/cli`           | Zero                                         | —                            |

---

## 4. Future Versioned Docs Workflow

When RovixJS enters prerelease and stable public channels (Phase 13, driven by Changesets per `REL-002`):

1. Each tagged release line (`0.x`, `1.x`) freezes its corresponding documentation snapshot and `versions.json` entry.
2. Breaking changes increment the major (or `0.x` minor) version, update migration notes, and must pass `pnpm verify:docs` against the tagged package artifacts before publication (`REL-004`).
3. Documentation pages always display the active version channel badge (`0.0.0-dev`) so readers never confuse workspace prototypes with published npm releases.

---

## 5. Related Documentation

- [Documentation Hub](./README.md)
- [Master Specification](../ROVIXJS_MASTER_SPEC.md)
- [Project Status](../PROJECT_STATUS.md)
