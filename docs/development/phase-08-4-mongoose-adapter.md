# Phase 08.4 Official Mongoose Adapter (MongoDB)

Status: Implemented and locally validated  
Date: 2026-11-11  
Authority: `ROVIXJS_MASTER_SPEC.md` (`DATA-001`, `DATA-002`, `DATA-005`), `docs/architecture/DECISIONS.md` (`ADR-017`, `ADR-031`), `docs/architecture/adr/adr-031-phase-08-database-integration-architecture.md`, `docs/architecture/phase-08-database-integration-design.md`.

## Scope

Phase 08.4 delivers the official Mongoose adapter package `@rovixjs-internal/db-mongoose` for MongoDB integration. It provides idiomatic, high-performance integration between RovixJS applications and MongoDB via Mongoose, preserving full native Mongoose models, document schemas, validation, aggregation pipelines, multi-document transactions, client sessions, zero decorators, zero runtime reflection, and strict Core isolation.

The adapter adheres strictly to RovixJS ADR-017 and ADR-031: it exposes native Mongoose `Connection`, `Model`, and `ClientSession` instances directly into the DI container and route contexts without inventing universal query facades, synthetic repository layers, or relational/SQL abstractions over MongoDB documents.

## Requirement Checklist

| Area                                          | Implementation                                                                                                                                                                         | Verification                                                                          |
| :-------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------ |
| **Mongoose Adapter**                          | `createMongooseAdapter<TConnection>` implementing `DatabaseAdapter<TConnection, MongooseConnectionOptions>` with automated readiness and lifecycle management.                         | Lifecycle tests in `tests/db-mongoose-core.test.ts`.                                  |
| **Document-Oriented Architecture**            | Preserves MongoDB native document semantics, collections, ObjectId, schemas, aggregation pipelines, and cursor operations without relational impedance mismatch.                       | Validated in unit and integration test suites.                                        |
| **No Universal Query Facade**                 | Reaffirms ADR-017; native Mongoose `Connection`, `Model`, queries, and cursors exposed intact with zero type-stripping or synthetic query wrappers.                                    | Model operations and query tests in integration suite.                                |
| **Connection Sources**                        | Supports connection URI string, pre-instantiated `Connection` instance, descriptor `{ connection, close?, manageConnection? }`, or synchronous/asynchronous factory function.          | Connection source resolution tests in `tests/db-mongoose-core.test.ts`.               |
| **Application Isolation**                     | Uses `mongoose.createConnection()` instead of the default global `mongoose` connection singleton, preventing cross-application and cross-test state leakage.                           | Multi-connection isolation tests across `"primary"` and `"analytics"`.                |
| **Connection Ownership**                      | Respects external connection ownership via `manageConnection: false`; does not close external connections on application shutdown unless explicitly requested.                         | External connection ownership tests in `tests/db-mongoose-core.test.ts`.              |
| **Model Registration & Overwrite Prevention** | `registerMongooseModel` compiles models on specific connections and safely reuses existing models in `connection.models[name]` to prevent `OverwriteModelError`.                       | Model compilation and reuse tests in unit and integration suites.                     |
| **Tokens & Multi-Instance**                   | Deterministic branded tokens via `getMongooseToken(name)`, `getMongooseConnectionToken(name)`, and connection-scoped model tokens `getMongooseModelToken(model, conn)`.                | Multi-instance and model token isolation tests.                                       |
| **Lifecycle Integration**                     | Full integration with RovixJS Core lifecycle and `ResourceManager`. Graceful teardown via `connection.close()` with emergency `destroy()` fallback and `raceWithSignal`.               | Application shutdown and resource disposal tests.                                     |
| **Optional Failure Safety**                   | `optional: true` allows application startup when MongoDB is unreachable. Injected client and models return actionable proxies throwing `DatabaseConnectionError` upon property access. | `tests/db-mongoose-integration.test.ts` optional failure tests.                       |
| **Thenable Proxy Safety**                     | Proxy traps for `then`, `catch`, and `finally` return `undefined`, preventing JavaScript async Promise resolution from triggering premature unhandled rejections.                      | Verified in optional client and model async resolution test suites.                   |
| **Sessions & Transactions**                   | Native support for multi-document ACID transactions via `connection.startSession()` and `session.withTransaction()`, with replica set requirement documentation.                       | Transaction tests in `tests/db-mongoose-integration.test.ts`.                         |
| **Health Checks**                             | Automated health check ping using `connection.db.command({ ping: 1 })` or `admin().ping()` with millisecond latency measurement and signal abort propagation.                          | Health check ping, timeout, and readyState tests in `tests/db-mongoose-core.test.ts`. |
| **Secret Redaction**                          | Connection URIs containing embedded passwords (`mongodb://user:pass@host/db`) and credentials in errors and health check failures are sanitized before surfacing to logs.              | Redaction tests in `tests/db-mongoose-core.test.ts`.                                  |
| **Functional & Class DX**                     | Equal first-class developer experience: functional features resolve client via `getMongooseClient(container)` or `getMongooseModel(container, "User")`; classes inject via tokens.     | Functional route tests and class-based controller tests.                              |
| **Core Isolation**                            | `@rovixjs-internal/core` imports neither `@rovixjs-internal/db-mongoose` nor `mongoose`. Peer dependency `mongoose: ">=7.0.0                                                           |                                                                                       | >=8.0.0"` is optional and decoupled. | Workspace foundation, ESM consumer, and packed package validation. |

## Public API

### 1. Adapter Creation

```ts
import { createMongooseAdapter } from "@rovixjs-internal/db-mongoose";
import mongoose from "mongoose";

// Option A: Connection URI string (managed by RovixJS)
const adapter = createMongooseAdapter({
  uri: process.env.MONGODB_URI ?? "mongodb://localhost:27017/my-db",
});

// Option B: Pre-instantiated Connection instance (external ownership preserved)
const conn = mongoose.createConnection(process.env.MONGODB_URI!);
const externalAdapter = createMongooseAdapter({
  connection: conn,
  manageConnection: false, // Default is false for existing connection instances
});

// Option C: Descriptor with custom close logic
const descriptorAdapter = createMongooseAdapter({
  connection: {
    connection: conn,
    manageConnection: true,
    close: async () => {
      await conn.close();
    },
  },
});

// Option D: Factory function for dynamic or asynchronous initialization
const factoryAdapter = createMongooseAdapter({
  connection: async (options) => {
    return mongoose.createConnection(options.uri!);
  },
});
```

### 2. Feature Registration

```ts
import { createApplication } from "@rovixjs-internal/core";
import { createMongooseFeature } from "@rovixjs-internal/db-mongoose";
import { userModelDefinition } from "./models/user.js";

const mongooseFeature = createMongooseFeature({
  name: "default",
  uri: process.env.MONGODB_URI ?? "mongodb://127.0.0.1:27017/app",
  models: [userModelDefinition],
  options: {
    connectTimeoutMS: 5000,
    serverSelectionTimeoutMS: 5000,
  },
});

const app = createApplication({
  features: [mongooseFeature],
});
```

### 3. Model Definition & Registration

```ts
import type { MongooseModelDefinition } from "@rovixjs-internal/db-mongoose";
import { Schema } from "mongoose";

export interface UserDocument {
  name: string;
  email: string;
  role: string;
  createdAt: Date;
}

export const userSchema = new Schema<UserDocument>({
  name: { type: String, required: true },
  email: { type: String, required: true, unique: true },
  role: { type: String, default: "user" },
  createdAt: { type: Date, default: Date.now },
});

export const userModelDefinition: MongooseModelDefinition = {
  name: "User",
  schema: userSchema,
};
```

### 4. Functional Developer Experience

```ts
import { defineFeature } from "@rovixjs-internal/core";
import { getMongooseClient, getMongooseModel } from "@rovixjs-internal/db-mongoose";
import type { Model } from "mongoose";
import type { UserDocument } from "./models/user.js";

export const userFeature = defineFeature({
  name: "users",
  setup(container) {
    // Resolve full Mongoose connection
    const connection = getMongooseClient(container);

    // Resolve compiled model directly
    const userModel = getMongooseModel<Model<UserDocument>>(container, "User");

    return {
      async createUser(data: Partial<UserDocument>) {
        return userModel.create(data);
      },
      async findUsers() {
        return userModel.find().lean().exec();
      },
    };
  },
});
```

### 5. Class-Based Developer Experience

```ts
import { getMongooseModelToken, getMongooseToken } from "@rovixjs-internal/db-mongoose";
import type { Connection, Model } from "mongoose";
import type { UserDocument } from "./models/user.js";

export class UserService {
  static readonly inject = [getMongooseToken(), getMongooseModelToken("User")] as const;

  constructor(
    private readonly connection: Connection,
    private readonly userModel: Model<UserDocument>,
  ) {}

  async createUser(data: Partial<UserDocument>) {
    return this.userModel.create(data);
  }

  async findByEmail(email: string) {
    return this.userModel.findOne({ email }).lean().exec();
  }
}
```

### 6. Multi-Document Transactions

```ts
import { getMongooseClient } from "@rovixjs-internal/db-mongoose";
import type { Container } from "@rovixjs-internal/core";

export async function transferCredits(
  container: Container,
  fromId: string,
  toId: string,
  amount: number,
): Promise<void> {
  const connection = getMongooseClient(container);

  if (typeof connection.startSession !== "function") {
    throw new Error("MongoDB client does not support client sessions.");
  }

  const session = await connection.startSession();
  try {
    await session.withTransaction(async () => {
      const userModel = connection.models["User"];
      await userModel.updateOne(
        { _id: fromId, credits: { $gte: amount } },
        { $inc: { credits: -amount } },
        { session },
      );
      await userModel.updateOne({ _id: toId }, { $inc: { credits: amount } }, { session });
    });
  } finally {
    await session.endSession();
  }
}
```

> [!NOTE]
> MongoDB multi-document ACID transactions (`session.withTransaction`) require a replica set or sharded cluster configuration. Standalone MongoDB instances do not support multi-document transactions.

## Audit & Verification Findings

1. **Application Isolation vs Global Mongoose Singleton**:
   Calling `mongoose.connect()` mutates the global Mongoose default connection singleton, creating catastrophic state pollution in multi-tenant servers and testing pipelines. RovixJS strictly uses `mongoose.createConnection()` (or accepts user-provided isolated connections), guaranteeing complete isolation across multiple named instances and parallel tests.

2. **Connection Ownership**:
   When developers instantiate their own `Connection` externally and pass it to RovixJS, default behavior must not terminate their connection when a RovixJS application stops. RovixJS respects `manageConnection: false` for externally supplied instances, while cleanly managing connections created from URIs or explicitly configured with `manageConnection: true`.

3. **Model Overwrite Prevention (`OverwriteModelError`)**:
   In Mongoose, invoking `connection.model(name, schema)` multiple times on the same connection raises an `OverwriteModelError`. `registerMongooseModel` inspects `connection.models[name]` first and returns the existing compiled model if already registered, enabling seamless development hot-reloads and repeated fixture instantiation.

4. **Optional Failure Proxying with Thenable Safety**:
   When configured with `optional: true`, database connection errors do not crash application boot. The injected client and model tokens resolve to proxies that throw actionable `DatabaseConnectionError` when methods or properties are accessed. Crucially, traps for `then`, `catch`, and `finally` return `undefined`, preventing Node.js Promise resolution from mistaking proxies for thenables and failing prematurely during DI container resolution.

5. **Driver Decoupling & Core Isolation**:
   `@rovixjs-internal/core` has zero knowledge of Mongoose or MongoDB. Peer dependency `mongoose: ">=7.0.0 || >=8.0.0"` is strictly optional. All exports work cleanly in modern ESM and TypeScript environments.

## Quality Assurance Gate Results

The complete monorepo gate was executed and verified:

```sh
pnpm format:check        # PASSED (all files formatted cleanly)
pnpm lint                # PASSED (0 errors, 0 warnings across all 10 packages)
pnpm typecheck           # PASSED (tsc -b passed across all 10 packages)
pnpm build               # PASSED (clean build of all 10 packages)
pnpm test                # PASSED (311 tests passing across 25 suites with V8 coverage)
pnpm validate:packages   # PASSED (all 10 packed packages verified in isolated ESM consumer)
pnpm validate:workspace  # PASSED (all 10 packages and workspace graph validated)
git diff --check         # PASSED (no whitespace or conflict markers)
```
