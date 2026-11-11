# Prisma Adapter for RovixJS

`@rovixjs-internal/db-prisma` provides official Prisma Client integration for RovixJS applications, featuring native client exposure without universal query facades, automatic lifecycle management, reverse topological resource cleanup, multi-database support, and full functional/class-based developer experience parity.

## Responsibilities

1. **Native Client Exposure**: Exposes the generated `PrismaClient` directly with full TypeScript autocomplete, model delegates (`prisma.user`, `prisma.order`), and native `$transaction()` APIs.
2. **Lifecycle Management**: Connects via `$connect()` during application initialization and disconnects via `$disconnect()` on application shutdown under the configured shutdown deadline.
3. **Multi-Database Support**: Supports independent named connections (e.g. `default`, `analytics`, `reporting`) with distinct branded DI tokens and isolated connection pools.
4. **Health Diagnostics**: Explicit health checking using lightweight queries (`SELECT 1` or MongoDB `{ ping: 1 }`) with latency measurements and credential redaction.
5. **Optional Connection Resilience**: Supports `optional: true` for non-critical secondary databases, preventing startup failure while raising actionable errors upon client access.
6. **Zero Decorators**: Works seamlessly with functional features (`ctx.context.db`) and class constructors (`static readonly inject = [getPrismaToken()]`).

## Quick Start

### 1. Prisma Setup

```sh
pnpm add @prisma/client
pnpm add -D prisma
pnpm prisma init
```

Define your schema in `prisma/schema.prisma`:

```prisma
datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

generator client {
  provider = "prisma-client-js"
}

model User {
  id        String   @id @default(uuid())
  email     String   @unique
  name      String?
  createdAt DateTime @default(now())
}
```

Generate the client:

```sh
pnpm prisma generate
```

### 2. Functional Application Example

```ts
import { PrismaClient } from "@prisma/client";
import { createApplication, defineFeature } from "@rovixjs-internal/core";
import { createPrismaFeature, getPrismaClient } from "@rovixjs-internal/db-prisma";

// Register the Prisma feature
const dbFeature = createPrismaFeature({
  client: PrismaClient,
  options: { datasourceUrl: process.env.DATABASE_URL },
});

interface UsersContext {
  readonly db: PrismaClient;
}

const usersFeature = defineFeature<UsersContext>({
  name: "users",
  context: (container) => ({
    db: getPrismaClient<PrismaClient>(container),
  }),
  routes: {
    routes: {
      "GET /users": async (ctx) => {
        const users = await ctx.context.db.user.findMany();
        return { statusCode: 200, body: JSON.stringify(users) };
      },
    },
  },
});

const app = createApplication({
  configuration: { input: {}, validate: (x) => x },
  features: [dbFeature, usersFeature],
});

await app.initialize();
```

### 3. Class-Based Controller & Service Example

```ts
import { PrismaClient } from "@prisma/client";
import { getPrismaToken } from "@rovixjs-internal/db-prisma";

const DbToken = getPrismaToken<PrismaClient>("default");

export class UsersRepository {
  static readonly inject = [DbToken] as const;
  constructor(private readonly db: PrismaClient) {}

  async findAll() {
    return this.db.user.findMany();
  }
}

export class UsersController {
  static readonly inject = [UsersRepository] as const;
  constructor(private readonly repo: UsersRepository) {}

  async list() {
    const users = await this.repo.findAll();
    return { statusCode: 200, body: JSON.stringify(users) };
  }
}
```

### 4. Native Transactions

Use Prisma's native interactive or sequential transaction APIs directly on the injected client:

```ts
// Interactive ACID transaction
const result = await db.$transaction(
  async (tx) => {
    const user = await tx.user.create({ data: { email: "alice@example.com" } });
    await tx.auditLog.create({ data: { action: "user_created", userId: user.id } });
    return user;
  },
  { maxWait: 5000, timeout: 10000 },
);

// Batch / sequential transaction
const [users, count] = await db.$transaction([db.user.findMany(), db.user.count()]);
```

### 5. Migration Workflow

Run migrations using standard package manager scripts:

```sh
# Development migration
pnpm prisma migrate dev --name init

# Production migration
pnpm prisma migrate deploy

# Push schema directly without migration files (prototyping or MongoDB)
pnpm prisma db push

# Open Prisma Studio GUI
pnpm prisma studio
```
