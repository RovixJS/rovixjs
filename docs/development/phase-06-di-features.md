# Phase 06 Dependency Injection and Feature System

Status: Implemented and locally validated  
Date: 2026-11-11  
Authority: `ROVIXJS_MASTER_SPEC.md` (`DI-001` through `DI-008`, `FEATURE-001` through `FEATURE-005`), `docs/architecture/DECISIONS.md` (`ADR-001`, `ADR-006`, `ADR-007`, `ADR-029`, `OPEN-005`), `docs/architecture/ARCHITECTURE.md`.

## Scope

Phase 06 delivers a production-oriented Dependency Injection and Feature System in `packages/core` that unifies Functional and Class-Based application architectures as equal first-class citizens. The implementation adheres strictly to the zero-decorator, zero-reflection identity of RovixJS.

## Requirement Checklist

| Area                      | Implementation                                                                                                                                                 | Verification                                                                                 |
| :------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------- |
| **Tokens**                | Branded typed tokens via `createToken<T>()`, class constructors, strings, and symbols.                                                                         | `tests/core-features-di.test.ts` token creation, branding, formatting, and validation tests. |
| **Constructor DI**        | `static readonly inject = [...] as const` on classes and external `defineProvider({ useClass, inject })`. Classes with args but missing metadata fail startup. | Class constructor metadata enforcement and parameter resolution tests.                       |
| **Providers**             | Class, factory (async/sync), value, and alias providers via `defineProvider()`.                                                                                | Provider definition and resolution unit tests.                                               |
| **Scopes**                | `singleton` (default, process-lifetime), `transient` (fresh per resolution), and `request` (request-cached).                                                   | Singletons, transients, and request-scope isolation and cleanup tests.                       |
| **Scope Invariants**      | Startup validation detects and rejects singleton providers depending on request-scoped providers (`ROVIX_DI_SCOPE_VIOLATION`).                                 | Scope violation failure tests with dependency paths.                                         |
| **Feature System**        | `defineFeature()` with dependencies, providers, exports, routes, middleware, and lifecycle hooks.                                                              | Feature registration, composition, and lifecycle tests.                                      |
| **Feature Visibility**    | Providers private by default; cross-feature consumption requires explicit `exports` and declared `dependencies` (or `global: true`).                           | Cross-feature boundary and visibility rejection tests.                                       |
| **Cycle Detection**       | Topological sort detects circular provider dependencies (`ROVIX_CORE_PROVIDER_CYCLE`) and circular feature dependencies (`ROVIX_FEATURE_CYCLE`).               | Cycle detection tests with complete cyclic path diagnostics.                                 |
| **Functional API**        | Features map dependencies to typed context slices (`context: (c) => TContext`); handlers receive `FeatureHandlerContext<T>` with `ctx.context`.                | Functional service and handler integration tests with typed context.                         |
| **Class API & Binding**   | Route tables support controller classes with action strings; invokers guarantee `this` remains strictly bound to the controller instance.                      | Controller instance method binding tests verifying `this.service` access.                    |
| **Route Compilation**     | Declarative `"METHOD /path"` route tables compiled at startup into standard route definitions with middleware composition.                                     | Route compilation, prefix normalization, and invalid route format tests.                     |
| **Overrides**             | Application-level feature replacement/disabling and provider replacement. Providers marked `final: true` cannot be overridden.                                 | Override tests verifying replacements, disabling, and final protection.                      |
| **Isolation**             | Independent `createApplication` instances run side-by-side with identical tokens and classes without state leakage.                                            | Multi-application parallel isolation tests.                                                  |
| **Lifecycle Integration** | Providers initialize in topological order; fail-startup triggers reverse rollback; graceful shutdown disposes resources in reverse order.                      | Startup rollback and shutdown reverse disposal tests.                                        |

## Public Prototype

### Functional Feature

```ts
import { createToken, defineFeature, defineProvider } from "@rovixjs-internal/core";

export interface UsersRepository {
  findAll(): Promise<readonly string[]>;
}

export const UsersRepositoryToken = createToken<UsersRepository>("users.repository");

export interface UsersContext {
  readonly usersRepository: UsersRepository;
}

export const findAllUsers = (ctx: UsersContext) => ctx.usersRepository.findAll();

export const usersFeature = defineFeature<UsersContext>({
  context: (container) => ({
    usersRepository: container.get(UsersRepositoryToken),
  }),
  name: "users",
  providers: [
    defineProvider({
      provide: UsersRepositoryToken,
      useValue: { findAll: async () => ["Alice", "Bob"] },
    }),
  ],
  routes: {
    prefix: "/users",
    routes: {
      "GET /": async (ctx) => {
        const users = await findAllUsers(ctx.context);
        return { statusCode: 200, body: JSON.stringify(users) };
      },
    },
  },
});
```

### Class-Based Feature

```ts
import { defineFeature } from "@rovixjs-internal/core";

export class UsersRepository {
  async findAll() {
    return ["Alice", "Bob"];
  }
}

export class UsersService {
  static readonly inject = [UsersRepository] as const;
  constructor(readonly repository: UsersRepository) {}

  findAll() {
    return this.repository.findAll();
  }
}

export class UsersController {
  static readonly inject = [UsersService] as const;
  constructor(readonly service: UsersService) {}

  async getUsers() {
    const users = await this.service.findAll();
    return { statusCode: 200, body: JSON.stringify(users) };
  }
}

export const usersClassFeature = defineFeature({
  name: "usersClass",
  providers: [UsersRepository, UsersService, UsersController],
  routes: {
    controller: UsersController,
    prefix: "/users",
    routes: {
      "GET /": "getUsers",
    },
  },
});
```

### Application Composition

```ts
import { createApplication } from "@rovixjs-internal/core";

const app = createApplication({
  configuration: { input: {}, validate: (x) => x },
  features: [usersFeature],
  overrides: [{ action: "replace", token: UsersRepositoryToken, useValue: mockRepo }],
});

await app.initialize();
// app.container provides access to application singletons
// app.routes contains precompiled, bound route handlers
await app.shutdown();
```

## Validation Checklist

- [x] Frozen pnpm installation
- [x] Prettier check (`pnpm format:check`)
- [x] ESLint with zero warnings (`pnpm lint`)
- [x] Strict TypeScript project build (`pnpm typecheck`)
- [x] Full workspace build (`pnpm build`)
- [x] Complete Vitest suite with coverage (`pnpm test`)
- [x] Core, HTTP, Node, and Router regression suites
- [x] Packed ESM and TypeScript consumer tests (`pnpm validate:packages`)
- [x] Workspace package graph validation (`pnpm validate:workspace`)
- [x] `git diff --check`

Validation ran with pnpm 12.9.1 and Node.js 24.20.0. Vitest passed 118 tests across 9 files (35 dedicated to Phase 06 DI and features).
V8 coverage for `packages/core` reported **89.92% statements, 77.41% branches, 93.57% functions, and 90.22% lines**.
Overall workspace coverage reported **88.16% statements, 78.49% branches, 88.18% functions, and 88.23% lines**.
