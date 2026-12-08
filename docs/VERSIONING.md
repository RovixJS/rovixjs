# RovixJS Documentation Versioning & Compatibility Policy

Status: Active Public Pre-Release Documentation Baseline (`0.1.x`)

## 1. Current Version Channel

RovixJS is published on public npm under the `@rovixjs/*` scope at version **`0.1.2`** (`public-prerelease`). The maintained unscoped initializer is `create-rovixjs@0.1.4` / `rovixjs@0.1.4` (ADR-039).

| Channel                      | Package Scope              | Version                       | Stability                   | Verification Target                             |
| :--------------------------- | :------------------------- | :---------------------------- | :-------------------------- | :---------------------------------------------- |
| **`0.1.x` (Current Public)** | `@rovixjs/*` and `rovixjs` | `0.1.2` / initializer `0.1.4` | Pre-1.0 Public Release      | Public npm packages + workspace `pnpm validate` |
| **Future `1.0.0` Stable**    | `@rovixjs/*` and `rovixjs` | SemVer                        | Stability gates (`REL-001`) | Public npm registry artifacts                   |

For machine-readable version metadata consumed by documentation tools and website builds, see [versions.json](./versions.json).

---

## 2. Runtime & Toolchain Support Matrix

| Dependency / Runtime | Current Verified Baseline                             | Notes                                                                                                   |
| :------------------- | :---------------------------------------------------- | :------------------------------------------------------------------------------------------------------ |
| **Node.js**          | `>= 20.18.0` (CI verified on `22.14.0` and `24.20.0`) | Pure ESM (`"type": "module"`, `NodeNext`). Final minimum Node release remains tracked under `OPEN-001`. |
| **TypeScript**       | `6.0.3` (strict `tsconfig.base.json`)                 | `strict`, `exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`, `erasableSyntaxOnly`, `NodeNext`.   |
| **Package Managers** | `pnpm` (`12.9.1`), `npm`, `yarn`                      | Verified across `rovixjs` and isolated `.tgz` consumers.                                                |
| **Module Format**    | ESM-first                                             | CommonJS dual-build support remains an open decision (`OPEN-002`).                                      |

---

## 3. Package Inventory (`0.1.x` Public Baseline)

| Package                  | npm Package Name         | Runtime Dependencies                         | Peer Dependencies (Optional) |
| :----------------------- | :----------------------- | :------------------------------------------- | :--------------------------- |
| `packages/core`          | `@rovixjs/core`          | Zero                                         | —                            |
| `packages/http`          | `@rovixjs/http`          | Zero                                         | —                            |
| `packages/router`        | `@rovixjs/router`        | `http`                                       | —                            |
| `packages/node`          | `@rovixjs/node`          | `core`, `http`, `router`                     | —                            |
| `packages/validation`    | `@rovixjs/validation`    | `http`                                       | —                            |
| `packages/security`      | `@rovixjs/security`      | `http`                                       | —                            |
| `packages/database`      | `@rovixjs/database`      | `core`                                       | —                            |
| `packages/db-prisma`     | `@rovixjs/db-prisma`     | `core`, `database`                           | `@prisma/client`             |
| `packages/db-drizzle`    | `@rovixjs/db-drizzle`    | `core`, `database`                           | `drizzle-orm`                |
| `packages/db-mongoose`   | `@rovixjs/db-mongoose`   | `core`, `database`                           | `mongoose`                   |
| `packages/logger-pino`   | `@rovixjs/logger-pino`   | `core`, `http`                               | `pino`, `pino-pretty`        |
| `packages/observability` | `@rovixjs/observability` | `core`, `http`                               | —                            |
| `packages/jobs`          | `@rovixjs/jobs`          | `core`                                       | —                            |
| `packages/stream`        | `@rovixjs/stream`        | `core`, `http`                               | `@rovixjs/jobs`              |
| `packages/testing`       | `@rovixjs/testing`       | `core`, `http`, `router`, `node`, `database` | —                            |
| `packages/rovixjs`       | `rovixjs`                | Zero                                         | —                            |
| `packages/cli`           | `@rovixjs/cli`           | Zero                                         | —                            |

---

## 4. Future Versioned Docs Workflow

When RovixJS ships subsequent releases (driven by Changesets per `REL-002`):

1. Each tagged release line (`0.x`, `1.x`) freezes its corresponding documentation snapshot and `versions.json` entry.
2. Breaking changes increment the major (or `0.x` minor) version, update migration notes, and must pass `pnpm verify:docs` against the tagged package artifacts before publication (`REL-004`).
3. Documentation pages always display the active version channel badge (`0.1.2`) so readers know the exact published npm release line.

---

## 5. Related Documentation

- [Documentation Hub](./README.md)
- [Master Specification](../ROVIXJS_MASTER_SPEC.md)
- [Project Status](../PROJECT_STATUS.md)
