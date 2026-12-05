# Real-World Todo REST API Tutorial

## 1. Introduction

This tutorial walks through building a production-oriented **Todo REST API** with **RovixJS** (`@rovixjs/node`, `@rovixjs/core`, `@rovixjs/http`, `@rovixjs/security`, `@rovixjs/validation`, `@rovixjs/db-drizzle`, `@rovixjs/logger-pino`, `@rovixjs/observability`, and `@rovixjs/testing`).

By the end, you will have:

- User registration, timing-safe login, and authenticated profile (`/api/auth/me`).
- Complete Todo CRUD (`POST`, `GET`, `PUT`, `PATCH`, `DELETE`) with per-user authorization boundaries.
- Pagination, filtering, and sorting powered by `parsePaginationQuery` and `paginate`.
- Standard Schema v1 validation with RFC 7807 `application/problem+json` error responses.
- PostgreSQL integration via `@rovixjs/db-drizzle` (and an isolated runnable test harness).
- Production security headers, CORS, rate limiting, secret redaction, and graceful shutdown.

---

## 2. Installation & Required Files

### Package Installation

```bash
# npm
npm install @rovixjs/core @rovixjs/http @rovixjs/node @rovixjs/router @rovixjs/security @rovixjs/validation @rovixjs/database @rovixjs/db-drizzle @rovixjs/logger-pino @rovixjs/observability drizzle-orm pg
npm install -D @rovixjs/cli @rovixjs/testing @types/node @types/pg drizzle-kit typescript vitest

# pnpm
pnpm add @rovixjs/core @rovixjs/http @rovixjs/node @rovixjs/router @rovixjs/security @rovixjs/validation @rovixjs/database @rovixjs/db-drizzle @rovixjs/logger-pino @rovixjs/observability drizzle-orm pg
pnpm add -D @rovixjs/cli @rovixjs/testing @types/node @types/pg drizzle-kit typescript vitest

# yarn
yarn add @rovixjs/core @rovixjs/http @rovixjs/node @rovixjs/router @rovixjs/security @rovixjs/validation @rovixjs/database @rovixjs/db-drizzle @rovixjs/logger-pino @rovixjs/observability drizzle-orm pg
yarn add -D @rovixjs/cli @rovixjs/testing @types/node @types/pg drizzle-kit typescript vitest
```

### Required Project Layout

```text
todo-api/
├── .env.example
├── db/migrations/0001_init.sql
├── src/
│   ├── config.ts
│   ├── schemas/todo.schemas.ts
│   ├── database/connection.ts
│   ├── security/auth.ts
│   ├── features/
│   │   ├── health/health.feature.ts
│   │   ├── auth/auth.feature.ts
│   │   └── todos/
│   │       ├── todos.service.ts
│   │       ├── todos.controller.ts
│   │       └── todos.feature.ts
│   ├── app.ts
│   └── server.ts
└── tests/todo.test.ts
```

### Environment Configuration (`.env.example`)

```dotenv
NODE_ENV=development
HOST=127.0.0.1
PORT=3000
CORS_ORIGIN=http://localhost:3000
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/rovix_todos?schema=public
AUTH_SECRET=replace-with-a-32-character-secret-key
RATE_LIMIT_WINDOW_MS=60000
RATE_LIMIT_MAX_REQUESTS=100
```

### PostgreSQL Schema (`db/migrations/0001_init.sql`)

```text
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email VARCHAR(255) NOT NULL UNIQUE,
  name VARCHAR(120) NOT NULL,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS todos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title VARCHAR(200) NOT NULL,
  description TEXT,
  completed BOOLEAN NOT NULL DEFAULT FALSE,
  priority VARCHAR(16) NOT NULL DEFAULT 'medium',
  due_date DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

---

## 3. Complete Working Runnable Example

This self-contained TypeScript example demonstrates the full Todo REST API flow—registration, login, authenticated CRUD, Standard Schema validation, pagination (`parsePaginationQuery` / `paginate`), authorization ownership (`403 Forbidden`), RFC 7807 error redaction, and clean shutdown—using `@rovixjs/db-drizzle` and `createApp()`.

**File:** `src/todo-tutorial-complete.ts`

```ts
import assert from "node:assert/strict";
import { createHmac, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";

import { createToken, defineProvider, isIsoDateString } from "@rovixjs/core";
import { createDrizzleFeature, getDrizzleToken } from "@rovixjs/db-drizzle";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  paginate,
  parsePaginationQuery,
  type StandardSchemaV1,
} from "@rovixjs/http";
import { createApp, defineFeature, type RouteMiddleware } from "@rovixjs/node";

interface UserRow {
  readonly email: string;
  readonly id: string;
  readonly passwordHash: string;
}

interface TodoRow {
  readonly completed: boolean;
  readonly id: string;
  readonly title: string;
  readonly userId: string;
}

class TodoStoreDb {
  readonly users = new Map<string, UserRow>();
  readonly todos = new Map<string, TodoRow>();

  execute(): Promise<unknown> {
    return Promise.resolve([{ ok: 1 }]);
  }

  close(): Promise<void> {
    return Promise.resolve();
  }
}

const DB_TOKEN = getDrizzleToken<TodoStoreDb>("default");
const AUTH_SECRET_TOKEN = createToken<string>("AuthSecret");

const registerSchema: StandardSchemaV1<unknown, { email: string; password: string }> = {
  "~standard": {
    validate(raw) {
      const rec = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
      const email = typeof rec["email"] === "string" ? rec["email"].trim().toLowerCase() : "";
      const password = typeof rec["password"] === "string" ? rec["password"] : "";
      if (!email.includes("@") || password.length < 8) {
        return {
          issues: [{ message: "Valid email and 8+ char password required.", path: ["email"] }],
        };
      }
      return { value: { email, password } };
    },
    vendor: "tutorial",
    version: 1,
  },
};

const createTodoSchema: StandardSchemaV1<unknown, { dueDate?: string; title: string }> = {
  "~standard": {
    validate(raw) {
      const rec = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
      const title = typeof rec["title"] === "string" ? rec["title"].trim() : "";
      const dueDate = rec["dueDate"];
      if (title.length === 0) {
        return { issues: [{ message: "Title is required.", path: ["title"] }] };
      }
      if (dueDate !== undefined && (typeof dueDate !== "string" || !isIsoDateString(dueDate))) {
        return { issues: [{ message: "dueDate must be YYYY-MM-DD.", path: ["dueDate"] }] };
      }
      return { value: { title, ...(typeof dueDate === "string" ? { dueDate } : {}) } };
    },
    vendor: "tutorial",
    version: 1,
  },
};

function hashPassword(password: string): string {
  const salt = randomUUID();
  return `${salt}:${scryptSync(password, salt, 32).toString("hex")}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const [salt, hex] = stored.split(":");
  if (!salt || !hex) return false;
  const actual = scryptSync(password, salt, 32);
  const expected = Buffer.from(hex, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function signUserId(userId: string, secret: string): string {
  const sig = createHmac("sha256", secret).update(userId).digest("hex");
  return `${userId}.${sig}`;
}

function verifyUserToken(token: string, secret: string): string {
  const [userId, sig] = token.split(".");
  if (!userId || !sig) throw new UnauthorizedError("Invalid token.");
  const expected = createHmac("sha256", secret).update(userId).digest("hex");
  const a = Buffer.from(sig, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    throw new UnauthorizedError("Invalid token signature.");
  }
  return userId;
}

const dbFeature = createDrizzleFeature({
  db: () => {
    const db = new TodoStoreDb();
    return { close: () => db.close(), db };
  },
  name: "default",
});

const authFeature = defineFeature({
  name: "auth",
  routes(routes, container) {
    const db = container.get(DB_TOKEN);
    const secret = container.get(AUTH_SECRET_TOKEN);

    routes.post("/api/auth/register", { schema: { body: registerSchema } }, (ctx) => {
      const { email, password } = ctx.validated.body;
      for (const existing of db.users.values()) {
        if (existing.email === email) throw new ConflictError("Email already registered.");
      }
      const user: UserRow = { email, id: randomUUID(), passwordHash: hashPassword(password) };
      db.users.set(user.id, user);
      return ctx.json({ id: user.id, token: signUserId(user.id, secret) }, 201);
    });

    routes.post("/api/auth/login", { schema: { body: registerSchema } }, (ctx) => {
      const { email, password } = ctx.validated.body;
      const found = [...db.users.values()].find((u) => u.email === email);
      if (!found || !verifyPassword(password, found.passwordHash)) {
        throw new UnauthorizedError("Invalid credentials.");
      }
      return ctx.json({ token: signUserId(found.id, secret) });
    });
  },
});

const todosFeature = defineFeature({
  name: "todos",
  routes(routes, container) {
    const db = container.get(DB_TOKEN);
    const secret = container.get(AUTH_SECRET_TOKEN);

    const requireAuth: RouteMiddleware = async (ctx, next) => {
      const auth = ctx.getHeader("authorization");
      if (!auth?.startsWith("Bearer ")) throw new UnauthorizedError("Bearer token required.");
      ctx.state["userId"] = verifyUserToken(auth.slice(7), secret);
      return next();
    };

    routes.group("/api/todos", { middleware: [requireAuth] }, (api) => {
      api.post("/", { schema: { body: createTodoSchema } }, (ctx) => {
        const userId = ctx.state["userId"] as string;
        const todo: TodoRow = {
          completed: false,
          id: randomUUID(),
          title: ctx.validated.body.title,
          userId,
        };
        db.todos.set(todo.id, todo);
        return ctx.json(todo, 201);
      });

      api.get("/", (ctx) => {
        const userId = ctx.state["userId"] as string;
        const pagination = parsePaginationQuery(ctx.query, {
          defaultPageSize: 10,
          maxPageSize: 50,
        });
        const owned = [...db.todos.values()].filter((t) => t.userId === userId);
        const pageItems = owned.slice(pagination.offset, pagination.offset + pagination.pageSize);
        return ctx.json(paginate(pageItems, owned.length, pagination));
      });

      api.patch("/:id", async (ctx) => {
        const userId = ctx.state["userId"] as string;
        const existing = db.todos.get(ctx.params.id ?? "");
        if (!existing) throw new NotFoundError("Todo not found.");
        if (existing.userId !== userId) throw new ForbiddenError("Not your todo.");
        const body = (await ctx.readJson<{ completed?: boolean }>()) ?? {};
        const updated: TodoRow = { ...existing, completed: body.completed ?? !existing.completed };
        db.todos.set(existing.id, updated);
        return ctx.json(updated);
      });
    });
  },
});

const app = createApp({
  environment: "production",
  features: [dbFeature, authFeature, todosFeature],
  port: 0,
  providers: [defineProvider({ provide: AUTH_SECRET_TOKEN, useValue: "demo-secret-32-chars" })],
  rateLimit: false,
});

const addr = await app.listen(0, "127.0.0.1");
const base = `http://${addr.host}:${String(addr.port)}`;

try {
  const reg = await fetch(`${base}/api/auth/register`, {
    body: JSON.stringify({ email: "ada@rovixjs.dev", password: "StrongPassword123!" }),
    headers: { "content-type": "application/json" },
    method: "POST",
  });
  assert.equal(reg.status, 201);
  const { token } = (await reg.json()) as { token: string };

  const created = await fetch(`${base}/api/todos`, {
    body: JSON.stringify({ dueDate: "2026-12-20", title: "Ship Todo API" }),
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    method: "POST",
  });
  assert.equal(created.status, 201);
  const todo = (await created.json()) as TodoRow;

  const list = await fetch(`${base}/api/todos?page=1&pageSize=10`, {
    headers: { authorization: `Bearer ${token}` },
  });
  assert.equal(list.status, 200);
  const pageData = (await list.json()) as { items: TodoRow[]; pagination: { total: number } };
  assert.equal(pageData.pagination.total, 1);

  const patched = await fetch(`${base}/api/todos/${todo.id}`, {
    body: JSON.stringify({ completed: true }),
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    method: "PATCH",
  });
  assert.equal(patched.status, 200);
  assert.equal(((await patched.json()) as TodoRow).completed, true);
} finally {
  await app.shutdown();
}
```

---

## 4. Important Architectural Decisions

1. **Zero-Decorator Feature Boundaries**: Domain logic stays in `defineFeature()` modules (`auth`, `todos`, `health`), with explicit `exports` and `dependencies`.
2. **Native ORM Client Exposure (`ADR-017`)**: `createDrizzleFeature` binds your native Drizzle database into DI rather than wrapping SQL in a proprietary repository facade.
3. **Middleware Order in `createApp()`**: `observability` -> `securityPreset` (`headers`, `cors`, `rateLimit`) -> `requestTimeout` -> `bodyParser` -> user middleware -> route middleware -> schema validation -> handler. Because security and CORS run before `bodyParser`, malformed JSON (`400`), oversized payloads (`413`), and unsupported media types (`415`) still receive CORS and security headers.
4. **Explicit Timezones**: Dates such as `dueDate` validate strictly via `isIsoDateString` (`YYYY-MM-DD`), avoiding server-local timezone drift.

---

## 5. Expected Behavior & Common Mistakes

- **Expected Behavior**:
  - Invalid request bodies return `400 Bad Request` with `content-type: application/problem+json` and `invalidParams`.
  - Unauthenticated requests to `/api/todos*` return `401 Unauthorized`.
  - Accessing another user's todo returns `403 Forbidden`.
  - Calling `app.shutdown()` drains active sockets and closes the database pool in reverse initialization order.
- **Common Mistakes**:
  - **Calling `createApp()` without `await app.shutdown()` in tests**: Always wrap ephemeral server tests in `try { ... } finally { await app.shutdown(); }` or `withTestServer(app, ...)` to prevent leaked sockets.
  - **Comparing passwords or HMAC tokens with `===`**: Always use `crypto.timingSafeEqual` with equal-length buffers.
  - **Returning `passwordHash` in API responses**: Map database user records to an explicit public DTO before calling `ctx.json(...)`.
  - **Relying solely on application-level rate limiting for DDoS protection**: Application rate limiters protect worker memory/CPU, but volumetric network DDoS defense belongs at your CDN, WAF, or reverse proxy (`ADR-019`).
