# `@rovixjs-internal/db-drizzle`

Official **Drizzle ORM** adapter for **RovixJS**. Exposes your native Drizzle database instance directly without query wrappers while managing driver pool creation, ping health checks, credential redaction, and automatic pool closing during shutdown (`ADR-017`, `ADR-031`).

> [!NOTE]
> **Optional Peer Prerequisite**: Production usage requires installing `drizzle-orm` and your SQL driver (`pg`, `mysql2`, or `better-sqlite3`).

---

## Quick Start (With `drizzle-orm` + `pg`)

**File:** `src/drizzle-quickstart.example.ts`

```ts
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { createDrizzleFeature, getDrizzleToken } from "@rovixjs-internal/db-drizzle";
import { createApplication } from "@rovixjs-internal/node";

const DB_TOKEN = getDrizzleToken<ReturnType<typeof drizzle>>("default");

const drizzleFeature = createDrizzleFeature({
  name: "default",
  db: (opts) => {
    const pool = new Pool({ connectionString: opts?.datasourceUrl });
    const db = drizzle(pool);
    return {
      db,
      close: () => pool.end(),
    };
  },
  options: { datasourceUrl: process.env["DATABASE_URL"] },
});

const app = createApplication({ bodyParser: true, features: [drizzleFeature] });

app.get("/health/db", async (ctx) => {
  const db = app.container!.get(DB_TOKEN);
  await db.execute("SELECT 1");
  return ctx.json({ ok: true });
});

const addr = await app.listen(0, "127.0.0.1");
console.log(`Listening on http://${addr.host}:${String(addr.port)}`);
await app.shutdown();
```

---

## Runnable Structural Demo (Zero External DB Required)

**File:** `src/drizzle-structural.ts`

```ts
import { defineFeature, type FeatureHandlerContext } from "@rovixjs-internal/core";
import {
  createDrizzleFeature,
  getDrizzleClient,
  isDrizzleClientAvailable,
  type DrizzleDatabaseLike,
} from "@rovixjs-internal/db-drizzle";
import {
  createApplication,
  readJsonBody,
  type NodeHttpRequest,
  type RouteContext,
} from "@rovixjs-internal/node";

interface MemoryDrizzle extends DrizzleDatabaseLike {
  readonly records: Array<{ readonly title: string }>;
}

let poolClosed = false;
const memoryDb: MemoryDrizzle = {
  records: [],
  async execute() {
    return { ok: 1 };
  },
};

const dbFeature = createDrizzleFeature<MemoryDrizzle>({
  name: "default",
  db: () => ({
    db: memoryDb,
    close: () => {
      poolClosed = true;
    },
  }),
});

const notesFeature = defineFeature<{ readonly db: MemoryDrizzle }>({
  name: "notes",
  dependencies: [dbFeature],
  context: (c) => ({ db: getDrizzleClient<MemoryDrizzle>(c, "default") }),
  routes: {
    routes: {
      "POST /notes": async (
        ctx: FeatureHandlerContext<{ readonly db: MemoryDrizzle }, RouteContext<NodeHttpRequest>>,
      ) => {
        const body = await readJsonBody<{ title?: unknown }>(ctx.request);
        const title = typeof body?.title === "string" ? body.title : "Untitled";
        ctx.context.db.records.push({ title });
        return ctx.json({ saved: title, available: isDrizzleClientAvailable(ctx.context.db) }, 201);
      },
    },
  },
});

const app = createApplication({ bodyParser: true, features: [dbFeature, notesFeature] });
const addr = await app.listen(0, "127.0.0.1");
const res = await fetch(`http://${addr.host}:${String(addr.port)}/notes`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ title: "Drizzle lifecycle note" }),
});
console.log(res.status, await res.json());
await app.shutdown();
console.log("Pool closed at shutdown:", poolClosed);
```

---

## Exported API Summary

- `createDrizzleAdapter(options)` — Initializes raw/factory Drizzle client and wraps underlying pool `.end()` / `.close()` cleanup.
- `createDrizzleFeature(options)` _(alias `defineDrizzleFeature`)_ — Registers connection and native Drizzle tokens as a Core feature.
- `getDrizzleToken<TDatabase>(name = "default")` / `getDrizzleConnectionToken<TDatabase>(name = "default")`.
- `getDrizzleClient(container, name?)` / `isDrizzleClientAvailable(db)` / `createUnavailableDrizzleClient(name, cause?)`.

---

## Troubleshooting

| Symptom                                           | Cause                                               | Solution                                                             |
| :------------------------------------------------ | :-------------------------------------------------- | :------------------------------------------------------------------- |
| Pool connections stay open after `app.shutdown()` | Returned bare `drizzle(pool)` without `close` hook  | Return `{ db, close: () => pool.end() }` descriptor from factory.    |
| `readJsonBody()` / `readJson()` rejects payload   | Omitted `bodyParser: true` / missing `Content-Type` | Enable `bodyParser: true` and send `content-type: application/json`. |

---

## Full Guides

- [Database Integration Guide](../../docs/guides/database.md)
- [Core Database Contracts](../database/README.md)
