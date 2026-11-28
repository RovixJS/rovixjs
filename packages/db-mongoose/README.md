# `@rovixjs-internal/db-mongoose`

Official **Mongoose** ODM adapter for **RovixJS**. Creates isolated `mongoose.createConnection()` pools per application instance (avoiding global singleton state), registers typed models cleanly in DI, and closes connections cleanly during graceful shutdown (`ADR-017`, `ADR-031`).

> [!NOTE]
> **Optional Peer Prerequisite**: Using real MongoDB persistence requires installing `mongoose` and running a reachable MongoDB server. Structural connection doubles matching `MongooseConnectionLike` allow testing locally without a running database.

---

## Quick Start (With `mongoose`)

**File:** `src/mongoose-quickstart.example.ts`

```ts
import mongoose, { Schema, type HydratedDocument, type Model } from "mongoose";
import { createMongooseFeature, getMongooseModelToken } from "@rovixjs-internal/db-mongoose";
import { createApplication } from "@rovixjs-internal/node";

interface UserDoc {
  readonly email: string;
}

const UserSchema = new Schema<UserDoc>({
  email: { type: String, required: true, unique: true },
});

const USER_MODEL_TOKEN = getMongooseModelToken<Model<HydratedDocument<UserDoc>>>("User", "default");

const mongoFeature = createMongooseFeature({
  name: "default",
  connection: (opts) =>
    mongoose.createConnection(
      opts?.uri ?? process.env["MONGODB_URI"] ?? "mongodb://127.0.0.1:27017/rovix",
    ),
  models: [{ name: "User", schema: UserSchema }],
});

const app = createApplication({ features: [mongoFeature] });

app.get("/users", async (ctx) => {
  const UserModel = app.container!.get(USER_MODEL_TOKEN);
  const users = await UserModel.find().lean();
  return ctx.json({ users });
});

const addr = await app.listen(0, "127.0.0.1");
console.log(`Listening on http://${addr.host}:${String(addr.port)}`);
await app.shutdown();
```

---

## Runnable Structural Demo (Zero External MongoDB Required)

**File:** `src/mongoose-structural.ts`

```ts
import { defineFeature, type FeatureHandlerContext } from "@rovixjs-internal/core";
import {
  createMongooseFeature,
  getMongooseModel,
  isMongooseClientAvailable,
  isMongooseModelAvailable,
  type MongooseConnectionLike,
  type MongooseModelLike,
} from "@rovixjs-internal/db-mongoose";
import { createApplication, type NodeHttpRequest, type RouteContext } from "@rovixjs-internal/node";

interface ActivityModel extends MongooseModelLike {
  count(): number;
}

const registeredModels: Record<string, MongooseModelLike> = {};
const fakeConnection: MongooseConnectionLike = {
  models: registeredModels,
  readyState: 1,
  async close() {
    // Closed on shutdown
  },
  model(name: string) {
    const model: ActivityModel = {
      modelName: name,
      count: () => 3,
    };
    registeredModels[name] = model;
    return model;
  },
};

const mongoFeature = createMongooseFeature({
  name: "default",
  connection: fakeConnection,
  models: [{ name: "Activity", schema: { event: String } }],
});

const activityFeature = defineFeature<{ readonly Activity: ActivityModel }>({
  name: "activity",
  dependencies: [mongoFeature],
  context: (c) => ({ Activity: getMongooseModel<ActivityModel>(c, "Activity", "default") }),
  routes: {
    routes: {
      "GET /activities/count": (
        ctx: FeatureHandlerContext<
          { readonly Activity: ActivityModel },
          RouteContext<NodeHttpRequest>
        >,
      ) => {
        return ctx.json({
          clientOk: isMongooseClientAvailable(fakeConnection),
          modelOk: isMongooseModelAvailable(ctx.context.Activity),
          count: ctx.context.Activity.count(),
        });
      },
    },
  },
});

const app = createApplication({ features: [mongoFeature, activityFeature] });
const addr = await app.listen(0, "127.0.0.1");
const res = await fetch(`http://${addr.host}:${String(addr.port)}/activities/count`);
console.log(res.status, await res.json());
await app.shutdown();
```

---

## Exported API Summary

- `createMongooseAdapter(options)` — Manages isolated connections, registers `models`, prevents duplicate overwrite crashes, and closes connections safely.
- `createMongooseFeature(options)` _(alias `defineMongooseFeature`)_ — Registers connection, client, and model tokens inside a global Core feature.
- `registerMongooseModel` / `registerMongooseModels` — Safe idempotent model registration helpers.
- `getMongooseToken` / `getMongooseConnectionToken` / `getMongooseModelToken`.
- `getMongooseClient(container, connectionName?)` / `getMongooseModel(container, modelName, connectionName?)` / `isMongooseClientAvailable` / `isMongooseModelAvailable` / `createUnavailableMongooseClient` / `createUnavailableMongooseModel`.

---

## Troubleshooting

| Symptom                                     | Cause                                             | Solution                                                                                                    |
| :------------------------------------------ | :------------------------------------------------ | :---------------------------------------------------------------------------------------------------------- |
| Type error passing bare `createApplication` | Core `createApplication` requires `configuration` | Import `createApplication` from `@rovixjs-internal/node` for HTTP apps, or provide `configuration` to Core. |
| Model queries hang until 10s timeout        | MongoDB unreachable or URI missing                | Start MongoDB, inspect `MONGODB_URI`, or set `optional: true` + check `isMongooseModelAvailable`.           |

---

## Full Guides

- [Database Integration Guide](../../docs/guides/database.md)
- [Core Database Contracts](../database/README.md)
