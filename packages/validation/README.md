# `@rovixjs-internal/validation`

Zero-dependency request validation engine supporting Standard Schema v1 (`~standard`), `ValidationSchema`, and `ValidatorFunction`, with `WeakMap` validated storage and RFC 7807 `ValidationError` (`ADR-030`).

- **Runtime dependencies**: Zero.

---

## Quick Start

**File:** `src/validation-quickstart.ts`

```ts
import { createApplication } from "@rovixjs-internal/node";
import {
  createValidationMiddleware,
  getValidatedData,
  type ValidatedRequestData,
  type ValidationSchema,
} from "@rovixjs-internal/validation";

interface ItemBody {
  readonly name: string;
}

const bodySchema: ValidationSchema<unknown, ItemBody> = {
  validate(raw) {
    const name =
      typeof raw === "object" &&
      raw !== null &&
      typeof (raw as Record<string, unknown>)["name"] === "string"
        ? ((raw as Record<string, unknown>)["name"] as string).trim()
        : "";
    if (name.length < 2) {
      return { success: false, issues: [{ path: ["name"], message: "Minimum 2 characters." }] };
    }
    return { success: true, data: { name } };
  },
};

const app = createApplication({ bodyParser: true });

app.post("/items", { middleware: [createValidationMiddleware({ body: bodySchema })] }, (ctx) => {
  const { body } = getValidatedData<ValidatedRequestData<ItemBody>>(ctx);
  return ctx.json({ created: body.name }, 201);
});

const addr = await app.listen(0, "127.0.0.1");
const bad = await fetch(`http://${addr.host}:${String(addr.port)}/items`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ name: "a" }),
});
console.log(bad.status, await bad.json());
await app.shutdown();
```

---

## Exported API Summary

- `createValidationMiddleware(options)`: Validates `{ body?, query?, params?, headers?, getBody? }`, auto-parses `ctx.parseBody()` when `body` is unparsed, prefixes issue paths, and throws `ValidationError`.
- `getValidatedData<T>(context)`: Reads frozen `{ body, query, params, headers }` from `WeakMap` safely on frozen contexts.
- `validateRequest(value, validator)`: Standalone async validator throwing `ValidationError` on failure.
- `compileValidator(validator)` & `isStandardSchema(value)`.
- `ValidationError`: Extends `BadRequestError` (`statusCode: 400`, `code: "ROVIX_VALIDATION_ERROR"`, `issues`).

---

## Hands-on Practice & Mini Workflow

1. **Beginner**: Call `validateRequest({ count: 5 }, fn)` where `fn` asserts positive integers, catching `ValidationError`.
2. **Intermediate**: Validate `query` + `body` together inside `createValidationMiddleware` on a `POST /search` route and inspect `invalidParams` paths (`["query", ...]` vs `["body", ...]`).

<details>
<summary>Practice Solution</summary>

```ts
import { ValidationError, validateRequest } from "@rovixjs-internal/validation";

const positiveInt = (v: unknown): number => {
  if (typeof v !== "number" || !Number.isInteger(v) || v <= 0) {
    throw new Error("Must be a positive integer.");
  }
  return v;
};

console.log(await validateRequest(5, positiveInt));
try {
  await validateRequest(-1, positiveInt);
} catch (err) {
  if (err instanceof ValidationError) {
    console.log(err.statusCode, err.code, err.issues);
  }
}
```

</details>

---

## Troubleshooting

| Symptom                                            | Cause                                                 | Solution                                                               |
| :------------------------------------------------- | :---------------------------------------------------- | :--------------------------------------------------------------------- |
| `Error: No validated data found for this context.` | Handler called `getValidatedData` without middleware  | Attach `createValidationMiddleware(...)` to route or group.            |
| Zod schema not recognized                          | Older Zod release without Standard Schema `~standard` | Use Zod with Standard Schema v1 support or wrap in `ValidationSchema`. |

---

## Full Guides

- [Validation Guide](../../docs/guides/validation.md)
- [Request Body Parsing](../../docs/architecture/body-parsing.md)
