# Functional Applications in RovixJS

## 1. Introduction

**RovixJS** is a function-first hybrid framework (`ADR-001`). For most HTTP endpoints, middleware, factories, and domain modules, functional composition with `createApp()` and `defineFeature()` provides the clearest code, minimal boilerplate, and full end-to-end TypeScript inference without decorators or runtime reflection.

---

## 2. Installation & Required Files

```bash
# npm
npm install @rovixjs/core @rovixjs/http @rovixjs/node @rovixjs/router @rovixjs/security @rovixjs/validation
npm install -D @rovixjs/cli @rovixjs/testing @types/node typescript vitest

# pnpm
pnpm add @rovixjs/core @rovixjs/http @rovixjs/node @rovixjs/router @rovixjs/security @rovixjs/validation
pnpm add -D @rovixjs/cli @rovixjs/testing @types/node typescript vitest

# yarn
yarn add @rovixjs/core @rovixjs/http @rovixjs/node @rovixjs/router @rovixjs/security @rovixjs/validation
yarn add -D @rovixjs/cli @rovixjs/testing @types/node typescript vitest
```

Typical functional structure:

```text
src/
├── app.ts
├── server.ts
└── features/
    └── tasks/
        ├── tasks.service.ts
        └── tasks.feature.ts
```

---

## 3. Complete Working Example

**File:** `src/functional-app-guide.ts`

```ts
import assert from "node:assert/strict";

import { createToken, defineProvider } from "@rovixjs/core";
import { NotFoundError, type StandardSchemaV1 } from "@rovixjs/http";
import { createApp, defineFeature, type RouteMiddleware } from "@rovixjs/node";

interface Task {
  readonly id: string;
  readonly title: string;
}

interface TaskStore {
  create(title: string): Task;
  findById(id: string): Task | undefined;
  list(): readonly Task[];
}

const TASK_STORE_TOKEN = createToken<TaskStore>("TaskStore");

function createInMemoryTaskStore(): TaskStore {
  const tasks = new Map<string, Task>();
  let seq = 0;

  return {
    create(title) {
      seq += 1;
      const task: Task = { id: String(seq), title };
      tasks.set(task.id, task);
      return task;
    },
    findById(id) {
      return tasks.get(id);
    },
    list() {
      return [...tasks.values()];
    },
  };
}

const createTaskSchema: StandardSchemaV1<unknown, { readonly title: string }> = {
  "~standard": {
    validate(value) {
      if (
        typeof value === "object" &&
        value !== null &&
        "title" in value &&
        typeof value.title === "string" &&
        value.title.trim().length >= 2
      ) {
        return { value: { title: value.title.trim() } };
      }
      return { issues: [{ message: "title must be at least 2 characters.", path: ["title"] }] };
    },
    vendor: "custom",
    version: 1,
  },
};

const requestTagMiddleware: RouteMiddleware = async (ctx, next) => {
  ctx.state["tag"] = "v1";
  const res = await next();
  return {
    ...res,
    headers: {
      ...(res.headers ?? {}),
      "x-api-version": String(ctx.state["tag"]),
    },
  };
};

export const tasksFeature = defineFeature({
  exports: [TASK_STORE_TOKEN],
  middleware: [requestTagMiddleware],
  name: "tasks",
  providers: [
    defineProvider({
      factory: () => createInMemoryTaskStore(),
      provide: TASK_STORE_TOKEN,
      scope: "singleton",
    }),
  ],
  routes(routes, container) {
    const store = container.get(TASK_STORE_TOKEN);

    routes.get("/api/tasks", (ctx) => ctx.json({ items: store.list() }));

    routes.post("/api/tasks", { schema: { body: createTaskSchema } }, (ctx) => {
      const created = store.create(ctx.validated.body.title);
      return ctx.json(created, 201);
    });

    routes.get("/api/tasks/:id", (ctx) => {
      const task = store.findById(ctx.params.id);
      if (task === undefined) {
        throw new NotFoundError(`Task "${ctx.params.id}" not found.`);
      }
      return ctx.json(task);
    });
  },
});

const app = createApp({
  features: [tasksFeature],
  port: 0,
  rateLimit: false,
});

const addr = await app.listen(0, "127.0.0.1");
const base = `http://${addr.host}:${String(addr.port)}`;

try {
  const created = await fetch(`${base}/api/tasks`, {
    body: JSON.stringify({ title: "Write functional guide" }),
    headers: { "content-type": "application/json" },
    method: "POST",
  });
  assert.equal(created.status, 201);
  assert.equal(created.headers.get("x-api-version"), "v1");

  const missing = await fetch(`${base}/api/tasks/999`);
  assert.equal(missing.status, 404);
} finally {
  await app.shutdown();
}
```

---

## 4. Important Decisions & Expected Behavior

- **Startup Compilation**: Inside `routes(routes, container)`, `container.get(TOKEN)` resolves singleton providers once at startup, keeping request hot paths free of graph traversals.
- **Typed `ctx.validated` and `ctx.params`**: Passing `{ schema: { body, query, params, headers } }` to `routes.post(...)` automatically infers `ctx.validated.body` and route parameters (`ctx.params.id`) without manual type assertions.
- **Built-in Production Defaults**: `createApp()` enables `bodyParser: true`, security headers, centralized RFC 7807 error handling, and OpenTelemetry observability automatically.

---

## 5. Common Mistakes

1. **Mutating shared module-level variables across requests**: Store per-request values on `ctx.state` or register a `scope: "request"` provider resolved via `ctx.container`.
2. **Resolving `scope: "request"` providers inside `routes(routes, container)`**: The startup `container` is the application container; resolve `request`-scoped tokens inside request handlers or middleware via `ctx.container`.
3. **Forgetting `.js` extensions on relative imports**: NodeNext ESM TypeScript requires explicit `.js` specifiers (for example `import { tasksFeature } from "./tasks.feature.js";`).
