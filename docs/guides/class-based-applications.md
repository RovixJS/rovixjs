# Class-Based Applications in RovixJS

## 1. Introduction

**RovixJS** provides full parity for class-based services, repositories, and controllers using constructor dependency injection (`static readonly inject = [...] as const`)—with zero experimental decorators (`@Injectable`, `@Controller`) and zero `reflect-metadata` (`ADR-006`, `ADR-029`, `ADR-033`, `ADR-040`).

Class-based features interoperate seamlessly with functional features in the same application.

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

Typical class-based feature structure:

```text
src/
├── app.ts
├── server.ts
└── features/
    └── notes/
        ├── notes.repository.ts
        ├── notes.service.ts
        ├── notes.controller.ts
        └── notes.feature.ts
```

---

## 3. Complete Working Example

**File:** `src/class-based-app-guide.ts`

```ts
import assert from "node:assert/strict";

import { NotFoundError, getValidatedData, type ValidatedRequestData } from "@rovixjs/http";
import {
  createApp,
  defineController,
  defineFeature,
  type NodeHttpRequest,
  type RouteContext,
} from "@rovixjs/node";
import { type StandardSchemaV1 } from "@rovixjs/validation";

interface Note {
  readonly id: string;
  readonly text: string;
}

class NotesRepository {
  readonly #items = new Map<string, Note>();
  #nextId = 0;

  insert(text: string): Note {
    this.#nextId += 1;
    const note: Note = { id: String(this.#nextId), text };
    this.#items.set(note.id, note);
    return note;
  }

  findAll(): readonly Note[] {
    return [...this.#items.values()];
  }

  findById(id: string): Note | undefined {
    return this.#items.get(id);
  }
}

class NotesService {
  static readonly inject = [NotesRepository] as const;
  readonly #repo: NotesRepository;

  constructor(repo: NotesRepository) {
    this.#repo = repo;
  }

  create(text: string): Note {
    return this.#repo.insert(text);
  }

  list(): readonly Note[] {
    return this.#repo.findAll();
  }

  getOrThrow(id: string): Note {
    const found = this.#repo.findById(id);
    if (found === undefined) {
      throw new NotFoundError(`Note "${id}" was not found.`);
    }
    return found;
  }
}

const createNoteSchema: StandardSchemaV1<unknown, { readonly text: string }> = {
  "~standard": {
    validate(raw) {
      if (
        typeof raw === "object" &&
        raw !== null &&
        "text" in raw &&
        typeof raw.text === "string" &&
        raw.text.trim().length > 0
      ) {
        return { value: { text: raw.text.trim() } };
      }
      return { issues: [{ message: "text is required.", path: ["text"] }] };
    },
    vendor: "custom",
    version: 1,
  },
};

class NotesController {
  static readonly inject = [NotesService] as const;
  readonly #service: NotesService;

  constructor(service: NotesService) {
    this.#service = service;
  }

  list(ctx: RouteContext<NodeHttpRequest>) {
    return ctx.json({ items: this.#service.list() });
  }

  getById(ctx: RouteContext<NodeHttpRequest>) {
    return ctx.json(this.#service.getOrThrow(ctx.params["id"] ?? ""));
  }

  create(ctx: RouteContext<NodeHttpRequest>) {
    const { body } = getValidatedData<ValidatedRequestData<{ readonly text: string }>>(ctx);
    return ctx.json(this.#service.create(body.text), 201);
  }
}

const notesFeature = defineFeature({
  name: "notes",
  providers: [NotesRepository, NotesService, NotesController],
  routes(routes, container) {
    const controllerDef = defineController<NodeHttpRequest, NotesController>({
      controller: NotesController,
      prefix: "/api/notes",
      routes: {
        "GET /": "list",
        "GET /:id": "getById",
        "POST /": {
          action: "create",
          schema: { body: createNoteSchema },
        },
      },
    });
    routes.registerController(controllerDef, { container });
  },
});

const app = createApp({
  features: [notesFeature],
  port: 0,
  rateLimit: false,
});

const addr = await app.listen(0, "127.0.0.1");
const base = `http://${addr.host}:${String(addr.port)}`;

try {
  const createRes = await fetch(`${base}/api/notes`, {
    body: JSON.stringify({ text: "Constructor DI works cleanly" }),
    headers: { "content-type": "application/json" },
    method: "POST",
  });
  assert.equal(createRes.status, 201);
  const created = (await createRes.json()) as Note;

  const getRes = await fetch(`${base}/api/notes/${created.id}`);
  assert.equal(getRes.status, 200);
  assert.deepEqual(await getRes.json(), created);
} finally {
  await app.shutdown();
}
```

---

## 4. Important Decisions & Expected Behavior

- **Compile-Time Action Validation**: `defineController<NodeHttpRequest, NotesController>` and `defineFeature({ routes: { controller: NotesController, routes: ... } })` validate `"METHOD /path": "actionName"` against actual methods on `NotesController` at compile time (`ADR-040`).
- **Automatic Method Binding**: RovixJS binds `controllerInstance[action]` to `controllerInstance`, so `this.#service` works reliably even when handlers are dispatched through the radix-trie router.
- **Mixed Functional + Class Architecture**: A class-based feature can depend on tokens exported by a functional feature (for example `AUTH_SERVICE_TOKEN` or `getDrizzleToken()`), and vice versa.

---

## 5. Common Mistakes

1. **Omitting `static readonly inject = [...] as const`**: Any class with constructor parameters must declare `static readonly inject` (or be registered via `defineProvider({ useClass, inject })`), otherwise startup fails fast with `ProviderMetadataError`.
2. **Passing a constructor-injected controller to `routes.registerController(Ctrl)` without registering it in `providers` or `feature.controllers`**: RovixJS rejects missing DI registration with `RouteDefinitionError` instead of silently passing `undefined` to the constructor.
3. **Mixing `request`-scoped dependencies into `singleton` services**: A `singleton` class cannot inject a `request`-scoped provider (`ProviderScopeError` at startup).
