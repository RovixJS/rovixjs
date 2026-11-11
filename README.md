# RovixJS

RovixJS is a planned production-grade, TypeScript-first backend framework for Node.js. Its priorities, in order, are performance, security, developer experience, scalability, maintainability, and reliability.

> Project status: Phase 05's manual routing and middleware delivery is complete on the Phase 04 HTTP foundation. File-route discovery and production manifests remain owner-gated; default-engine selection and public DI/feature APIs are unresolved, and no public release exists.

## Design direction

- Feature-based applications with function-first APIs and classes where they add value.
- Lightweight mandatory core with dependency-heavy capabilities in optional packages.
- Constructor-based dependency injection with automatic graph resolution and explicit overrides.
- File-based and manual routing, with development discovery and production manifests.
- Adapter-based HTTP, database, validation, authentication, and infrastructure integration.
- Secure defaults, centralized errors, Pino logging integration, and built-in testing support.
- TypeScript-first authoring with supported JavaScript projects and normal Node.js ecosystem interoperability.

## Canonical project documents

Every AI coding agent must read [AGENTS.md](./AGENTS.md) first. Repository documentation and verified implementation are authoritative; previous chat history is not.

- [Master requirements and status ledger](./ROVIXJS_MASTER_SPEC.md)
- [Canonical architecture](./docs/architecture/ARCHITECTURE.md)
- [Architecture decision index](./docs/architecture/DECISIONS.md)
- [Current project status](./PROJECT_STATUS.md)
- [Implementation roadmap](./ROADMAP.md)

Detailed supporting architecture documents are:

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

## Repository state

The repository is a private pnpm workspace with strict TypeScript, ESM-first package boundaries, ESLint, Prettier, Vitest, package-consumer validation, Changesets configuration, and CI validation. Phase 03 adds deterministic Core initialization, rollback, bounded shutdown, immutable/redacted configuration, errors, resources, and a private provider graph. Phase 04 adds transport-neutral HTTP contracts and a dependency-free Node.js server integrated through Core resource ownership. Phase 05 adds precompiled static/dynamic/catch-all routing and guarded async middleware without changing the Node adapter. The `0.0.0` versions and `@rovixjs-internal/*` names are private placeholders, not release decisions.

Phase 02 developer documentation:

- [Monorepo and package conventions](./docs/development/monorepo.md)
- [Toolchain, testing, and CI](./docs/development/toolchain.md)

Phase 03 developer documentation:

- [Core lifecycle implementation and requirement checklist](./docs/development/phase-03-core-lifecycle.md)

Phase 04 developer documentation:

- [HTTP integration implementation and requirement checklist](./docs/development/phase-04-http-integration.md)

Phase 05 developer documentation:

- [Routing and middleware implementation and requirement checklist](./docs/development/phase-05-routing-middleware.md)

## Contributing

See [CONTRIBUTING.md](./CONTRIBUTING.md). HTTP and routing changes must preserve the `router -> http`, `node -> http`, and `node -> core` dependency direction. File discovery/manifests, public DI/features, process signals, and optional integrations remain deferred.

## License and release

The license, npm scope, supported Node.js baseline, public API stability policy, and first release version are pending owner decisions. RovixJS has not been published.
