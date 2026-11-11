# @rovixjs-internal/db-mongoose

Official Mongoose ODM database adapter for RovixJS applications.

Provides idiomatic, production-ready integration between RovixJS and MongoDB via [Mongoose](https://mongoosejs.com/), preserving full native Mongoose schemas, models, population, aggregation pipelines, sessions, and multi-document transactions without universal query facades or artificial repository abstractions.

---

## Features

- **Reaffirms ADR-017 (No Universal Query Facade)**: Exposes native Mongoose `Connection` and `Model` instances directly to dependency injection and route contexts.
- **Application Isolation (Zero Global Singletons)**: Uses `mongoose.createConnection()` to isolate connection instances per application container instead of mutating global Mongoose singletons.
- **Model Registration & DI**: Automatically compiles schemas into connection-bound models and registers them into the DI container with typed branded tokens.
- **Connection Ownership Safety**: Correctly respects external connection ownership. External connections supplied with `manageConnection: false` will not be terminated during application shutdown.
- **Multi-Instance Support**: Easily configure multiple independent MongoDB connections (e.g., `"primary"` for app data, `"logs"` for analytics) with isolated model namespaces.
- **Transactions & Sessions**: Native support for MongoDB client sessions and multi-document ACID transactions across replica sets and sharded clusters.
- **Health Checks & Diagnostics**: Built-in lightweight MongoDB health checks using `connection.db.command({ ping: 1 })` with millisecond latency measurement and credential sanitization.
- **Resilient Optional Failures**: `optional: true` permits application startup when non-critical MongoDB instances are offline, providing safe, thenable proxies that throw actionable errors only when accessed.
- **Functional & Class DX Parity**: First-class developer experience for both functional feature handlers and class-based controllers/services without mandatory decorators.
- **Strict Core Isolation**: Core contains zero Mongoose dependencies. `mongoose` is strictly an optional peer dependency.

---

## Installation

```sh
pnpm add @rovixjs-internal/db-mongoose
pnpm add mongoose # Peer dependency
```

---

## Quick Start

### 1. Define Native Mongoose Schemas & Types

```ts
import { Schema } from "mongoose";

export interface UserDoc {
  name: string;
  email: string;
  role: "admin" | "user";
  createdAt: Date;
}

export const userSchema = new Schema<UserDoc>({
  name: { type: String, required: true },
  email: { type: String, required: true, unique: true },
  role: { type: String, enum: ["admin", "user"], default: "user" },
  createdAt: { type: Date, default: Date.now },
});
```

### 2. Register Feature with Application

```ts
import { createApplication } from "@rovixjs-internal/core";
import { createMongooseFeature } from "@rovixjs-internal/db-mongoose";
import { userSchema } from "./schemas/user.js";

const mongooseFeature = createMongooseFeature({
  uri: process.env.MONGODB_URI ?? "mongodb://localhost:27017/myapp",
  name: "default",
  options: {
    maxPoolSize: 20,
    minPoolSize: 5,
    serverSelectionTimeoutMS: 5000,
  },
  models: [{ name: "User", schema: userSchema }],
});

const app = createApplication({
  features: [mongooseFeature],
});

await app.initialize();
```

---

## Developer Experience (DX)

### Functional Feature Handlers

```ts
import { defineFeature } from "@rovixjs-internal/core";
import { getMongooseModel } from "@rovixjs-internal/db-mongoose";
import type { Model } from "mongoose";
import type { UserDoc } from "./schemas/user.js";

interface UsersContext {
  readonly userModel: Model<UserDoc>;
}

export const usersFeature = defineFeature<UsersContext>({
  name: "users",
  context: (container) => ({
    userModel: getMongooseModel<Model<UserDoc>>(container, "User"),
  }),
  routes: {
    routes: {
      "GET /users": async (ctx) => {
        const users = await ctx.context.userModel.find({}).lean();
        return { statusCode: 200, body: JSON.stringify(users) };
      },
    },
  },
});
```

### Class-Based Services & Controllers

Inject models or connections directly into class constructors:

```ts
import { getMongooseModelToken, getMongooseToken } from "@rovixjs-internal/db-mongoose";
import type { Connection, Model } from "mongoose";
import type { UserDoc } from "./schemas/user.js";

export class UserService {
  static readonly inject = [
    getMongooseModelToken<Model<UserDoc>>("User"),
    getMongooseToken<Connection>(),
  ] as const;

  constructor(
    private readonly userModel: Model<UserDoc>,
    private readonly connection: Connection,
  ) {}

  async listUsers() {
    return this.userModel.find({}).sort({ createdAt: -1 }).limit(50);
  }

  async createUser(data: Partial<UserDoc>) {
    return this.userModel.create(data);
  }
}
```

---

## Multiple Named Connections

Configure independent connections for separate databases:

```ts
import { createMongooseFeature, getMongooseModelToken } from "@rovixjs-internal/db-mongoose";
import { userSchema } from "./schemas/user.js";
import { logSchema } from "./schemas/log.js";

const primaryDbFeature = createMongooseFeature({
  name: "primary",
  uri: process.env.PRIMARY_MONGODB_URI,
  models: [{ name: "User", schema: userSchema }],
});

const analyticsDbFeature = createMongooseFeature({
  name: "analytics",
  uri: process.env.ANALYTICS_MONGODB_URI,
  optional: true, // Non-blocking if analytics database is offline
  models: [{ name: "Log", schema: logSchema }],
});

export class ActivityService {
  static readonly inject = [
    getMongooseModelToken("User", "primary"),
    getMongooseModelToken("Log", "analytics"),
  ] as const;

  constructor(
    private readonly userModel: any,
    private readonly logModel: any,
  ) {}
}
```

---

## Sessions & Transactions

MongoDB multi-document ACID transactions require a **replica set** or **sharded cluster** deployment (standalone MongoDB instances do not support multi-document transactions).

```ts
import { getMongooseClient } from "@rovixjs-internal/db-mongoose";

const connection = getMongooseClient(container);
const session = await connection.startSession();

try {
  await session.withTransaction(async () => {
    await userModel.create([{ name: "Alice", email: "alice@example.com" }], { session });
    await accountModel.updateOne({ userId: "u-1" }, { $inc: { balance: 100 } }, { session });
  });
} finally {
  await session.endSession();
}
```

---

## Connection Ownership & Lifecycle

When passing an existing external Mongoose connection:

```ts
import mongoose from "mongoose";
import { createMongooseFeature } from "@rovixjs-internal/db-mongoose";

const externalConnection = mongoose.createConnection(process.env.MONGODB_URI!);

const feature = createMongooseFeature({
  connection: externalConnection,
  manageConnection: false, // Prevents RovixJS from closing externalConnection on app.shutdown()
});
```

---

## Security Best Practices

1. **NoSQL Injection Defense**: Always validate input fields using RovixJS Validation (`@rovixjs-internal/validation`) before passing user data to query operators. Avoid directly passing untrusted `req.body` into queries (e.g. `$where`, `$regex`, or raw object selectors).
2. **Credential Redaction**: Connection strings (`mongodb://user:pass@host/db`) and passwords in error messages or health check pings are automatically sanitized by RovixJS.

---

## Verification

Validated with:

- Zero-warning ESLint
- Strict TypeScript (`tsc -b`)
- Complete unit and integration test coverage
- Isolated ESM/TypeScript packaging verification
