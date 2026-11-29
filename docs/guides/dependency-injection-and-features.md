# Dependency Injection and Feature System

## 1. Introduction

**RovixJS** solves modularity and testability without decorator magic (`@Injectable`, `@Module`) or runtime reflection (`reflect-metadata`). Instead, dependencies are declared explicitly using typed tokens (`createToken`), provider definitions (`defineProvider`), constructor injection metadata (`static readonly inject`), and encapsulated features (`defineFeature`).

At application startup—never during request handling—RovixJS builds the entire dependency graph, detects cycles, catches singleton-depending-on-request scope bugs, verifies feature export visibility, and compiles all feature routes (`ADR-029`).

---

## 2. Core Concepts

### 2.1 Functional & Class Parity

Both styles compile to the exact same internal graph and execute with equal runtime performance:

- **Class constructor DI**: Declare `static readonly inject = [TOKEN_A, TOKEN_B] as const;` on a service or controller class, and receive resolved dependencies as constructor arguments.
- **Factory / Functional providers**: Use `defineProvider({ provide, inject, factory })` and read dependencies cleanly inside `defineFeature({ context, routes })`.

### 2.2 Provider Scopes

| Scope       | Lifetime                                                        | Can Depend On                              |
| :---------- | :-------------------------------------------------------------- | :----------------------------------------- |
| `singleton` | Created once per app startup, cached, disposed at shutdown      | `singleton`, `transient` (never `request`) |
| `transient` | Created fresh on every `.get(token)` call                       | `singleton`, `transient`, `request`        |
| `request`   | Created once per HTTP request scope, disposed when request ends | `singleton`, `transient`, `request`        |

If a `singleton` attempts to inject a `request`-scoped provider, RovixJS rejects startup with `ProviderScopeError`.

### 2.3 Feature Encapsulation

Providers declared inside a `defineFeature(...)` module are **private to that feature** unless:

1. Listed in the feature's `exports: [...]` array AND imported via `dependencies: [peerFeature]`, OR
2. The exporting feature sets `global: true`.

### 2.4 Plain JavaScript (`static inject`) Parity

In plain `.mjs` JavaScript, declare `static inject = [...]` on a class or pass `inject: [...]` to `defineProvider` to achieve identical constructor DI without decorators or TypeScript-only syntax:

**File:** `src/di-javascript.mjs`

```js
import assert from "node:assert/strict";
import { createApplication, createToken, defineProvider } from "@rovixjs-internal/core";

const PREFIX_TOKEN = createToken("Prefix");

class GreetingService {
  static inject = [PREFIX_TOKEN];

  constructor(prefix) {
    this.prefix = prefix;
  }

  format(name) {
    return `${this.prefix}, ${name}!`;
  }
}

const app = createApplication({
  configuration: { input: {}, validate: (v) => v },
  providers: [defineProvider({ provide: PREFIX_TOKEN, useValue: "Hello" }), GreetingService],
});

await app.initialize();
assert.equal(app.container?.get(GreetingService).format("RovixJS"), "Hello, RovixJS!");
await app.shutdown();
```

---

## 3. Quick Start

**File:** `src/di-quickstart.ts`

```ts
import {
  createToken,
  defineFeature,
  defineProvider,
  type FeatureHandlerContext,
  type ProviderDefinition,
} from "@rovixjs-internal/core";
import { createApplication, type NodeHttpRequest, type RouteContext } from "@rovixjs-internal/node";

interface Clock {
  nowIso(): string;
}

const CLOCK_TOKEN = createToken<Clock>("Clock");

class GreetingService {
  static readonly inject = [CLOCK_TOKEN] as const;
  private readonly clock: Clock;

  constructor(clock: Clock) {
    this.clock = clock;
  }

  greet(name: string) {
    return { message: `Hello, ${name}!`, at: this.clock.nowIso() };
  }
}

const GREETING_SERVICE_TOKEN = createToken<GreetingService>("GreetingService");

interface GreetingContext {
  readonly greetings: GreetingService;
}

const greetingFeature = defineFeature<GreetingContext>({
  name: "greeting",
  providers: [
    defineProvider({
      provide: CLOCK_TOKEN,
      useValue: { nowIso: () => new Date().toISOString() },
    }) as ProviderDefinition,
    defineProvider({
      provide: GREETING_SERVICE_TOKEN,
      useClass: GreetingService,
      inject: [CLOCK_TOKEN],
    }) as ProviderDefinition,
  ],
  context: (container) => ({
    greetings: container.get(GREETING_SERVICE_TOKEN),
  }),
  routes: {
    prefix: "/api",
    routes: {
      "GET /hello/:name": (
        ctx: FeatureHandlerContext<GreetingContext, RouteContext<NodeHttpRequest>>,
      ) => {
        const name = ctx.getParam("name") ?? "world";
        return ctx.json(ctx.context.greetings.greet(name));
      },
    },
  },
});

const app = createApplication({ features: [greetingFeature] });
await app.initialize();

const response = await app.handle({
  body: (async function* () {})(),
  headers: {},
  method: "GET",
  raw: {} as never,
  signal: new AbortController().signal,
  url: "/api/hello/Rovix",
});

console.log(response.statusCode, response.body);
await app.shutdown();
```

---

## 4. Function Reference

### `createToken` (`@rovixjs-internal/core`)

Creates a unique, branded DI token carrying TypeScript type `T`. Two `createToken("Clock")` calls produce distinct tokens (never colliding by string name).

```ts
export function createToken<T>(description: string): Token<T>;
```

- **Parameters**: `description` (`string`, must be non-empty; throws `TypeError` otherwise).
- **Returns**: Frozen `Token<T>` object with unique `symbol` identity and readable description.

### `defineProvider` (`@rovixjs-internal/core`)

Declares a frozen provider definition for value, alias, factory, or class bindings.

```ts
export function defineProvider<T>(options: DefineProviderOptions<T>): ProviderDefinition<T>;
```

Four mutually exclusive declaration forms:

1. **Value provider**: `{ provide, useValue, final?, initialize?, dispose? }`
2. **Alias provider**: `{ provide, useExisting, final? }`
3. **Factory provider**: `{ provide, factory, inject?, scope?, final?, initialize?, dispose? }`
4. **Class provider**: `{ provide, useClass, inject?, scope?, final?, initialize?, dispose? }`

Defaults: `scope` defaults to `"singleton"`. Lifecycle hooks `initialize(instance)` and `dispose(instance, signal)` run automatically on startup and shutdown. Setting `final: true` prevents overrides (attempting an override throws `ProviderOverrideError`).

> [!NOTE]
> **TypeScript Variance Note**: Because `initialize` and `dispose` accept `instance: T` contravariantly, concrete `ProviderDefinition<MyService>` values do not implicitly widen to `ProviderDefinition<unknown>` when placed directly inside `ApplicationOptions.providers`. Cast concrete definitions with `as ProviderDefinition` when mixing distinct provider types in the same array.

### `defineFeature` (`@rovixjs-internal/core`)

Defines a cohesive domain module with private providers, explicit dependencies, exported tokens, middleware, and routes.

```ts
export function defineFeature<TContext = unknown>(
  definition: FeatureDefinition<TContext>,
): FeatureDefinition<TContext>;
```

- **Key Properties**:
  - `name` (`string`, required non-empty)
  - `dependencies` (`readonly FeatureDefinition[]`): Imported peer features whose `exports` become visible here.
  - `providers` (`readonly (ClassConstructor | ProviderDefinition)[]`)
  - `exports` (`readonly ProviderToken[]`): Subset of this feature's tokens exposed to dependents.
  - `global` (`boolean`): Makes `exports` visible to all features without listing `dependencies`.
  - `context` (`(container: Container) => TContext`): Builds the typed `ctx.context` object once during application startup via `compileFeatureRoutes` using the application `Container`. Resolving `"request"`-scoped tokens directly inside `feature.context` throws `ProviderScopeError`; resolve `"singleton"`/`"transient"` dependencies here or resolve `"request"`-scoped services inside per-request handlers/middleware.
  - `middleware` (`readonly unknown[]`): Middleware prepended to routes inside this feature.
  - `routes` (`FeatureRoutesMap | ((routes: RouteRegistry) => void)`): Object route map (`{ prefix?, controller?, routes: { "GET /path": handler | { handler, middleware } | "actionName" } }`) compiled automatically by `compileFeatureRoutes` at startup. _(Note: callback-form functions on `feature.routes` are currently skipped by `compileFeatureRoutes`; pass builder callbacks via `createApplication({ routes })` or `app.controller(...)` instead.)_
  - `initialize` / `dispose`: Feature-level lifecycle hooks.

> [!NOTE]
> **Functional Feature Routes & Request Context**: When a feature supplies both `context` and a functional route map in `routes`, `compileFeatureRoutes` wraps the incoming `RouteContext` via `Object.create(base)` to attach `ctx.context`. In JavaScript, methods on `RouteContext` that read or write private ES fields (`ctx.readJson()`, `ctx.query`, `ctx.getQuery()`, `ctx.state`, `ctx.logger`, `ctx.container`) throw a `TypeError` on prototype-wrapped contexts. Inside functional `feature.routes` handlers with `feature.context`, read JSON bodies via `readJsonBody(ctx.request)` (from `@rovixjs-internal/node`, `@rovixjs-internal/router`, or `@rovixjs-internal/http`), or mount routes via `app.post(...)` / class controllers.

### `compileFeatureRoutes` (`@rovixjs-internal/core`)

Low-level compiler converting `FeatureDefinition[]` into `CompiledFeatureRoute[]` bound to a `Container`. Used internally by `@rovixjs-internal/node`; direct callers can inspect compiled routes in custom runners.

---

## 5. Class and Container Contracts

- **`Container`**: `.get<T>(token)` resolves a provider synchronously (throwing `ProviderMissingError` if unregistered or non-visible across feature boundaries) and `.has(token)` checks existence.
- **`ApplicationContainer`**: Extends `Container` with `.createRequestScope(): RequestScopeContainer`.
- **`RequestScopeContainer`**: Caches `request`-scoped instances for a single HTTP request and disposes them via `.dispose(signal?)` when the request completes.

### Independent Class DI Example

**File:** `src/services/mailer.service.ts`

```ts
import { createToken } from "@rovixjs-internal/core";

export interface MailConfig {
  readonly fromAddress: string;
}

export const MAIL_CONFIG_TOKEN = createToken<MailConfig>("MailConfig");

export class MailerService {
  static readonly inject = [MAIL_CONFIG_TOKEN] as const;
  readonly sent: Array<{ readonly to: string; readonly from: string }> = [];
  private readonly config: MailConfig;

  constructor(config: MailConfig) {
    this.config = config;
  }

  sendWelcome(to: string): void {
    this.sent.push({ from: this.config.fromAddress, to });
  }
}
```

Passing `[defineProvider({ provide: MAIL_CONFIG_TOKEN, useValue: { fromAddress: "noreply@rovixjs.dev" } }), MailerService]` in `providers` allows `container.get(MailerService)` directly—without an extra token if preferred!

---

## 6. Practical Examples

### Example 1: Cross-Feature Exports and Encapsulation

**File:** `src/features/shared-audit.ts`

```ts
import {
  createToken,
  defineFeature,
  defineProvider,
  type ProviderDefinition,
} from "@rovixjs-internal/core";

export const AUDIT_LOG_TOKEN = createToken<string[]>("AuditLog");

export const sharedAuditFeature = defineFeature({
  name: "audit",
  providers: [defineProvider({ provide: AUDIT_LOG_TOKEN, useValue: [] }) as ProviderDefinition],
  exports: [AUDIT_LOG_TOKEN],
});
```

Another feature imports `sharedAuditFeature` via `dependencies: [sharedAuditFeature]` and can immediately resolve `AUDIT_LOG_TOKEN`, while unexported providers remain invisible (`FeatureVisibilityError` if accessed across boundaries).

### Example 2: Replacing Providers with `overrides` in Tests

```ts
const testApp = createApplication({
  features: [greetingFeature],
  overrides: [
    {
      action: "replace",
      token: CLOCK_TOKEN,
      useValue: { nowIso: () => "2026-01-01T00:00:00.000Z" },
    },
  ],
});
```

---

## 7. Hands-on Practice

### Exercise 1 (Beginner): Per-Request Counter (`"request"` Scope)

- **Objective**: Observe difference between `"singleton"` and `"request"` scopes.
- **Requirements**:
  1. Define a `REQUEST_ID_TOKEN = createToken<string>("RequestId")` using a factory with `scope: "request"` generating a UUID (`randomUUID()`).
  2. Resolve the token twice inside the **same** `RequestScopeContainer` (confirm identical IDs) and once inside a **second** `RequestScopeContainer` (confirm distinct ID).
- **Suggested File**: `src/exercises/ex1-request-scope.ts`

### Exercise 2 (Intermediate): Feature Boundary Protection

- **Objective**: Verify RovixJS blocks unexported provider access between features.
- **Requirements**:
  1. Create `secretFeature` registering `SECRET_TOKEN` **without** adding it to `exports`.
  2. Create `consumerFeature` declaring a provider whose `inject` requires `SECRET_TOKEN`.
  3. Boot Core `createApplication({ configuration: { input: {}, validate: (v) => v }, features: [secretFeature, consumerFeature] })`.
  4. Verify `initialize()` fails with `ApplicationInitializationError` caused by `FeatureVisibilityError` or `ProviderMissingError`, then fix it by adding `exports: [SECRET_TOKEN]` and `dependencies: [secretFeature]`.

<details>
<summary>Solutions for Exercises 1 and 2</summary>

**Solution 1 (`src/exercises/ex1-request-scope.ts`):**

```ts
import { randomUUID } from "node:crypto";

import {
  createApplication,
  createToken,
  defineProvider,
  type ProviderDefinition,
} from "@rovixjs-internal/core";

const REQUEST_ID = createToken<string>("RequestId");

const app = createApplication({
  configuration: { input: {}, validate: (v) => v },
  providers: [
    defineProvider({
      provide: REQUEST_ID,
      scope: "request",
      factory: () => randomUUID(),
    }) as ProviderDefinition,
  ],
});

await app.initialize();
const scopeA = app.container!.createRequestScope();
const scopeB = app.container!.createRequestScope();

console.log("Same scope matches:", scopeA.get(REQUEST_ID) === scopeA.get(REQUEST_ID)); // true
console.log("Different scopes differ:", scopeA.get(REQUEST_ID) !== scopeB.get(REQUEST_ID)); // true

await scopeA.dispose();
await scopeB.dispose();
await app.shutdown();
```

**Solution 2 (`src/exercises/ex2-visibility.ts`):**

```ts
import {
  createApplication,
  createToken,
  defineFeature,
  defineProvider,
  type ProviderDefinition,
} from "@rovixjs-internal/core";

const INTERNAL_KEY = createToken<string>("InternalKey");
const REPORT = createToken<string>("Report");

const billingFeature = defineFeature({
  name: "billing",
  providers: [defineProvider({ provide: INTERNAL_KEY, useValue: "v1" }) as ProviderDefinition],
  exports: [INTERNAL_KEY],
});

const reportingFeature = defineFeature({
  name: "reporting",
  dependencies: [billingFeature],
  providers: [
    defineProvider({
      provide: REPORT,
      inject: [INTERNAL_KEY],
      factory: (key) => `report-${String(key)}`,
    }) as ProviderDefinition,
  ],
});

const app = createApplication({
  configuration: { input: {}, validate: (v) => v },
  features: [billingFeature, reportingFeature],
});

await app.initialize();
console.log("Compiled cleanly; features encapsulated.");
await app.shutdown();
```

</details>

---

## 8. Mini Project Tutorial: Notification and Billing Feature Suite

### 1. Project Objective

Combine an exported `NotifierService` feature with a consuming `BillingFeature` using both class constructor DI (`static readonly inject`) and functional feature route context.

### 2. Directory Structure

```text
di-suite/
└── src/
    ├── notifications.feature.ts
    ├── billing.feature.ts
    └── main.ts
```

### 3. File-by-File Implementation

**File:** `src/notifications.feature.ts`

```ts
import {
  createToken,
  defineFeature,
  defineProvider,
  type ProviderDefinition,
} from "@rovixjs-internal/core";

export interface DeliveryRecord {
  readonly recipient: string;
  readonly message: string;
}

export class NotificationService {
  readonly sent: DeliveryRecord[] = [];

  notify(recipient: string, message: string): DeliveryRecord {
    const entry = { recipient, message };
    this.sent.push(entry);
    return entry;
  }
}

export const NOTIFICATION_TOKEN = createToken<NotificationService>("NotificationService");

export const notificationsFeature = defineFeature({
  name: "notifications",
  providers: [
    defineProvider({
      provide: NOTIFICATION_TOKEN,
      useClass: NotificationService,
    }) as ProviderDefinition,
  ],
  exports: [NOTIFICATION_TOKEN],
});
```

**File:** `src/billing.feature.ts`

```ts
import {
  createToken,
  defineFeature,
  defineProvider,
  type FeatureHandlerContext,
  type ProviderDefinition,
} from "@rovixjs-internal/core";
import { readJsonBody, type NodeHttpRequest, type RouteContext } from "@rovixjs-internal/node";

import {
  NOTIFICATION_TOKEN,
  NotificationService,
  notificationsFeature,
} from "./notifications.feature.js";

export class BillingService {
  static readonly inject = [NOTIFICATION_TOKEN] as const;
  private readonly notifications: NotificationService;

  constructor(notifications: NotificationService) {
    this.notifications = notifications;
  }

  charge(customerEmail: string, amountCents: number) {
    const receipt = this.notifications.notify(
      customerEmail,
      `Charged $${(amountCents / 100).toFixed(2)}`,
    );
    return { paid: true, amountCents, receipt };
  }
}

export const BILLING_SERVICE_TOKEN = createToken<BillingService>("BillingService");

interface BillingContext {
  readonly billing: BillingService;
}

export const billingFeature = defineFeature<BillingContext>({
  name: "billing",
  dependencies: [notificationsFeature],
  providers: [
    defineProvider({
      provide: BILLING_SERVICE_TOKEN,
      useClass: BillingService,
      inject: [NOTIFICATION_TOKEN],
    }) as ProviderDefinition,
  ],
  context: (container) => ({
    billing: container.get(BILLING_SERVICE_TOKEN),
  }),
  routes: {
    prefix: "/billing",
    routes: {
      "POST /charge": async (
        ctx: FeatureHandlerContext<BillingContext, RouteContext<NodeHttpRequest>>,
      ) => {
        const body = await readJsonBody<{ email?: string; amountCents?: number }>(ctx.request);
        const result = ctx.context.billing.charge(
          body?.email ?? "unknown@example.com",
          body?.amountCents ?? 0,
        );
        return ctx.json(result, 201);
      },
    },
  },
});
```

**File:** `src/main.ts`

```ts
import { createApplication } from "@rovixjs-internal/node";

import { billingFeature } from "./billing.feature.js";
import { NOTIFICATION_TOKEN, notificationsFeature } from "./notifications.feature.js";

const app = createApplication({
  bodyParser: true,
  features: [notificationsFeature, billingFeature],
});

const address = await app.listen(0, "127.0.0.1");
const baseUrl = `http://${address.host}:${String(address.port)}`;

const res = await fetch(`${baseUrl}/billing/charge`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ email: "alex@example.com", amountCents: 2500 }),
});

console.log("HTTP response:", res.status, await res.json());
console.log("Stored notifications:", app.container?.get(NOTIFICATION_TOKEN).sent.length);

await app.shutdown();
```

### 4. Common Mistakes

| Symptom                                             | Likely Cause                                                        | Solution                                                      |
| :-------------------------------------------------- | :------------------------------------------------------------------ | :------------------------------------------------------------ |
| `ProviderCycleError` at startup                     | Service A injects Service B which injects Service A                 | Extract shared interface/collaborator into a third provider.  |
| `ProviderScopeError` at startup                     | `singleton` service depends on `"request"`-scoped provider          | Change dependent to `"request"` scope or resolve per request. |
| `ProviderMissingError` on exported feature provider | Forgot either `exports: [TOKEN]` or `dependencies: [sourceFeature]` | Export the token in the owner feature and declare dependency. |

---

## 9. Related Documentation

- **Lifecycle Foundations**: [Application and Lifecycle](./application-and-lifecycle.md)
- **Routing & Controllers**: [Routing and Middleware](./routing-and-middleware.md)
- **Testing Overrides**: [Testing RovixJS Applications](./testing.md)
- **Core Package Reference**: [`@rovixjs-internal/core` README](../../packages/core/README.md)
