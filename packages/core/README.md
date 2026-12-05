# `@rovixjs/core`

Engine-neutral application lifecycle, configuration snapshots, branded dependency injection containers, and feature boundaries for **RovixJS**.

- **Runtime dependencies**: Zero.
- **Architectural boundary**: `core` never imports from `http`, `router`, `node`, `database`, or optional adapters.

---

## Quick Start

**File:** `src/core-quickstart.ts`

```ts
import {
  createApplication,
  createToken,
  defineFeature,
  defineProvider,
  type ProviderDefinition,
} from "@rovixjs/core";

const GREETING_PREFIX = createToken<string>("GreetingPrefix");

const helloFeature = defineFeature({
  name: "hello",
  providers: [
    defineProvider({ provide: GREETING_PREFIX, useValue: "Hello" }) as ProviderDefinition,
  ],
  exports: [GREETING_PREFIX],
  initialize(container) {
    console.log("Feature initialized with prefix:", container.get(GREETING_PREFIX));
  },
});

const app = createApplication({
  configuration: {
    defaults: { environment: "development" },
    input: { apiSecret: "top-secret-value" },
    secretPaths: [["apiSecret"]],
    validate: (raw) => raw as { readonly environment: string; readonly apiSecret: string },
  },
  features: [helloFeature],
  shutdownTimeoutMs: 5_000,
});

await app.initialize();
console.log("State:", app.state); // "ready"
console.log("Redacted config:", JSON.stringify(app.configuration));
await app.shutdown();
console.log("State after shutdown:", app.state); // "stopped"
```

---

## Exported API Summary

- **Application & Lifecycle**: `createApplication`, `isLifecycleTransitionAllowed` (`ApplicationState`: `"created" | "initializing" | "ready" | "shuttingDown" | "stopped" | "failed"`), `CoreApplication<T>`, `ApplicationInitializationContext<T>`, `DisposableResource`.
- **Configuration**: `createConfigurationSnapshot`, `ConfigurationSnapshot` (`.get()`, `.redacted()`, `.toJSON()`).
- **DI Tokens & Providers**: `createToken`, `isToken`, `tokenName`, `defineProvider` (`useValue`, `useExisting`, `factory`, `useClass` with `"singleton" | "transient" | "request"` scopes), `ProviderGraphBuilder`, `CompiledProviderGraph`.
- **Features & Overrides**: `defineFeature`, `compileFeatureRoutes`, `FeatureOverride`, `ProviderOverride`.
- **Explicit Date & Timezone Helpers**: `isIsoDateString`, `isIsoTimestampString`, `parseDateOnly`, `formatDateOnlyInTimeZone`, `todayDateOnlyInTimeZone`, `toUtcTimestamp`, `getTimeZoneDayRange`.
- **Structured Errors**: `RovixError`, `LifecycleStateError`, `ApplicationInitializationError`, `ApplicationShutdownError`, `ConfigurationValidationError`, `ConfigurationValueError`, `ProviderMissingError`, `ProviderCycleError`, `ProviderScopeError`, `FeatureVisibilityError`, and related diagnostic subclasses.

---

## Independent Examples

### Class Service with Constructor Injection

**File:** `src/invoice.service.ts`

```ts
import {
  createApplication,
  createToken,
  defineProvider,
  type ProviderDefinition,
} from "@rovixjs/core";

const TAX_RATE = createToken<number>("TaxRate");

export class InvoiceCalculator {
  static readonly inject = [TAX_RATE] as const;
  private readonly taxRate: number;

  constructor(taxRate: number) {
    this.taxRate = taxRate;
  }

  totalWithTax(subtotal: number): number {
    return Math.round(subtotal * (1 + this.taxRate) * 100) / 100;
  }
}

const app = createApplication({
  configuration: { input: {}, validate: (v) => v },
  providers: [
    defineProvider({ provide: TAX_RATE, useValue: 0.15 }) as ProviderDefinition,
    InvoiceCalculator,
  ],
});

await app.initialize();
console.log("Total:", app.container?.get(InvoiceCalculator).totalWithTax(100)); // 115
await app.shutdown();
```

---

## Hands-on Practice

1. **Beginner**: Create a `ConfigurationSnapshot` with `secretPaths: [["db", "password"]]` and verify `.redacted()` replaces only the password while `.get()` keeps the live string.
2. **Intermediate**: Register a custom `DisposableResource` inside `initialize(ctx)` whose `dispose()` pushes `"closed"` onto an array, throw inside a second initialization step, and verify automatic startup rollback disposes the resource cleanly.

<details>
<summary>Practice Solutions</summary>

```ts
import {
  ApplicationInitializationError,
  ConfigurationSnapshot,
  createApplication,
} from "@rovixjs/core";

const snap = new ConfigurationSnapshot({ db: { host: "localhost", password: "pw" } }, [
  ["db", "password"],
]);
console.log(snap.get().db.password, JSON.stringify(snap));

const log: string[] = [];
const app = createApplication({
  configuration: { input: {}, validate: (v) => v },
  initialize(ctx) {
    ctx.registerResource({
      name: "temp-handle",
      dispose: () => {
        log.push("closed");
      },
    });
    throw new Error("Simulated failure");
  },
});

try {
  await app.initialize();
} catch (err) {
  console.log("Rolled back:", err instanceof ApplicationInitializationError, log);
}
```

</details>

---

## Troubleshooting

| Symptom                                        | Likely Cause                                           | Solution                                                              |
| :--------------------------------------------- | :----------------------------------------------------- | :-------------------------------------------------------------------- |
| `TypeError` mutating `app.configuration.get()` | Snapshots deeply freeze all objects and arrays         | Compute mutable runtime structures in DI services, not config.        |
| `ProviderScopeError` during `app.initialize()` | A `singleton` depends on a `"request"`-scoped provider | Change the consumer to `"request"` scope or use `createRequestScope`. |

---

## Full Guides

- [Application and Lifecycle Guide](../../docs/guides/application-and-lifecycle.md)
- [Configuration and Secret Safety](../../docs/guides/configuration.md)
- [Dependency Injection and Features](../../docs/guides/dependency-injection-and-features.md)
