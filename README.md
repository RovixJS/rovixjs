# RovixJS

RovixJS is a planned production-grade, TypeScript-first backend framework for Node.js. Its priorities, in order, are performance, security, developer experience, scalability, maintainability, and reliability.

> Project status: Phase 02 — monorepo and toolchain foundation. No framework runtime has been implemented and no public release exists.

## Design direction

- Feature-based applications with function-first APIs and classes where they add value.
- Lightweight mandatory core with dependency-heavy capabilities in optional packages.
- Constructor-based dependency injection with automatic graph resolution and explicit overrides.
- File-based and manual routing, with development discovery and production manifests.
- Adapter-based HTTP, database, validation, authentication, and infrastructure integration.
- Secure defaults, centralized errors, Pino logging integration, and built-in testing support.
- TypeScript-first authoring with supported JavaScript projects and normal Node.js ecosystem interoperability.

## Phase 01 documents

The single source of truth is [ROVIXJS_MASTER_SPEC.md](./ROVIXJS_MASTER_SPEC.md). Supporting documents are:

- [Architecture overview](./docs/architecture/overview.md)
- [Core design](./docs/architecture/core-design.md)
- [Package structure](./docs/architecture/package-structure.md)
- [Dependency management](./docs/architecture/dependency-management.md)
- [Routing design](./docs/architecture/routing-design.md)
- [Build system](./docs/architecture/build-system.md)
- [Security](./docs/architecture/security.md)
- [Performance](./docs/architecture/performance.md)
- [CLI and generator](./docs/architecture/cli.md)
- [Testing](./docs/architecture/testing.md)
- [Architecture decisions](./docs/architecture/decisions.md)
- [Roadmap](./docs/roadmap.md)

## Repository state

The repository is a private pnpm workspace with strict TypeScript, ESM-first package boundaries, ESLint, Prettier, Vitest, package-consumer validation, Changesets configuration, and CI validation. The `0.0.0` versions and `@rovixjs-internal/*` names are private placeholders, not release decisions.

Phase 02 developer documentation:

- [Monorepo and package conventions](./docs/development/monorepo.md)
- [Toolchain, testing, and CI](./docs/development/toolchain.md)

## Contributing

See [CONTRIBUTING.md](./CONTRIBUTING.md). Framework behavior remains deferred to later phases; Phase 02 changes must stay within workspace, build, quality, package-contract, and CI infrastructure.

## License and release

The license, npm scope, supported Node.js baseline, public API stability policy, and first release version are pending owner decisions. RovixJS has not been published.
