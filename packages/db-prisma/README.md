# `@rovixjs-internal/db-prisma`

Official **Prisma** adapter for **RovixJS**. Exposes the native `PrismaClient` directly in DI while managing startup `$connect()`, health checks, credential redaction, optional degraded startup, and shutdown `$disconnect()` (`ADR-017`, `ADR-031`).

> [!NOTE]
> **Optional Peer Prerequisite**: Installing and using Prisma in consumer apps requires `@prisma/client` (and generated Prisma Client artifacts). Structural compatible clients (`{ $connect, $disconnect }`) work cleanly with the adapter contracts below.

---

## Quick Start (With `@prisma/client`)

**File:** `src/prisma-quickstart.example.ts`

```ts
import { PrismaClient } from "@prisma/client";
import { createPrismaFeature, getPrismaToken } from "@rovixjs-internal/db-prisma";
import { createApplication } from "@rovixjs-internal/node";

const PRISMA_TOKEN = getPrismaToken<PrismaClient>("default");

const prismaFeature = createPrismaFeature({
  client: () => new PrismaClient(),
  name: "default",
});

const app = createApplication({ features: [prismaFeature] });

app.get("/health/db", async (ctx) => {
  const prisma = app.container!.get(PRISMA_TOKEN);
  await prisma.$queryRawUnsafe("SELECT 1");
  return ctx.json({ status: "ok" });
});

const addr = await app.listen(0, "127.0.0.1");
console.log(`Listening on http://${addr.host}:${String(addr.port)}`);
await app.shutdown();
```

---

## Runnable Structural Demo (Zero External DB Required)

**File:** `src/prisma-structural.ts`

```ts
import { defineFeature, type FeatureHandlerContext } from "@rovixjs-internal/core";
import {
  createPrismaFeature,
  getPrismaClient,
  isPrismaClientAvailable,
  type PrismaClientLike,
} from "@rovixjs-internal/db-prisma";
import { createApplication, type NodeHttpRequest, type RouteContext } from "@rovixjs-internal/node";

class InMemoryPrisma implements PrismaClientLike {
  connected = false;
  async $connect() {
    this.connected = true;
  }
  async $disconnect() {
    this.connected = false;
  }
  async $queryRawUnsafe() {
    return [{ ok: 1 }];
  }
}

const dbFeature = createPrismaFeature({ client: InMemoryPrisma, name: "default" });

const statusFeature = defineFeature<{ readonly prisma: InMemoryPrisma }>({
  name: "status",
  dependencies: [dbFeature],
  context: (c) => ({ prisma: getPrismaClient<InMemoryPrisma>(c, "default") }),
  routes: {
    routes: {
      "GET /prisma-check": (
        ctx: FeatureHandlerContext<
          { readonly prisma: InMemoryPrisma },
          RouteContext<NodeHttpRequest>
        >,
      ) => {
        return ctx.json({
          available: isPrismaClientAvailable(ctx.context.prisma),
          connected: ctx.context.prisma.connected,
        });
      },
    },
  },
});

const app = createApplication({ features: [dbFeature, statusFeature] });
const addr = await app.listen(0, "127.0.0.1");
const res = await fetch(`http://${addr.host}:${String(addr.port)}/prisma-check`);
console.log(res.status, await res.json());
await app.shutdown();
```

---

## Exported API Summary

- `createPrismaAdapter(options)` — Connects `$connect()`, executes ping (`$queryRawUnsafe("SELECT 1")` or `$runCommandRaw({ ping: 1 })` or custom `ping`), and disconnects cleanly on `close()`.
- `createPrismaFeature(options)` _(alias `definePrismaFeature`)_ — Registers Prisma connection and client tokens with Core lifecycle.
- `getPrismaToken<TClient>(name = "default")` / `getPrismaConnectionToken<TClient>(name = "default")`.
- `getPrismaClient(container, tokenOrName?)` / `isPrismaClientAvailable(client)` / `createUnavailablePrismaClient(name, cause?)`.

---

## Hands-on Practice & Troubleshooting

- **Practice**: Pass `optional: true` and a failing `$connect()` factory into `createPrismaFeature`, boot the app, and confirm `isPrismaClientAvailable(client)` evaluates to `false` rather than crashing startup.
- **Common Mistake**: Importing `createApplication` from `@rovixjs-internal/core` without `configuration` when expecting an HTTP server. Use `@rovixjs-internal/node` for HTTP apps.

---

## Full Guides

- [Database Integration Guide](../../docs/guides/database.md)
- [Core Database Contracts](../database/README.md)
