# Phase 06 — Dependency Injection & Feature System: Architecture & API Specification

Status: Phase 06 Refined Design Specification & API Proposal  
Created: 2026-11-11  
Authority: `ROVIXJS_MASTER_SPEC.md` (`DI-001` through `DI-008`, `FEATURE-001` through `FEATURE-005`), `docs/architecture/DECISIONS.md` (`ADR-001`, `ADR-006`, `ADR-007`, `OPEN-005`), `docs/architecture/ARCHITECTURE.md`.  
Target Phase: Phase 06  
Notice: Design proposal conditionally approved. Updated to address final review requirements before implementation.

> [!IMPORTANT]
> **Documentation Classification — `Historical` (`Superseded` in draft snippets)**: This specification records the Phase 06 design proposal and is preserved for architectural history. The implemented DI and feature system (`ADR-029`) is **`Current`** and documented in [Dependency Injection and Features](../guides/dependency-injection-and-features.md) and [`packages/core/README.md`](../../packages/core/README.md). Pre-implementation snippet APIs in this document such as `ctx.readJsonBody()` are **`Superseded`** (current handlers use `await ctx.readJson()` on standard routes or `await readJsonBody(ctx.request)` from `@rovixjs-internal/http` / `@rovixjs-internal/router` / `@rovixjs-internal/node`).

---

## 1. Executive Summary & Design Vision

RovixJS is an opinionated, lightweight, production-ready Node.js backend framework. It is designed around two foundational architectural principles:

1. **Feature-Oriented Architecture (`ARCH-001`):** Applications are partitioned into domain/product slices rather than technical layers (Controller/Service/Module).
2. **Hybrid Programming Model (`ARCH-002`):** Functional programming and class-based programming are both first-class citizens. Neither is a secondary wrapper or an afterthought.

### Core DX Goals

- **Minimal Boilerplate:** No mandatory decorators (`@Injectable()`, `@Controller()`), no `reflect-metadata`, and no mandatory factory functions returning nested service objects.
- **Strong Type Safety:** Strict TypeScript inference across route parameters, route paths, controller action names, and feature contexts without requiring `any` shortcuts.
- **Explicit & Testable:** Functional services accept explicit context types; class services use constructor injection. Both are 100% unit-testable without spinning up containers or mocking framework internals.
- **Express & Fastify Simplicity with Complete Framework Capabilities:** Declarative route mapping, precompiled routing/middleware, true application isolation (no global mutable singletons), and deterministic lifecycle management.

---

## 2. Architecture & Package Boundaries

The inward dependency direction established in Phases 01 through 05 remains strictly preserved:

```text
packages/router ---> packages/http <--- packages/node ---> packages/core
```

### Boundary Responsibilities

1. **`packages/core` (Zero Runtime Dependencies):**
   - Owns `createToken`, `defineProvider`, and `defineFeature`.
   - Owns the **One Unified Graph Compiler**, **Topological Sorter**, **Scope Validator**, and **Feature Visibility Validator**.
   - Integrates with the existing 6-state lifecycle (`created`, `initializing`, `ready`, `shuttingDown`, `stopped`, `failed`) and `ResourceManager` for reverse disposal.
   - Core has **zero knowledge** of HTTP, routing, or Node servers.
2. **`packages/http` (Transport-Neutral Request Scopes):**
   - Defines the minimal transport-neutral `RouteContext` and `RequestScopeContext` contracts.
   - Bridges request lifecycles to request-scoped dependency caches without importing Core internals.
3. **`packages/router` (Zero DI Coupling):**
   - Retains the exact Phase 05 trie-based matcher and middleware engine.
   - Features compile their declarative route tables into standard Phase 05 `RouteRegistry` calls (`get`, `post`, `group`, `use`) at startup.
   - Preserves all Phase 05 routing behaviors (static > dynamic > catch-all precedence, path safety, null-prototype params).
4. **`packages/node` (Adapter Layer):**
   - Connects incoming `node:http` requests to request scope creation and cleanup upon response completion or abort.

---

## 3. TypeScript Organization

To avoid repetitive parameter definitions and long type lists, feature types are organized into clear layers:

```ts
// 1. Domain Entities & Value Objects
export interface User {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  readonly createdAt: Date;
}

// 2. Data Transfer Objects (DTOs)
export interface CreateUserDto {
  readonly name: string;
  readonly email: string;
}

export interface UpdateUserDto {
  readonly name?: string;
  readonly email?: string;
}

// 3. Repository / Integration Contracts
export interface UsersRepository {
  create(dto: CreateUserDto): Promise<User>;
  delete(id: string): Promise<boolean>;
  findAll(): Promise<readonly User[]>;
  findById(id: string): Promise<User | null>;
}

// 4. Feature-Specific Functional Context
export interface UsersContext {
  readonly usersRepository: UsersRepository;
}
```

By defining `UsersContext` as a plain interface, any function needing the repository can simply accept `ctx: UsersContext`. In unit tests, passing `{ usersRepository: mockRepo }` satisfies the contract directly.

---

## 4. Functional API Design & Type-Safe Context

The Functional API is designed for clean, concise, arrow-function-friendly authoring.

### 4.1. Functional Services

Services are pure or context-driven functions. They avoid factory wrappers (`createUsersService(...)`) and ambient global lookups:

```ts
import type { CreateUserDto, User, UsersContext } from "./users.types.js";

export const findAllUsers = (ctx: UsersContext): Promise<readonly User[]> =>
  ctx.usersRepository.findAll();

export const findUserById = (ctx: UsersContext, id: string): Promise<User | null> =>
  ctx.usersRepository.findById(id);

export const createUser = (ctx: UsersContext, dto: CreateUserDto): Promise<User> => {
  if (!dto.email.includes("@")) {
    throw new Error("Invalid email address.");
  }
  return ctx.usersRepository.create(dto);
};
```

### 4.2. Type-Safe `FeatureHandlerContext<TContext>`

To ensure type-safe access to the feature context without unsafe casts, property name collisions, or duplicated parameter structures:

```ts
import type { RouteContext } from "@rovixjs/router";
import type { HttpRequest } from "@rovixjs/http";

export interface FeatureHandlerContext<
  TContext,
  TRequest extends HttpRequest = HttpRequest,
> extends RouteContext<TRequest> {
  /** The pristine, strongly typed feature context slice. */
  readonly context: TContext;
}
```

By providing `readonly context: TContext`:

- The feature context is cleanly isolated under `ctx.context`, guaranteeing that route properties (`params`, `query`, `request`) never collide with domain service names.
- Service functions requiring `UsersContext` can be called directly without casting:
  ```ts
  const users = await findAllUsers(ctx.context);
  ```
- No type assertions (`as unknown as ...`), no phantom generics, and no runtime object duplication are required.

### 4.3. Functional Route Handlers

```ts
import type { FeatureHandlerContext } from "@rovixjs/core";
import type { HttpResponse } from "@rovixjs/http";
import { createUser, findAllUsers, findUserById } from "./users.service.js";
import type { CreateUserDto, UsersContext } from "./users.types.js";

export const getUsers = async (ctx: FeatureHandlerContext<UsersContext>): Promise<HttpResponse> => {
  const users = await findAllUsers(ctx.context);
  return {
    body: JSON.stringify(users),
    headers: { "content-type": "application/json" },
    statusCode: 200,
  };
};

export const getUser = async (ctx: FeatureHandlerContext<UsersContext>): Promise<HttpResponse> => {
  const user = await findUserById(ctx.context, ctx.params["id"]!);
  if (!user) {
    return {
      body: JSON.stringify({ message: "User not found" }),
      headers: { "content-type": "application/json" },
      statusCode: 404,
    };
  }
  return {
    body: JSON.stringify(user),
    headers: { "content-type": "application/json" },
    statusCode: 200,
  };
};

export const postUser = async (ctx: FeatureHandlerContext<UsersContext>): Promise<HttpResponse> => {
  const body = (await ctx.readJsonBody()) as CreateUserDto;
  const user = await createUser(ctx.context, body);
  return {
    body: JSON.stringify(user),
    headers: { "content-type": "application/json" },
    statusCode: 201,
  };
};
```

---

## 5. Class-Based API Design & Controller Instance Binding

Classes are fully supported as first-class citizens. They use simple constructor injection without requiring decorators or `reflect-metadata`.

### 5.1. Class Services & Repositories

Classes declare dependencies explicitly using the static `inject` property (`OPEN-005` Option A/C):

```ts
import { DatabaseToken, type DatabaseClient } from "../database/database.feature.js";
import type { CreateUserDto, User, UsersRepository } from "./users.types.js";

export class SqlUsersRepository implements UsersRepository {
  static readonly inject = [DatabaseToken] as const;

  constructor(private readonly db: DatabaseClient) {}

  async findAll(): Promise<readonly User[]> {
    return this.db.query<User>("SELECT * FROM users");
  }

  async findById(id: string): Promise<User | null> {
    const results = await this.db.query<User>("SELECT * FROM users WHERE id = $1", [id]);
    return results[0] ?? null;
  }

  async create(dto: CreateUserDto): Promise<User> {
    const results = await this.db.query<User>(
      "INSERT INTO users (name, email) VALUES ($1, $2) RETURNING *",
      [dto.name, dto.email],
    );
    return results[0]!;
  }

  async delete(id: string): Promise<boolean> {
    const count = await this.db.execute("DELETE FROM users WHERE id = $1", [id]);
    return count > 0;
  }
}

export class UsersService {
  static readonly inject = [SqlUsersRepository] as const;

  constructor(private readonly repository: UsersRepository) {}

  findAll(): Promise<readonly User[]> {
    return this.repository.findAll();
  }

  findById(id: string): Promise<User | null> {
    return this.repository.findById(id);
  }

  create(dto: CreateUserDto): Promise<User> {
    return this.repository.create(dto);
  }
}
```

### 5.2. Class-Based Controllers & Method Binding

In JavaScript/TypeScript, passing a controller method as an uncurried callback risks detaching `this`. RovixJS guarantees that whenever a route points to a controller method, **the method is strictly bound to the controller instance**.

```ts
import type { RouteContext } from "@rovixjs/router";
import type { HttpResponse } from "@rovixjs/http";
import { UsersService } from "./users.service.js";
import type { CreateUserDto } from "./users.types.js";

export class UsersController {
  static readonly inject = [UsersService] as const;

  constructor(private readonly service: UsersService) {}

  async getUsers(_ctx: RouteContext): Promise<HttpResponse> {
    // `this.service` is guaranteed to be bound and valid
    const users = await this.service.findAll();
    return {
      body: JSON.stringify(users),
      headers: { "content-type": "application/json" },
      statusCode: 200,
    };
  }

  async getUser(ctx: RouteContext): Promise<HttpResponse> {
    const user = await this.service.findById(ctx.params["id"]!);
    if (!user) {
      return {
        body: JSON.stringify({ message: "User not found" }),
        headers: { "content-type": "application/json" },
        statusCode: 404,
      };
    }
    return {
      body: JSON.stringify(user),
      headers: { "content-type": "application/json" },
      statusCode: 200,
    };
  }

  async createUser(ctx: RouteContext): Promise<HttpResponse> {
    const body = (await ctx.readJsonBody()) as CreateUserDto;
    const user = await this.service.create(body);
    return {
      body: JSON.stringify(user),
      headers: { "content-type": "application/json" },
      statusCode: 201,
    };
  }
}
```

#### How Controller Instance Binding Is Guaranteed

During route compilation at startup:

1. The container resolves or retrieves the controller instance `const controllerInstance = container.get(controllerClass)`.
2. The route action is verified to exist on the controller instance. If it does not exist or is not a method, route compilation throws a descriptive `ROVIX_FEATURE_ACTION_INVALID` error before any requests are served.
3. The dispatched handler is created as:
   ```ts
   const handler = (context: RouteContext) => controllerInstance[action](context);
   ```
4. This guarantees that `this` inside the controller method always points to `controllerInstance`, with zero performance overhead compared to manual closures.

---

## 6. Route API Design

RovixJS supports declarative route tables for both Functional and Class-Based styles.

### 6.1. Functional Route Map

Routes map HTTP method and path expressions directly to handler functions:

```ts
import { getUser, getUsers, postUser } from "./users.handlers.js";

export const usersFunctionalRoutes = {
  prefix: "/users",
  routes: {
    "GET /": getUsers,
    "GET /:id": getUser,
    "POST /": postUser,
  },
} as const;
```

### 6.2. Class-Based Route Map

Routes map HTTP method and path expressions to controller method action names:

```ts
import { UsersController } from "./users.controller.js";

export const usersClassRoutes = {
  prefix: "/users",
  controller: UsersController,
  routes: {
    "GET /": "getUsers",
    "GET /:id": "getUser",
    "POST /": "createUser",
  },
} as const;
```

### 6.3. Route Map Type Safety

The route table is strictly typed in TypeScript:

- **Method & Path Validation:** Key must match `${HttpMethod} /${string}`. Typos like `"GETS /"` or `"GET /users"` are rejected at compile time.
- **Controller Action Validation:** In class-based routing, the target string must be a valid method name on the controller class: `keyof ControllerActions<TController>`.
- **Per-Route Middleware & Options:** If a route requires authentication, rate-limiting, or validation schemas, an expanded object form is supported:

```ts
routes: {
  "GET /": getUsers,
  "POST /": {
    middleware: [authenticate],
    handler: postUser, // or action: "createUser" for class controllers
  },
}
```

### 6.4. Compilation to Phase 05 Router Engine

During application initialization, the declarative route map translates directly into Phase 05 `RouteRegistry` calls:

1. `"GET /:id"` with prefix `"/users"` becomes method `"GET"` and path `"/users/:id"`.
2. For class controllers, an invoker closure dispatches the request to `controllerInstance[action](ctx)`.
3. The registered routes enter the existing Phase 05 trie matcher:
   - Static routes (`/users/profile`) strictly precede dynamic routes (`/users/:id`), which precede catch-all routes (`/users/*path`).
   - Path normalization, parameter decoding, and null-prototype parameter records are preserved.

---

## 7. Feature Provider Visibility & Cross-Feature Boundaries (`FEATURE-005`, `ADR-007`)

Features in RovixJS act as strict architectural boundaries. The framework prevents accidental spaghetti coupling between features.

### 7.1. Visibility Rules

1. **Private by Default:** All providers declared in a feature are private to that feature unless explicitly enumerated in `exports: [...]`.
2. **Explicit Cross-Feature Dependencies:** If Feature $A$ wishes to consume an exported provider from Feature $B$, Feature $A$ must explicitly declare Feature $B$ in `dependencies: [featureB]`.
3. **Application Globals:** Infrastructure features (e.g. `configFeature`, `loggerFeature`) can declare `global: true`. Exported tokens from global features are visible to all features without explicit dependency declaration.
4. **Boundary Verification at Startup:**
   During graph compilation:
   - If Feature $A$ injects a token owned by Feature $B$, but Feature $B$ did **not** export it:
     ```text
     ROVIX_FEATURE_VISIBILITY_ERROR: Token 'users.internalHelper' is private to feature 'users' and cannot be consumed by feature 'orders'.
     ```
   - If Feature $A$ injects a token exported by Feature $B$, but Feature $A$ did **not** declare Feature $B$ in `dependencies`:
     ```text
     ROVIX_FEATURE_VISIBILITY_ERROR: Feature 'orders' depends on token 'users.repository' exported by feature 'users', but does not declare 'users' in dependencies.
     ```
   - If Feature $A$ and Feature $B$ depend on each other cyclically:
     ```text
     ROVIX_FEATURE_CYCLE: Circular feature dependency detected: orders -> users -> orders.
     ```

### 7.2. Feature Definitions with Visibility Boundaries

```ts
import { createToken, defineFeature, defineProvider } from "@rovixjs/core";
import { SqlUsersRepository } from "./users.repository.js";
import { UsersRepositoryToken } from "./users.types.js";
import { usersFunctionalRoutes } from "./users.routes.js";

export const usersFunctionalFeature = defineFeature({
  name: "users",
  dependencies: [databaseFeature], // Explicit dependency on databaseFeature
  providers: [
    defineProvider({
      provide: UsersRepositoryToken,
      useClass: SqlUsersRepository,
    }),
    InternalUserPasswordHasher, // Private to usersFeature!
  ],
  context: (container) => ({
    usersRepository: container.get(UsersRepositoryToken),
  }),
  // Only UsersRepositoryToken is accessible outside this feature:
  exports: [UsersRepositoryToken],
  routes: usersFunctionalRoutes,
});
```

---

## 8. One Shared DI Engine & Scopes

There is **exactly one** DI container and dependency resolution engine. Both functional contexts and class-based controllers/services compile into the same topological graph and are cached/resolved by the same `CompiledProviderGraph`.

### 8.1. Provider Forms

1. **Class Provider:** `useClass: ClassConstructor` (instantiated via `new Class(...)`).
2. **Factory Provider:** `factory: (...deps) => Promise<T> | T` (asynchronous instantiation supported).
3. **Value Provider:** `useValue: T` (pre-existing instance or configuration).
4. **Alias Provider:** `useExisting: Token` (maps an interface/abstract token to another token).

### 8.2. Scopes, Lifecycle & Performance Implications

| Scope                     | Instantiation                            | Caching                                           | Lifecycle / Disposal                                                                                          | Performance Profile                                                                                             |
| :------------------------ | :--------------------------------------- | :------------------------------------------------ | :------------------------------------------------------------------------------------------------------------ | :-------------------------------------------------------------------------------------------------------------- |
| **`singleton` (Default)** | Once during startup in topological order | Cached permanently in the application container   | Async `initialize()` on startup; reverse `dispose()` on application shutdown under `shutdownTimeoutMs`        | $\mathcal{O}(1)$ direct pointer/map lookup. **Zero allocations on the request hot path.**                       |
| **`transient`**           | Fresh instance upon every resolution     | None (never retained by container)                | Garbage-collected with caller. Container does not track disposal to prevent memory leaks                      | Instantiation cost upon each resolution. Ideal for lightweight formatters, validators, or stateful calculators. |
| **`request` (Opt-in)**    | Once per HTTP request lifecycle          | Cached in the request's `RequestScopeContext` map | Disposed in reverse order immediately when the response finishes, errors, or client aborts (`request.signal`) | Small allocation of a single `Map` per request _only if_ the route uses request-scoped dependencies.            |

### 8.3. Scope Invariants & Validation

The unified graph compiler validates scope directions during startup:

- **Singleton $\to$ Singleton:** Valid.
- **Singleton $\to$ Transient:** Valid (created once at singleton construction).
- **Singleton $\to$ Request:** **STRICTLY FORBIDDEN.** Injecting a request-scoped provider into an application singleton would capture request state process-wide, causing catastrophic concurrency leaks. Startup immediately halts with:
  ```text
  ROVIX_DI_SCOPE_VIOLATION: Singleton provider 'usersService' cannot depend on request-scoped provider 'currentTenant' (path: usersService -> currentTenant).
  ```
- **Request $\to$ Singleton:** Valid (request scope can read any application singleton).
- **Request $\to$ Request:** Valid.

---

## 9. Lifecycle, Cleanup & Request Scope

### 9.1. Application Lifecycle Integration

The DI container coordinates with Core's existing lifecycle:

1. **`initializing`:**
   - Feature and provider registries are sealed.
   - Cross-feature visibility, circular dependencies, and scopes are validated.
   - Singletons are constructed in topological order.
   - If a provider defines `initialize(instance)`, it is awaited.
   - If a provider defines `dispose(instance, signal)`, its disposer is registered in `ResourceManager`.
2. **Startup Failure Rollback:**
   - If any provider fails initialization, all already-initialized providers are disposed in reverse order under `rollbackTimeoutMs`.
   - The original cause is preserved in `ApplicationInitializationError`.
3. **`shuttingDown`:**
   - Reverse disposal executes under one `shutdownTimeoutMs` deadline with cooperative `AbortSignal`.
   - Disposals are aggregated into `ApplicationShutdownError` if any fail.

### 9.2. Request Scope Lifecycle Integration

1. On request arrival, if the route requires request-scoped dependencies, the HTTP adapter creates a child `RequestScopeContext`:
   - Contains an isolated `Map<Token, unknown>` for request-cached instances.
   - Contains an array of request-scoped disposers.
2. During request execution, resolving a request-scoped provider caches the instance in the request map.
3. When the HTTP response finishes, errors, or aborts (`request.signal` fires):
   - All request disposers run in reverse order.
   - The request map is cleared for immediate garbage collection.

---

## 10. Error Handling & Diagnostics

All errors carry stable codes, structured causes, and safe diagnostic contexts without secrets:

| Error Code                       | Meaning                                                | Context                                     |
| :------------------------------- | :----------------------------------------------------- | :------------------------------------------ |
| `ROVIX_CORE_PROVIDER_MISSING`    | Required token not found.                              | `{ token, path, requestingFeature }`        |
| `ROVIX_CORE_PROVIDER_CYCLE`      | Circular dependency detected.                          | `{ token, path }` (e.g. `A -> B -> C -> A`) |
| `ROVIX_CORE_PROVIDER_DUPLICATE`  | Token registered twice without override.               | `{ token, existingOwner, newOwner }`        |
| `ROVIX_DI_SCOPE_VIOLATION`       | Singleton depends on request scope.                    | `{ singletonToken, requestToken, path }`    |
| `ROVIX_FEATURE_VISIBILITY_ERROR` | Feature consumes unexported or undeclared token.       | `{ feature, targetFeature, token }`         |
| `ROVIX_FEATURE_CYCLE`            | Circular feature dependency.                           | `{ featurePath }`                           |
| `ROVIX_FEATURE_ACTION_INVALID`   | Controller method does not exist or is not a function. | `{ controller, action }`                    |
| `ROVIX_DI_OVERRIDE_FORBIDDEN`    | Attempted override on a `final: true` provider.        | `{ token, feature }`                        |
| `ROVIX_DI_METADATA_MISSING`      | Class has parameters but no `inject` metadata.         | `{ className, expectedArgsCount }`          |

---

## 11. Testing Ergonomics & Examples

### 11.1. Testing Functional Services (Zero Container Overhead)

Functional service functions do not require the DI container in unit tests:

```ts
import { describe, expect, it, vi } from "vitest";
import { createUser, findAllUsers } from "./users.service.js";
import type { UsersRepository } from "./users.types.js";

describe("Users Functional Service", () => {
  it("finds all users using provided context", async () => {
    const mockRepo: UsersRepository = {
      create: vi.fn(),
      delete: vi.fn(),
      findAll: vi.fn().mockResolvedValue([
        {
          id: "1",
          name: "Alice",
          email: "alice@test.com",
          createdAt: new Date(),
        },
      ]),
      findById: vi.fn(),
    };

    const users = await findAllUsers({ usersRepository: mockRepo });
    expect(users).toHaveLength(1);
    expect(users[0]?.name).toBe("Alice");
    expect(mockRepo.findAll).toHaveBeenCalledOnce();
  });
});
```

### 11.2. Testing Class Services

Class services accept mock dependencies in their constructor:

```ts
import { describe, expect, it, vi } from "vitest";
import { UsersService } from "./users.service.js";

describe("UsersService (Class)", () => {
  it("delegates creation to repository", async () => {
    const mockRepo = {
      create: vi.fn().mockResolvedValue({
        id: "1",
        name: "Bob",
        email: "bob@test.com",
        createdAt: new Date(),
      }),
      delete: vi.fn(),
      findAll: vi.fn(),
      findById: vi.fn(),
    };

    const service = new UsersService(mockRepo);
    const user = await service.create({ name: "Bob", email: "bob@test.com" });
    expect(user.id).toBe("1");
    expect(mockRepo.create).toHaveBeenCalledWith({
      name: "Bob",
      email: "bob@test.com",
    });
  });
});
```

### 11.3. Integration Testing with Application Overrides

```ts
import { describe, expect, it } from "vitest";
import { createApplication } from "@rovixjs/core";
import { usersFunctionalFeature } from "./users.feature.js";
import { UsersRepositoryToken } from "./users.types.js";

describe("Users Feature Integration", () => {
  it("resolves feature with mocked repository override", async () => {
    const mockRepo = {
      create: async () => ({
        id: "1",
        name: "Test",
        email: "test@test.com",
        createdAt: new Date(),
      }),
      delete: async () => true,
      findAll: async () => [],
      findById: async () => null,
    };

    const app = createApplication({
      configuration: { input: {}, validate: (x) => x },
      features: [usersFunctionalFeature],
      overrides: [{ action: "replace", token: UsersRepositoryToken, useValue: mockRepo }],
    });

    await app.initialize();
    expect(app.state).toBe("ready");
    await app.shutdown();
  });
});
```

---

## 12. Review from Diverse Developer Perspectives

1. **Beginner:** No magic, no decorators, and no complex provider cascade. You write a function that takes `ctx` or a class that takes constructor parameters.
2. **Express Developer:** Intuitive route definitions and middleware flow, but with strict type safety, dependency injection, and no `req.app.locals` monkey-patching.
3. **Fastify Developer:** Feels like encapsulated Fastify plugins, with precompiled routing and high throughput, plus structured reverse disposal.
4. **TypeScript Developer:** Template literal route checking, keyof controller method validation, and interface context slicing without `any` shortcuts.
5. **Enterprise Developer:** Strict boundary enforcement (`exports`), cyclic dependency rejection, scope leak protection, and zero shared mutable container state between parallel tests.

---

## 13. Performance, Memory & Benchmarking

- **No Reflection Overhead:** Without `reflect-metadata`, startup is instantaneous and memory usage remains minimal.
- **Precomputed Resolvers:** Graph validation and topological sort execute once during bootstrap ($\mathcal{O}(V + E)$). Lookups for singletons are $\mathcal{O}(1)$ direct map/array accesses.
- **Zero Request-Path Allocations for Singletons:** Singletons are referenced directly. Request containers allocate only a single lightweight map for request-scoped singletons when requested.
- **Benchmark Plan:** To be benchmarked in Phase 10 under `PERF-005` comparing:
  1. Startup time with 100, 500, and 1,000 providers.
  2. Request throughput and p99 latency between functional handlers and class controllers.
  3. Memory consumption before and after 100,000 requests.

---

## 14. Architectural Trade-offs & Rejected Alternatives

1. **Rejected: Mandatory Decorators (`@Injectable()`, `@Controller()`)**
   - _Reason:_ Violates `VISION-010` and `ADR-006`. Requires `experimentalDecorators` and `emitDecoratorMetadata`, introduces vendor lock-in, and degrades build performance.
2. **Rejected: Hidden Global Service Locator / Ambient `inject()`**
   - _Reason:_ Calling `inject(Token)` inside function bodies relies on global state or `AsyncLocalStorage`, which hurts performance, breaks outside HTTP contexts (e.g. CLI/jobs), and obscures dependencies.
3. **Rejected: Factory-Wrapped Service Modules (`createUserService()`)**
   - _Reason:_ Forces developers into repetitive closures and factory boilerplate. Context-parameter functions (`findAllUsers(ctx)`) are simpler, faster, and more arrow-friendly.
4. **Rejected: NestJS-style Controller/Service/Module Hierarchy**
   - _Reason:_ Violates `VISION-009`. RovixJS organizes by product features, keeping routing, business logic, and providers together.

---

## 15. Approvals & Implementation Readiness

The refined design satisfies all conditional approval requirements:

1. `FeatureHandlerContext<T>` provides type-safe access to the feature context under `ctx.context` without unsafe casts or parameter clashes.
2. Feature provider visibility and cross-feature dependency boundaries are strictly enforced.
3. Controller instance method binding is guaranteed via dedicated invoker closures with action existence validation.
4. One shared DI container and resolution engine powers both functional and class-based styles.
5. Singleton, transient, and request-scoped behaviors, lifecycles, and performance characteristics are formally specified.
