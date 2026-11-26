# Configuration and Secret Safety

## 1. Introduction

Production applications fail safely only when configuration is validated **before** opening HTTP ports or database pools—and when secrets such as database passwords or signing keys never leak into JSON dumps, crash diagnostics, or structured logs. **RovixJS** (`@rovixjs-internal/core`) handles this with `createConfigurationSnapshot` and `ConfigurationSnapshot<T>` (`ADR-024`).

Configuration snapshots merge defaults and inputs defensively, reject prototype pollution keys (`__proto__`, `constructor`, `prototype`), validate strictly, deeply freeze every nested object/array, and redact configured secret paths automatically on JSON serialization.

---

## 2. Core Concepts

1. **Startup-Time Validation**: Configuration passes through `definition.validate(mergedInput)` at initialization. Validation errors throw `ConfigurationValidationError` before traffic starts.
2. **Prototype & Shape Safety**: Merging rejects dangerous prototype keys, circular structures, getters, or non-plain objects with `ConfigurationValueError`.
3. **Immutable Snapshots**: `snapshot.get()` returns a deep-frozen read-only object tree.
4. **Automatic Redaction on Serialization**: Specifying `secretPaths` guarantees `snapshot.redacted()` and `JSON.stringify(snapshot)` replace sensitive values with `"[REDACTED]"`.

---

## 3. Quick Start

**File:** `src/config-quickstart.ts`

```ts
import { createConfigurationSnapshot } from "@rovixjs-internal/core";

interface AppConfig {
  readonly port: number;
  readonly database: {
    readonly url: string;
  };
}

const snapshot = await createConfigurationSnapshot<AppConfig>({
  defaults: { port: 3000 },
  input: { port: 8080, database: { url: "postgres://admin:supersecret@db:5432/app" } },
  secretPaths: [["database", "url"]],
  validate(raw) {
    const obj = raw as Record<string, unknown>;
    const db = obj["database"] as Record<string, unknown> | undefined;
    if (typeof obj["port"] !== "number" || typeof db?.["url"] !== "string") {
      throw new Error("Invalid configuration shape");
    }
    return { port: obj["port"], database: { url: db["url"] } };
  },
});

console.log("Runtime port:", snapshot.get().port);
console.log("Safe log output:", JSON.stringify(snapshot));
```

### Expected Output

```text
Runtime port: 8080
Safe log output: {"port":8080,"database":{"url":"[REDACTED]"}}
```

---

## 4. Function & Class Reference

### `createConfigurationSnapshot` (`@rovixjs-internal/core`)

Merges optional `defaults` and `input`, executes `validate`, and returns a deeply frozen `ConfigurationSnapshot<T>`.

```ts
export async function createConfigurationSnapshot<T>(
  definition: ConfigurationDefinition<T>,
): Promise<ConfigurationSnapshot<T>>;
```

- **Parameters (`ConfigurationDefinition<T>`)**:
  - `defaults` (`unknown`, optional): Base configuration object merged recursively with `input` (`input` overrides `defaults`).
  - `input` (`unknown`, optional): Explicit environment or file values.
  - `secretPaths` (`readonly ConfigurationPath[]`, optional): Paths of string/number segments (for example `["auth", "jwtSecret"]` or `["tokens", 0]`) redacted during `.redacted()` and `.toJSON()`.
  - `validate` (`(input: unknown) => Promise<T> | T`, **required**): Validation/coercion function turning untrusted merged input into typed `T`.
- **Throws**: `ConfigurationValueError` on unsafe input or cyclic/non-plain objects; `ConfigurationValidationError` when `validate()` throws or rejects.

### `ConfigurationSnapshot<T>` (`@rovixjs-internal/core`)

Immutable container wrapping validated runtime configuration and secret redaction rules.

```ts
export class ConfigurationSnapshot<T> {
  constructor(value: T, secretPaths?: readonly ConfigurationPath[]);
  get(): DeepReadonly<T>;
  redacted(): unknown;
  toJSON(): unknown;
}
```

#### Method-by-Method Explanation

- **`get()`**: Returns `DeepReadonly<T>`. Mutating any property in strict mode throws a `TypeError` because every nested object and array is frozen (`Object.freeze`).
- **`redacted()`**: Clones the validated value and replaces every path listed in `secretPaths` with `"[REDACTED]"`, freezing the returned clone. Does not mutate the live snapshot returned by `get()`.
- **`toJSON()`**: Delegates directly to `this.redacted()`, making `JSON.stringify(snapshot)` safe by default for diagnostics and logs.

---

## 5. Practical Examples

### Example 1: Reading `process.env` into a Node Application Configuration

**File:** `src/config/load-config.ts`

```ts
import { type ConfigurationDefinition } from "@rovixjs-internal/core";

export interface ServiceConfig {
  readonly env: "development" | "production" | "test";
  readonly port: number;
  readonly apiKey: string;
}

export function loadServiceConfig(
  env: Readonly<Record<string, string | undefined>> = process.env,
): ConfigurationDefinition<ServiceConfig> {
  return {
    defaults: {
      env: "development",
      port: 3000,
    },
    input: {
      ...(env["NODE_ENV"] !== undefined ? { env: env["NODE_ENV"] } : {}),
      ...(env["PORT"] !== undefined ? { port: Number(env["PORT"]) } : {}),
      apiKey: env["API_KEY"] ?? "",
    },
    secretPaths: [["apiKey"]],
    validate(raw) {
      const record = raw as Record<string, unknown>;
      const port = record["port"];
      const apiKey = record["apiKey"];
      const nodeEnv = record["env"];

      if (
        (nodeEnv !== "development" && nodeEnv !== "production" && nodeEnv !== "test") ||
        typeof port !== "number" ||
        !Number.isInteger(port) ||
        port < 0 ||
        port > 65_535 ||
        typeof apiKey !== "string" ||
        apiKey.length < 8
      ) {
        throw new Error(
          "Configuration requires valid env, port (0-65535), and apiKey (>= 8 chars).",
        );
      }

      return { apiKey, env: nodeEnv, port };
    },
  };
}
```

---

## 6. Hands-on Practice

### Exercise 1 (Beginner): Redact Nested Array Credentials

- **Objective**: Redact sensitive entries inside nested objects and arrays.
- **Requirements**:
  1. Create a `ConfigurationSnapshot` holding `{ service: "billing", webhooks: [{ secret: "whsec_123" }] }`.
  2. Configure `secretPaths: [["webhooks", 0, "secret"]]`.
  3. Confirm `snapshot.get().webhooks[0]?.secret` equals `"whsec_123"` while `JSON.stringify(snapshot)` replaces it with `"[REDACTED]"`.

### Exercise 2 (Intermediate): Handle `ConfigurationValidationError` at App Startup

- **Objective**: Prove bad environment configuration fails fast before opening HTTP ports.
- **Requirements**:
  1. Pass an invalid empty `apiKey` into `createApplication({ configuration: ... })`.
  2. Catch `ApplicationInitializationError` and confirm `.cause` is an instance of `ConfigurationValidationError`.

<details>
<summary>Solutions for Exercises 1 and 2</summary>

**Solution 1 (`src/exercises/ex1-redact-array.ts`):**

```ts
import { ConfigurationSnapshot } from "@rovixjs-internal/core";

const snapshot = new ConfigurationSnapshot(
  { service: "billing", webhooks: [{ secret: "whsec_123" }] },
  [["webhooks", 0, "secret"]],
);

console.log("Internal read:", snapshot.get().webhooks[0]?.secret);
console.log("Serialized JSON:", JSON.stringify(snapshot));
```

**Solution 2 (`src/exercises/ex2-invalid-config.ts`):**

```ts
import {
  ApplicationInitializationError,
  ConfigurationValidationError,
  createApplication,
} from "@rovixjs-internal/core";

const app = createApplication({
  configuration: {
    input: { port: -5 },
    validate(raw) {
      const obj = raw as { port?: number };
      if (typeof obj.port !== "number" || obj.port < 1) {
        throw new Error("port must be >= 1");
      }
      return { port: obj.port };
    },
  },
});

try {
  await app.initialize();
} catch (error) {
  console.log("Init failed:", error instanceof ApplicationInitializationError);
  console.log(
    "Validation cause:",
    error instanceof ApplicationInitializationError &&
      error.cause instanceof ConfigurationValidationError,
  );
  console.log("State:", app.state); // "failed"
}
```

</details>

---

## 7. Mini Project Tutorial: Secret-Safe Service Configuration Pipeline

### 1. Project Objective

Integrate `ConfigurationSnapshot` into an HTTP application that exposes `GET /debug/config` safely returning redacted configuration without risking credential leakage.

### 2. Directory Structure

```text
config-demo/
└── src/
    └── server.ts
```

### 3. Complete Source Code

**File:** `src/server.ts`

```ts
import {
  createToken,
  defineProvider,
  type ConfigurationDefinition,
  type ProviderDefinition,
} from "@rovixjs-internal/core";
import { createApplication } from "@rovixjs-internal/node";

interface RuntimeConfig {
  readonly serviceName: string;
  readonly signingKey: string;
}

const RUNTIME_CONFIG_TOKEN = createToken<RuntimeConfig>("RuntimeConfig");

const configDefinition: ConfigurationDefinition<RuntimeConfig> = {
  defaults: { serviceName: "orders-api" },
  input: { signingKey: "super-secret-hmac-key" },
  secretPaths: [["signingKey"]],
  validate(raw) {
    const record = raw as Record<string, unknown>;
    if (
      typeof record["serviceName"] !== "string" ||
      typeof record["signingKey"] !== "string" ||
      record["signingKey"].length === 0
    ) {
      throw new Error("serviceName and signingKey must be non-empty strings.");
    }
    return {
      serviceName: record["serviceName"],
      signingKey: record["signingKey"],
    };
  },
};

const app = createApplication<RuntimeConfig>({
  configuration: configDefinition,
  providers: [
    defineProvider({
      provide: RUNTIME_CONFIG_TOKEN,
      factory: () => ({
        serviceName: "orders-api",
        signingKey: "runtime-token-populated-after-init",
      }),
    }) as ProviderDefinition,
  ],
});

app.get("/debug/config", (ctx) => {
  return ctx.json({
    redactedSnapshot: app.configuration?.redacted(),
    liveServiceName: app.configuration?.get().serviceName,
  });
});

const addr = await app.listen(0, "127.0.0.1");
const res = await fetch(`http://${addr.host}:${String(addr.port)}/debug/config`);
console.log(res.status, await res.json());
await app.shutdown();
```

### 4. Expected Results

```json
{
  "redactedSnapshot": {
    "serviceName": "orders-api",
    "signingKey": "[REDACTED]"
  },
  "liveServiceName": "orders-api"
}
```

### 5. Common Mistakes

| Symptom                                               | Likely Cause                                                     | Solution                                                                |
| :---------------------------------------------------- | :--------------------------------------------------------------- | :---------------------------------------------------------------------- |
| `ConfigurationValueError` on `input` object           | Passed class instance or object containing `__proto__`/getters   | Pass plain JSON-like objects constructed with literal `{ ... }`.        |
| Mutating `app.configuration.get()` throws `TypeError` | Config snapshots are intentionally deep-frozen at startup        | Compute derived mutable runtime state inside providers, not config.     |
| Secret field visible in JSON logs                     | Omitted path in `secretPaths` or forgot nested key segment array | Add nested path tuple like `["database", "password"]` to `secretPaths`. |

---

## 8. Related Documentation

- **Lifecycle Validation Timing**: [Application and Lifecycle](./application-and-lifecycle.md)
- **Database Credential Redaction**: [Database Integration](./database.md)
- **Security Hardening**: [Security](./security.md)
- **Core Package Reference**: [`@rovixjs-internal/core` README](../../packages/core/README.md)
