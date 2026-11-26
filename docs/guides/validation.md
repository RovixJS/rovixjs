# Request Validation

## 1. Introduction

**RovixJS** (`@rovixjs-internal/validation`) provides zero-dependency request validation for bodies, query strings, route parameters, and headers. Rather than locking you into one schema library, RovixJS supports **Standard Schema v1** (`~standard`, supported by Zod, Valibot, and ArkType), structured `ValidationSchema` objects, and plain TypeScript validator functions equally.

Validation failures throw `ValidationError` (`400 Bad Request`), which the framework error boundary converts into RFC 7807 `application/problem+json` containing structured `invalidParams`. Validated payloads are stored cleanly in an internal `WeakMap` read via `getValidatedData()` so frozen `RouteContext` objects never break at runtime (`ADR-030`).

---

## 2. Core Concepts

### 2.1 Three Interoperable Validator Forms

`SchemaValidator<TInput, TOutput>` accepts any of:

1. **Standard Schema v1 (`StandardSchemaV1`)**: Objects implementing `~standard: { version: 1, vendor, validate }` (such as modern Zod or Valibot schemas).
2. **`ValidationSchema`**: Objects implementing `validate(value): ValidationResult<T>` (`{ success: true, data } | { success: false, issues }`).
3. **`ValidatorFunction<T>`**: Plain functions `(value: unknown) => Promise<T> | T` that return parsed data or throw an `Error` on failure.

### 2.2 Non-Destructive `WeakMap` Storage

RovixJS freezes `RouteContext` objects across requests. Attempting `ctx.validated = ...` directly on frozen contexts throws in strict mode, so `createValidationMiddleware` stores frozen `ValidatedRequestData` inside a private `WeakMap` keyed by context. Always retrieve parsed input using **`getValidatedData<T>(ctx)`**.

### 2.3 Automatic Body Reading Order

When validating `body`, `createValidationMiddleware` resolves the raw input in priority order:

1. Custom `options.getBody(ctx)` if provided
2. Cached `ctx.body` if already populated by `bodyParser: true`
3. Automatic lazy call to `await ctx.parseBody()` on `RouteContext`

---

## 3. Quick Start

This zero-dependency example validates both route params and JSON body using typed `ValidationSchema` objects and `createValidationMiddleware`.

**File:** `src/validation-quickstart.ts`

```ts
import { createApplication } from "@rovixjs-internal/node";
import {
  createValidationMiddleware,
  getValidatedData,
  type ValidatedRequestData,
  type ValidationSchema,
} from "@rovixjs-internal/validation";

interface CreateNoteBody {
  readonly title: string;
}

const noteBodySchema: ValidationSchema<unknown, CreateNoteBody> = {
  validate(raw) {
    const obj = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
    const title = typeof obj["title"] === "string" ? obj["title"].trim() : "";
    if (title.length < 3) {
      return {
        success: false,
        issues: [{ path: ["title"], message: "Title must contain at least 3 characters." }],
      };
    }
    return { success: true, data: { title } };
  },
};

const app = createApplication({ bodyParser: true });

app.post(
  "/notes",
  { middleware: [createValidationMiddleware({ body: noteBodySchema })] },
  (ctx) => {
    const { body } = getValidatedData<ValidatedRequestData<CreateNoteBody>>(ctx);
    return ctx.json({ created: true, title: body.title }, 201);
  },
);

const addr = await app.listen(0, "127.0.0.1");
const baseUrl = `http://${addr.host}:${String(addr.port)}`;

const bad = await fetch(`${baseUrl}/notes`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ title: "hi" }),
});
const good = await fetch(`${baseUrl}/notes`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ title: "Ship strict validation" }),
});

console.log("Invalid:", bad.status, await bad.json());
console.log("Valid:", good.status, await good.json());
await app.shutdown();
```

---

## 4. Function & Class Reference

### `createValidationMiddleware`

Builds route/group middleware validating `body`, `query`, `params`, and/or `headers`.

```ts
export function createValidationMiddleware<
  TContext extends {
    readonly body?: unknown;
    readonly params?: Readonly<Record<string, unknown>> | undefined;
    readonly queryString?: string | undefined;
    readonly request?: HttpRequest | undefined;
  },
  TBody = unknown,
  TQuery = unknown,
  TParams = unknown,
  THeaders = unknown,
>(options: RequestValidationOptions<TBody, TQuery, TParams, THeaders>): HttpMiddleware<TContext>;
```

- **Parameters (`RequestValidationOptions`)**:
  - `body`: `SchemaValidator<unknown, TBody>`
  - `query`: `SchemaValidator<unknown, TQuery>` (parses `context.queryString` via `parseQueryString`)
  - `params`: `SchemaValidator<unknown, TParams>` (reads `context.params`)
  - `headers`: `SchemaValidator<unknown, THeaders>` (reads `context.request.headers`)
  - `getBody`: Optional extractor `(context) => unknown` overriding default body lookup.
- **Error Behavior**: Collects issues across all four sources (`body`, `query`, `params`, `headers`), prefixes each `issue.path` with the source name (for example `["body", "email"]`), and throws `ValidationError`.

### `getValidatedData`

```ts
export function getValidatedData<T = ValidatedRequestData>(context: object): T;
```

Reads validated `{ body, query, params, headers }` attached to `context`. Throws `Error("No validated data found for this context.")` if called without running validation middleware first.

### `validateRequest`

Standalone async validator useful inside services, CLI scripts, or custom middleware.

```ts
export async function validateRequest<TOutput>(
  value: unknown,
  validator: SchemaValidator<unknown, TOutput>,
): Promise<TOutput>;
```

Throws `ValidationError` on invalid input and returns the typed output `TOutput` on success.

### `compileValidator` & `isStandardSchema`

- `compileValidator<TOutput>(validator)`: Normalizes any `SchemaValidator` once at setup time into `(value: unknown) => Promise<ValidationResult<TOutput>>`.
- `isStandardSchema(value)`: Type guard checking `"~standard"` with callable `validate`.

### `ValidationError` (`@rovixjs-internal/validation`)

Extends `BadRequestError` (`statusCode = 400`, `code = "ROVIX_VALIDATION_ERROR"`, `expose = true`). Exposes `readonly issues: readonly ValidationIssue[]`. When caught by `createHttpErrorHandler`, `issues` automatically renders under `invalidParams` in RFC 7807 responses.

---

## 5. Practical Examples

### Using Standard Schema v1 Libraries (such as Zod — Optional Third-Party Peer)

> [!NOTE]
> **Optional Dependency Prerequisite**: The snippet below demonstrates integration with `zod` (`pnpm add zod` in consumer apps). Install `zod` before compiling this file.

**File:** `src/schemas/register-zod.example.ts`

```ts
import { z } from "zod";
import {
  createValidationMiddleware,
  getValidatedData,
  type ValidatedRequestData,
} from "@rovixjs-internal/validation";

const RegisterBody = z.object({
  email: z.string().email(),
  password: z.string().min(8),
});

type RegisterInput = z.infer<typeof RegisterBody>;

export const validateRegister = createValidationMiddleware({
  body: RegisterBody,
});

export function extractRegisterInput(ctx: object): RegisterInput {
  return getValidatedData<ValidatedRequestData<RegisterInput>>(ctx).body;
}
```

### Independent ValidatorFunction Example (Zero External Deps)

**File:** `src/validators/pagination.ts`

```ts
import { type ValidatorFunction, validateRequest } from "@rovixjs-internal/validation";

export interface Pagination {
  readonly limit: number;
  readonly page: number;
}

export const parsePagination: ValidatorFunction<Pagination> = (raw) => {
  const query = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  const page = Number(query["page"] ?? 1);
  const limit = Number(query["limit"] ?? 20);

  if (!Number.isInteger(page) || page < 1) {
    throw new Error("Query parameter 'page' must be an integer >= 1.");
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new Error("Query parameter 'limit' must be an integer between 1 and 100.");
  }

  return { limit, page };
};

// Standalone verification:
const ok = await validateRequest({ page: "2", limit: "15" }, parsePagination);
console.log(ok); // { limit: 15, page: 2 }
```

---

## 6. Hands-on Practice

### Exercise 1 (Beginner): Query + Params Validation Together

- **Objective**: Validate both `params` (`id`) and `query` (`currency`) in a single `createValidationMiddleware` call.
- **Requirements**:
  1. Require `params.id` to match `/^ord-[0-9]+$/`.
  2. Require `query.currency` to be `"USD"` or `"EUR"` (default `"USD"`).
  3. Confirm failing both rules returns a single `400` response listing issues prefixed with `"params"` and `"query"`.

### Exercise 2 (Intermediate): Standalone Domain Input Validation

- **Objective**: Use `validateRequest` directly inside a service method without HTTP context.
- **Requirements**:
  1. Write a `ValidationSchema<unknown, { email: string }>` trimming whitespace and verifying `@`.
  2. Catch `ValidationError` cleanly and inspect `.issues`.

<details>
<summary>Solutions for Exercises 1 and 2</summary>

**Solution 1 (`src/exercises/ex1-params-query.ts`):**

```ts
import { createHttpErrorHandler, type HttpRequest } from "@rovixjs-internal/http";
import { createRouter } from "@rovixjs-internal/router";
import {
  createValidationMiddleware,
  getValidatedData,
  type ValidatedRequestData,
} from "@rovixjs-internal/validation";

const errorHandler = createHttpErrorHandler({ environment: "development" });

const router = createRouter<HttpRequest>((routes) => {
  routes.get(
    "/orders/:id",
    {
      middleware: [
        createValidationMiddleware({
          params(raw) {
            const p = raw as Record<string, unknown>;
            const id = String(p["id"] ?? "");
            if (!/^ord-[0-9]+$/u.test(id)) {
              throw new Error("Order id must look like ord-123.");
            }
            return { id };
          },
          query(raw) {
            const q = raw as Record<string, unknown>;
            const currency = q["currency"] === undefined ? "USD" : String(q["currency"]);
            if (currency !== "USD" && currency !== "EUR") {
              throw new Error("Currency must be USD or EUR.");
            }
            return { currency };
          },
        }),
      ],
    },
    (ctx) => {
      const { params, query } =
        getValidatedData<ValidatedRequestData<unknown, { currency: string }, { id: string }>>(ctx);
      return ctx.json({ orderId: params.id, currency: query.currency });
    },
  );
});

const badReq: HttpRequest = {
  body: (async function* () {})(),
  headers: {},
  method: "GET",
  signal: new AbortController().signal,
  url: "/orders/bad?currency=JPY",
};

try {
  await router.handle(badReq);
} catch (cause) {
  const errRes = await errorHandler(cause, badReq);
  console.log(errRes.statusCode, errRes.body);
}
```

**Solution 2 (`src/exercises/ex2-standalone.ts`):**

```ts
import {
  ValidationError,
  validateRequest,
  type ValidationSchema,
} from "@rovixjs-internal/validation";

const emailSchema: ValidationSchema<unknown, { readonly email: string }> = {
  validate(raw) {
    const obj = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
    const email = typeof obj["email"] === "string" ? obj["email"].trim().toLowerCase() : "";
    if (!email.includes("@")) {
      return { success: false, issues: [{ path: ["email"], message: "Valid email required." }] };
    }
    return { success: true, data: { email } };
  },
};

console.log(await validateRequest({ email: " Ada@Rovix.dev " }, emailSchema));

try {
  await validateRequest({ email: "not-an-email" }, emailSchema);
} catch (err) {
  if (err instanceof ValidationError) {
    console.log("Caught issues:", err.issues);
  }
}
```

</details>

---

## 7. Mini Project Tutorial: Validated User Registration API

### 1. Project Objective

Build a user registration endpoint (`POST /users/register`) plus lookup (`GET /users/:userId`) enforcing strict payload sanitization, typed `ValidatedRequestData` access, duplicate conflict checks, and structured RFC 7807 validation error responses.

### 2. Directory Structure

```text
validated-users/
└── src/
    ├── user.schemas.ts
    └── server.ts
```

### 3. Complete Source Code

**File:** `src/user.schemas.ts`

```ts
import type { ValidationIssue, ValidationSchema } from "@rovixjs-internal/validation";

export interface RegisterUserBody {
  readonly email: string;
  readonly displayName: string;
  readonly age: number;
}

export interface UserIdParams {
  readonly userId: string;
}

export const registerUserBodySchema: ValidationSchema<unknown, RegisterUserBody> = {
  validate(raw) {
    const issues: ValidationIssue[] = [];
    const obj = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};

    const email = typeof obj["email"] === "string" ? obj["email"].trim().toLowerCase() : "";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email)) {
      issues.push({ path: ["email"], message: "Must be a valid email address." });
    }

    const displayName = typeof obj["displayName"] === "string" ? obj["displayName"].trim() : "";
    if (displayName.length < 2 || displayName.length > 50) {
      issues.push({ path: ["displayName"], message: "Must contain 2-50 characters." });
    }

    const age = obj["age"];
    if (typeof age !== "number" || !Number.isInteger(age) || age < 13) {
      issues.push({ path: ["age"], message: "Age must be an integer of at least 13." });
    }

    if (issues.length > 0) {
      return { success: false, issues };
    }

    return {
      success: true,
      data: {
        age: age as number,
        displayName,
        email,
      },
    };
  },
};

export const userIdParamsSchema: ValidationSchema<unknown, UserIdParams> = {
  validate(raw) {
    const obj = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
    const userId = typeof obj["userId"] === "string" ? obj["userId"] : "";
    if (!/^usr-[0-9]+$/u.test(userId)) {
      return {
        success: false,
        issues: [
          { path: ["userId"], message: "userId must start with 'usr-' followed by digits." },
        ],
      };
    }
    return { success: true, data: { userId } };
  },
};
```

**File:** `src/server.ts`

```ts
import { ConflictError, NotFoundError, createApplication } from "@rovixjs-internal/node";
import {
  createValidationMiddleware,
  getValidatedData,
  type ValidatedRequestData,
} from "@rovixjs-internal/validation";

import {
  registerUserBodySchema,
  userIdParamsSchema,
  type RegisterUserBody,
  type UserIdParams,
} from "./user.schemas.js";

interface StoredUser extends RegisterUserBody {
  readonly userId: string;
}

const usersById = new Map<string, StoredUser>();
const emails = new Set<string>();

const app = createApplication({ bodyParser: true });

app.post(
  "/users/register",
  { middleware: [createValidationMiddleware({ body: registerUserBodySchema })] },
  (ctx) => {
    const { body } = getValidatedData<ValidatedRequestData<RegisterUserBody>>(ctx);
    if (emails.has(body.email)) {
      throw new ConflictError(`Email "${body.email}" is already registered.`);
    }

    const userId = `usr-${String(usersById.size + 1)}`;
    const record: StoredUser = { ...body, userId };
    usersById.set(userId, record);
    emails.add(body.email);
    return ctx.json(record, 201);
  },
);

app.get(
  "/users/:userId",
  { middleware: [createValidationMiddleware({ params: userIdParamsSchema })] },
  (ctx) => {
    const { params } = getValidatedData<ValidatedRequestData<unknown, unknown, UserIdParams>>(ctx);
    const user = usersById.get(params.userId);
    if (user === undefined) {
      throw new NotFoundError(`User "${params.userId}" was not found.`);
    }
    return ctx.json(user);
  },
);

const addr = await app.listen(0, "127.0.0.1");
const baseUrl = `http://${addr.host}:${String(addr.port)}`;

try {
  const invalidRes = await fetch(`${baseUrl}/users/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "bad", displayName: "A", age: 10 }),
  });
  const okRes = await fetch(`${baseUrl}/users/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "ada@rovixjs.dev", displayName: "Ada", age: 29 }),
  });
  const badParamRes = await fetch(`${baseUrl}/users/invalid-id`);

  console.log("Invalid body (400):", invalidRes.status, await invalidRes.json());
  console.log("Created user (201):", okRes.status, await okRes.json());
  console.log("Bad param (400):", badParamRes.status, await badParamRes.json());
} finally {
  await app.shutdown();
}
```

### 4. Common Mistakes

| Symptom                                            | Likely Cause                                                      | Solution                                                                            |
| :------------------------------------------------- | :---------------------------------------------------------------- | :---------------------------------------------------------------------------------- |
| `Error: No validated data found for this context.` | Forgot to mount `createValidationMiddleware` on the route/group   | Add `createValidationMiddleware(...)` to route `middleware` array.                  |
| Writing `ctx.validated` crashes on frozen context  | Tried mutating frozen `RouteContext` directly                     | Always read validated payloads with `getValidatedData(ctx)`.                        |
| Custom Zod/Valibot object fails silently           | Schema version lacks Standard Schema v1 (`~standard` version `1`) | Upgrade schema library to Standard Schema v1 version or wrap in `ValidationSchema`. |

---

## 8. Related Documentation

- **HTTP Body Parsing**: [Request Body Parsing](../architecture/body-parsing.md)
- **RFC 7807 Errors**: [HTTP and Error Handling](./http-and-error-handling.md)
- **Validation Package Reference**: [`@rovixjs-internal/validation` README](../../packages/validation/README.md)
