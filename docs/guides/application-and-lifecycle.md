# Application and Lifecycle Management

## 1. Introduction

Production services must start deterministically, verify configuration and dependencies before serving traffic, roll back partial initialization when startup fails, and drain active requests safely during shutdown. **RovixJS** solves this through an explicit **six-state lifecycle state machine** and reverse-ordered **disposable resource ownership** (`ADR-023`, `ADR-027`).

Use `@rovixjs-internal/core`'s `createApplication` when building workers, CLI runners, or headless services without HTTP sockets, and `@rovixjs-internal/node`'s `createApplication` (`createNodeHttpApplication`) when building HTTP APIs that pair Core lifecycle ownership with a managed Node.js server.

---

## 2. Core Concepts

### 2.1 The Six Lifecycle States

Every RovixJS application moves through an observable finite state machine (`ApplicationState`):

```text
   created ──► initializing ──► ready ──► shuttingDown ──► stopped
                    │                         ▲   │
                    ▼                         │   ▼
                  failed ─────────────────────┘ failed
```

- `created`: Initial dormant state before `initialize()` or `listen()` executes.
- `initializing`: Validating configuration, building the DI graph, compiling features, initializing providers/resources, and running startup hooks.
- `ready`: Initialization succeeded; the application is active and serving work.
- `shuttingDown`: Disposal has started. Owned resources run `dispose(signal)` in **reverse order** bounded by `shutdownTimeoutMs`.
- `stopped`: Terminal healthy state after clean shutdown completes.
- `failed`: Entered when initialization throws or when resource disposal fails or times out (`application.failure` captures the root diagnostic error). From `failed`, calling `shutdown()` attempts reverse cleanup for any remaining resources.

### 2.2 Transactional Initialization Rollback

If an async provider, feature hook, or `initialize(context)` callback throws during `initializing`, RovixJS immediately rolls back all previously registered resources in reverse order under `rollbackTimeoutMs` before transitioning to `failed` and rejecting `initialize()`.

### 2.3 Core vs. Node Application

- `@rovixjs-internal/core` exports `createApplication(options)`: requires an explicit `configuration` definition and starts zero sockets.
- `@rovixjs-internal/node` exports `createNodeHttpApplication(options)` (aliased as `createApplication`): makes `configuration` optional, compiles the HTTP router, automatically registers `"http:node-server"` as a disposable resource, and manages graceful socket draining.

---

## 3. Quick Start

This standalone worker demonstrates Core lifecycle startup, resource registration, and reverse cleanup without starting an HTTP server.

**File:** `src/lifecycle-quickstart.ts`

```ts
import { createApplication } from "@rovixjs-internal/core";

const events: string[] = [];

const app = createApplication({
  configuration: {
    input: { workerName: "email-dispatcher" },
    validate: (raw) => raw as { readonly workerName: string },
  },
  initialize(context) {
    events.push(`init:${context.configuration.get().workerName}`);
    context.registerResource({
      name: "queue-channel",
      dispose() {
        events.push("dispose:queue-channel");
      },
    });
  },
});

console.log("Initial state:", app.state); // "created"
await app.initialize();
console.log("Running state:", app.state); // "ready"
await app.shutdown();
console.log("Final state:", app.state); // "stopped"
console.log("Events:", events);
```

### Expected Output

```text
Initial state: created
Running state: ready
Final state: stopped
Events: [ 'init:email-dispatcher', 'dispose:queue-channel' ]
```

---

## 4. Function Reference

### `createApplication` (`@rovixjs-internal/core`)

Creates an engine-neutral Core application instance with strict lifecycle, configuration, DI, and resource management.

```ts
export function createApplication<T>(options: ApplicationOptions<T>): CoreApplication<T>;
```

- **Parameters (`ApplicationOptions<T>`)**:
  - `configuration` (`ConfigurationDefinition<T>`, **required**): Schema and input passed to `createConfigurationSnapshot`.
  - `features` (`readonly FeatureDefinition[]`, optional): Feature definitions compiled during startup.
  - `providers` (`readonly (ClassConstructor | ProviderDefinition)[]`, optional): Root DI providers.
  - `overrides` (`readonly ApplicationOverride[]`, optional): Feature/provider overrides applied before compilation.
  - `initialize` (`(context: ApplicationInitializationContext<T>) => Promise<void> | void`, optional): Custom async startup hook receiving frozen configuration, `ApplicationContainer`, `registerResource`, and compiled `routes`.
  - `logger` (`CoreLogger`, optional): Structured Core diagnostic logger.
  - `rollbackTimeoutMs` (`number`, default: `10_000`): Maximum milliseconds for startup failure rollback. Must be finite and non-negative (`RangeError` otherwise).
  - `shutdownTimeoutMs` (`number`, default: `10_000`): Maximum milliseconds for reverse shutdown disposal. Must be finite and non-negative.
- **Returns**: `CoreApplication<T>` (initially in `"created"` state).
- **Throws**: `RangeError` for invalid timeouts; startup errors surface asynchronously from `initialize()` wrapped in `ApplicationInitializationError`.

### `isLifecycleTransitionAllowed` (`@rovixjs-internal/core`)

Checks whether a state transition between two `ApplicationState` values is valid in RovixJS's finite state machine.

```ts
export function isLifecycleTransitionAllowed(from: ApplicationState, to: ApplicationState): boolean;
```

- **Returns**: `boolean` (`true` for allowed transitions such as `"created" -> "initializing"` or `"ready" -> "shuttingDown"`; `false` for invalid jumps like `"stopped" -> "ready"`).

**File:** `src/check-transitions.ts`

```ts
import { isLifecycleTransitionAllowed } from "@rovixjs-internal/core";

console.log(isLifecycleTransitionAllowed("created", "initializing")); // true
console.log(isLifecycleTransitionAllowed("ready", "shuttingDown")); // true
console.log(isLifecycleTransitionAllowed("stopped", "initializing")); // false
```

### `createNodeHttpApplication` / `createApplication` (`@rovixjs-internal/node`)

Creates a full HTTP-capable RovixJS application backed by Node's `node:http` server adapter.

```ts
export function createNodeHttpApplication<T = unknown>(
  options?: NodeHttpApplicationOptions<T>,
): NodeHttpApplication<T>;
```

- **Key Difference from Core**: `configuration` is optional (defaults to an empty object configuration). Calling `listen(port?, host?)` transitions `"created" -> "initializing" -> "ready"` automatically and binds the server socket (defaulting to `host: "127.0.0.1"`, `port: 3000` unless overridden).
- **Important Router Note**: When `options.handler` is omitted, RovixJS compiles `options.observability`, `options.bodyParser`, `app.use(...)`, `app.get(...)`/etc., `options.routes`, and `features[].routes` into one unified router. If you pass a custom `options.handler`, requests dispatch straight to that custom handler instead.

---

## 5. Lifecycle Contracts and Method-by-Method Explanation

The `CoreApplication<T>` interface (and `NodeHttpApplication<T>`) exposes clear getters and control methods:

### Properties on `CoreApplication<T>`

- `state`: Current `ApplicationState` (`"created" | "initializing" | "ready" | "shuttingDown" | "stopped" | "failed"`).
- `configuration`: `ConfigurationSnapshot<T> | undefined` (available once configuration validation succeeds during initialization).
- `container`: `ApplicationContainer | undefined` (available once provider graph compiles).
- `routes`: `readonly CompiledFeatureRoute[]` (empty array before startup; frozen array after feature route compilation).
- `failure`: `ApplicationInitializationError | ApplicationShutdownError | undefined` (populated when `state === "failed"`).

### `initialize()`

```ts
initialize(): Promise<void>
```

- **State Change**: `"created" -> "initializing" -> "ready"` (or `"failed"` on error). Idempotent when called concurrently during `"initializing"`; throws `LifecycleStateError` if called from `"stopped"` or `"failed"`.
- **Internal Note**: Inside `createApplication`, RovixJS uses an internal `ResourceManager` that enforces valid resource names (1–128 chars, no ASCII control characters) and aborts cleanup with `AbortSignal` if `shutdownTimeoutMs` or `rollbackTimeoutMs` expires. `ResourceManager` itself is internal; consumers register resources through `context.registerResource(resource)` (or provider `dispose` / feature `dispose` hooks).

### `shutdown()` (and `close(signal?)` on `NodeHttpApplication`)

```ts
shutdown(): Promise<void>
```

- **State Change**: `"ready"` or `"failed" -> "shuttingDown" -> "stopped"` (or `"failed"` if cleanup throws/times out).
- Disposes all registered resources, features, and singleton providers in **reverse registration order**, passing an `AbortSignal` to each `dispose(signal)` callback.
- Safe to call multiple times: concurrent callers share the active shutdown promise, and calling `shutdown()` when already `"stopped"` resolves cleanly.

---

## 6. Practical Examples

### Example 1: Startup Failure Rollback Proof

**File:** `src/rollback-demo.ts`

```ts
import { ApplicationInitializationError, createApplication } from "@rovixjs-internal/core";

const log: string[] = [];

const app = createApplication({
  configuration: { input: {}, validate: (v) => v },
  initialize(context) {
    context.registerResource({
      name: "primary-cache",
      dispose() {
        log.push("rolled-back:primary-cache");
      },
    });
    log.push("registered:primary-cache");
    throw new Error("Upstream license check failed");
  },
});

try {
  await app.initialize();
} catch (error) {
  console.log("Is init error:", error instanceof ApplicationInitializationError);
  console.log("App state:", app.state); // "failed"
  console.log("Rollback log:", log);
}
```

`primary-cache` is disposed automatically during rollback even though `shutdown()` was never manually called.

### Example 2: OS Signal Graceful Shutdown for HTTP APIs

**File:** `src/signal-shutdown.ts`

```ts
import { createApplication } from "@rovixjs-internal/node";

const app = createApplication({ shutdownTimeoutMs: 5_000 });

app.get("/health", (ctx) => ctx.json({ status: app.state }));

const addr = await app.listen(0, "127.0.0.1");
console.log(`Listening on http://${addr.host}:${String(addr.port)} (${app.state})`);

const handleSignal = (): void => {
  void app.shutdown().then(() => {
    console.log("Shutdown complete:", app.state);
  });
};

process.once("SIGINT", handleSignal);
process.once("SIGTERM", handleSignal);
```

---

## 7. Hands-on Practice

### Exercise 1 (Beginner): Ordered Resource Cleanup

- **Objective**: Verify reverse disposal order for multiple registered resources.
- **Requirements**:
  1. Create a Core application registering two resources in `initialize`: `"first-resource"` and `"second-resource"`.
  2. Push resource names into an array inside each `dispose()`.
  3. Call `await app.initialize()` followed by `await app.shutdown()`.
  4. Verify `"second-resource"` disposes before `"first-resource"`.
- **Suggested File**: `src/exercises/ex1-reverse-cleanup.ts`

### Exercise 2 (Intermediate): Cooperative `AbortSignal` Deadline

- **Objective**: Observe timeout cancellation when a slow resource refuses to close.
- **Requirements**:
  1. Configure `shutdownTimeoutMs: 50`.
  2. Register a resource whose `dispose(signal)` checks `signal.aborted` via a promise listener rather than finishing synchronously, and log when `signal` aborts.
  3. Call `await app.shutdown()` inside `try/catch`, confirming `ApplicationShutdownError` is thrown and `app.state === "failed"`.
- **Suggested File**: `src/exercises/ex2-abort-timeout.ts`

<details>
<summary>Solutions for Exercises 1 and 2</summary>

**Solution 1 (`src/exercises/ex1-reverse-cleanup.ts`):**

```ts
import { createApplication } from "@rovixjs-internal/core";

const disposed: string[] = [];

const app = createApplication({
  configuration: { input: {}, validate: (v) => v },
  initialize(context) {
    context.registerResource({
      name: "first-resource",
      dispose() {
        disposed.push("first-resource");
      },
    });
    context.registerResource({
      name: "second-resource",
      dispose() {
        disposed.push("second-resource");
      },
    });
  },
});

await app.initialize();
await app.shutdown();
console.log("Dispose order:", disposed); // ["second-resource", "first-resource"]
```

**Solution 2 (`src/exercises/ex2-abort-timeout.ts`):**

```ts
import { ApplicationShutdownError, createApplication } from "@rovixjs-internal/core";

const app = createApplication({
  configuration: { input: {}, validate: (v) => v },
  shutdownTimeoutMs: 50,
  initialize(context) {
    context.registerResource({
      name: "hanging-worker",
      dispose(signal) {
        return new Promise<void>((resolve) => {
          signal.addEventListener("abort", () => {
            console.log("AbortSignal received by hanging-worker");
            resolve();
          });
        });
      },
    });
  },
});

await app.initialize();
try {
  await app.shutdown();
} catch (error) {
  console.log("Shutdown error:", error instanceof ApplicationShutdownError);
  console.log("App state:", app.state); // "failed"
}
```

</details>

---

## 8. Mini Project Tutorial: Worker and Graceful HTTP Drain Service

### 1. Project Objective

Build a Node.js HTTP service that manages an in-memory background metrics flush timer registered through Core resource ownership (`context.registerResource`) so that both startup and graceful shutdown leave zero leaked timers or open sockets.

### 2. Directory Structure

```text
graceful-service/
└── src/
    ├── telemetry-worker.ts
    └── server.ts
```

### 3. File-by-File Implementation

**File:** `src/telemetry-worker.ts`

```ts
import type { DisposableResource } from "@rovixjs-internal/core";

export interface TelemetryWorker {
  readonly resource: DisposableResource;
  recordRequest(): void;
  snapshot(): { readonly totalRequests: number; readonly stopped: boolean };
}

export function createTelemetryWorker(): TelemetryWorker {
  let totalRequests = 0;
  let stopped = false;

  const timer = setInterval(() => {
    // Periodic flush simulation
  }, 30_000);
  timer.unref();

  return {
    resource: {
      name: "telemetry-flush-worker",
      dispose() {
        stopped = true;
        clearInterval(timer);
      },
    },
    recordRequest() {
      totalRequests += 1;
    },
    snapshot() {
      return { totalRequests, stopped };
    },
  };
}
```

**File:** `src/server.ts`

```ts
import { createApplication } from "@rovixjs-internal/node";

import { createTelemetryWorker } from "./telemetry-worker.js";

const worker = createTelemetryWorker();

const app = createApplication({
  shutdownTimeoutMs: 2_000,
  initialize(context) {
    context.registerResource(worker.resource);
  },
});

app.get("/work", (ctx) => {
  worker.recordRequest();
  return ctx.json({
    appState: app.state,
    metrics: worker.snapshot(),
  });
});

const address = await app.listen(0, "127.0.0.1");
const baseUrl = `http://${address.host}:${String(address.port)}`;

const res1 = await fetch(`${baseUrl}/work`);
const res2 = await fetch(`${baseUrl}/work`);
console.log("GET #1:", res1.status, await res1.json());
console.log("GET #2:", res2.status, await res2.json());

await app.shutdown();
console.log("After shutdown -> state:", app.state, "worker:", worker.snapshot());
```

### 4. Expected Results

```text
GET #1: 200 { appState: 'ready', metrics: { totalRequests: 1, stopped: false } }
GET #2: 200 { appState: 'ready', metrics: { totalRequests: 2, stopped: false } }
After shutdown -> state: stopped worker: { totalRequests: 2, stopped: true }
```

### 5. Common Mistakes in Lifecycle Code

| Symptom                                              | Likely Cause                                                        | Solution                                                            |
| :--------------------------------------------------- | :------------------------------------------------------------------ | :------------------------------------------------------------------ |
| `ResourceRegistrationError` during shutdown          | Calling `registerResource` inside a `dispose` callback or late task | Register all resources during `initialize` or provider startup.     |
| `LifecycleStateError: Cannot initialize ... stopped` | Calling `app.initialize()` on a stopped application instance        | Instantiate a new `createApplication(...)` when restarting in tests |
| Process hangs after `await app.shutdown()`           | Active `setInterval` not cleared or missing `.unref()`              | Clear intervals inside `resource.dispose()` (and `.unref()` timers) |

---

## 9. Related Documentation

- **Configuration Snapshots**: [Configuration and Secrets](./configuration.md)
- **Dependency Injection**: [Dependency Injection and Features](./dependency-injection-and-features.md)
- **Node Adapter Details**: [Node Adapter README](../../packages/node/README.md)
- **Production Signals**: [Deployment Guide](./deployment.md)
