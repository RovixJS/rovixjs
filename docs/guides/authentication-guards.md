# Authentication Guards

## 1. What It Does

Authentication guards (`authenticate`, `optionalAuthenticate`, and DI class `AuthGuard`) run on RovixJS's existing `HttpMiddleware` pipeline, extract credentials safely, execute one or more `AuthStrategy` instances, attach a frozen `AuthPrincipal` via a request-scoped `WeakMap` (plus optional DI `AUTH_CONTEXT_TOKEN`), and return `401 Unauthorized` on missing or invalid credentials.

## 2. When to Use It

Attach `authenticate(...)` or `AuthGuard.handle` to routes, route groups, features, or controllers that require verified caller identity. Use `optionalAuthenticate(...)` on public endpoints that personalize responses when a caller presents valid credentials while still rejecting malformed or expired tokens.

## 3. Complete Functional & Class Examples

**File:** `src/auth-guards-example.ts`

```ts
import {
  AuthGuard,
  authenticate,
  createAuthFeature,
  getAuthPrincipal,
  getOptionalAuthPrincipal,
  optionalAuthenticate,
} from "@rovixjs/auth";
import { createJwtAuth, createJwtStrategy } from "@rovixjs/auth-jwt";
import { createApp, defineFeature } from "@rovixjs/node";
import { withTestServer } from "@rovixjs/testing";

const jwt = createJwtAuth({
  secret: "replace-with-32-byte-minimum-secret-key!",
});

const app = createApp({
  features: [
    createAuthFeature({
      passwordHasher: { algorithm: "scrypt", scrypt: { cost: 16_384, keyLength: 32 } },
      strategy: createJwtStrategy(jwt),
    }),
    defineFeature({
      name: "orders",
      routes(routes, container) {
        const guard = container.get(AuthGuard);
        routes.get("/class-guarded", { middleware: [guard.handle] }, (ctx) => {
          return ctx.json({ subject: getAuthPrincipal(ctx).subject });
        });
      },
    }),
  ],
  observability: false,
  rateLimit: false,
});

app.get("/functional-guarded", { middleware: [authenticate()] }, (ctx) => {
  return ctx.json({ subject: getAuthPrincipal(ctx).subject });
});

app.get("/public-feed", { middleware: [optionalAuthenticate()] }, (ctx) => {
  const principal = getOptionalAuthPrincipal(ctx);
  return ctx.json({ viewer: principal?.subject ?? "guest" });
});

await withTestServer(app, async ({ client }) => {
  const token = await jwt.signAccessToken({ subject: "ada" });
  console.log("Missing token:", (await client.get("/functional-guarded")).statusCode);
  console.log(
    "Valid token:",
    (await client.get("/class-guarded", { headers: { authorization: `Bearer ${token}` } })).json(),
  );
  console.log("Optional guest:", (await client.get("/public-feed")).json());
  console.log(
    "Optional invalid token:",
    (await client.get("/public-feed", { headers: { authorization: "Bearer bad.token" } }))
      .statusCode,
  );
});
```

## 4. Security Notes

- No global mutable user state is ever used; principals are isolated per request via `WeakMap` and `AUTH_CONTEXT_TOKEN` request scope.
- `optionalAuthenticate` rejects malformed or expired credentials with `401` by default (`rejectInvalidCredentials: true`).
