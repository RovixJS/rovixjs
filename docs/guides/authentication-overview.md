# Authentication Overview

## 1. What It Does

The **RovixJS** authentication and authorization ecosystem provides modular, database-independent security primitives across four focused packages and HTTP cookie utilities:

| Package                 | Responsibility                                                                                                              | Runtime Dependencies                                                                               |
| :---------------------- | :-------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------- |
| `@rovixjs/auth`         | Contracts (`AuthPrincipal`, `AuthStrategy`), password hashing, credential extractors, guards, RBAC, permissions, revocation | `@rovixjs/core`, `@rovixjs/http`                                                                   |
| `@rovixjs/auth-jwt`     | JWT access-token signing/verification (`jose`), key rotation (`kid`), atomic refresh-token rotation                         | `@rovixjs/auth`, `@rovixjs/core`, `@rovixjs/http`, `jose`                                          |
| `@rovixjs/auth-session` | Server-side sessions, hashed session IDs, fixation-safe regeneration, sliding timeouts, logout-all                          | `@rovixjs/auth`, `@rovixjs/core`, `@rovixjs/http`                                                  |
| `@rovixjs/auth-testing` | Fake-clock JWT/session harnesses, test principals, fake strategies, `Set-Cookie` test helpers                               | `@rovixjs/auth`, `@rovixjs/auth-jwt`, `@rovixjs/auth-session`, `@rovixjs/http`, `@rovixjs/testing` |
| `@rovixjs/http`         | RFC 6265 cookie parsing, serialization, injection guards, and production `Secure` defaults                                  | Zero                                                                                               |

## 2. When to Use Which Strategy

- **JWT (`@rovixjs/auth-jwt`)**: Stateless APIs, mobile clients, service-to-service calls, and SPAs pairing short-lived access tokens with rotating refresh tokens.
- **Sessions (`@rovixjs/auth-session`)**: Traditional web apps or BFF APIs using `HttpOnly` cookies with instant server-side invalidation and CSRF protection.
- **Custom Strategies (`@rovixjs/auth`)**: API keys, mTLS, OAuth introspection, or multi-strategy fallbacks (`[jwtStrategy, sessionStrategy]`).

## 3. Installation

```bash
pnpm add @rovixjs/auth @rovixjs/auth-jwt @rovixjs/auth-session
pnpm add -D @rovixjs/auth-testing
```

## 4. Required File Structure

```text
my-api/
└── src/
    ├── auth/
    │   ├── stores.ts
    │   └── auth.feature.ts
    ├── app.ts
    └── server.ts
```

## 5. Configuration & Complete Working Example (Functional + Class Parity)

**File:** `src/auth-overview.ts`

```ts
import {
  AuthGuard,
  AuthService,
  createAuthFeature,
  createPasswordHasher,
  createRbacPolicy,
  getAuthPrincipal,
  authenticate,
  requireRole,
} from "@rovixjs/auth";
import { createJwtAuth, createJwtStrategy } from "@rovixjs/auth-jwt";
import { defineProvider } from "@rovixjs/core";
import { createApp, defineFeature, type NodeHttpRequest, type RouteContext } from "@rovixjs/node";
import { withTestServer } from "@rovixjs/testing";

const jwt = createJwtAuth({
  algorithm: "HS256",
  audience: "rovix-api",
  expiresIn: "15m",
  issuer: "auth.rovixjs.dev",
  secret: "replace-with-32-byte-minimum-secret-key!",
});

const rbac = createRbacPolicy({
  roles: { admin: ["users.manage", "profile.read"], member: ["profile.read"] },
});

class AdminController {
  static readonly inject = [AuthService] as const;
  readonly #auth: AuthService;

  constructor(auth: AuthService) {
    this.#auth = auth;
  }

  summary(ctx: RouteContext<NodeHttpRequest>) {
    const principal = getAuthPrincipal(ctx);
    return ctx.json({ strategies: this.#auth.strategies.length, subject: principal.subject });
  }
}

const app = createApp({
  features: [
    createAuthFeature({
      passwordHasher: createPasswordHasher({
        algorithm: "scrypt",
        scrypt: { cost: 16_384, keyLength: 32 },
      }),
      rbac,
      strategy: createJwtStrategy(jwt),
    }),
    defineFeature({
      name: "admin",
      providers: [
        defineProvider({
          provide: AdminController,
          useClass: AdminController,
          inject: [AuthService],
        }),
      ],
      routes(routes, container) {
        const guard = container.get(AuthGuard);
        const ctrl = container.get(AdminController);
        routes.get("/admin/summary", { middleware: [guard.handle, requireRole("admin")] }, (ctx) =>
          ctrl.summary(ctx),
        );
      },
    }),
  ],
  observability: false,
  rateLimit: false,
});

// Functional route using DI-registered AuthService
app.get("/me", { middleware: [authenticate()] }, (ctx) => {
  return ctx.json({ subject: getAuthPrincipal(ctx).subject });
});

await withTestServer(app, async ({ client }) => {
  const token = await jwt.signAccessToken({ roles: ["admin"], subject: "user-1" });
  const me = await client.get("/me", { headers: { authorization: `Bearer ${token}` } });
  const summary = await client.get("/admin/summary", {
    headers: { authorization: `Bearer ${token}` },
  });
  console.log("Functional /me:", me.statusCode, me.json());
  console.log("Class /admin/summary:", summary.statusCode, summary.json());
});
```

## 6. Error Handling & Security Notes

- Authentication failures return `401 Unauthorized` (`AuthenticationError`) as RFC 7807 `application/problem+json`.
- Authorization failures return `403 Forbidden` (`AuthorizationError`), keeping authentication and authorization strictly separate.
- Raw tokens, cookies, secrets, and PHC password hashes are redacted by `redactSecrets` and excluded from public error responses.
- Never deploy `InMemory*` stores in multi-worker production environments; implement `SessionStore`, `RefreshTokenStore`, and `RevocationStore` on durable storage.

## 7. Related Guides

- [JWT Authentication](./jwt-authentication.md)
- [Refresh-Token Rotation](./refresh-token-rotation.md)
- [Session Authentication](./session-authentication.md)
- [Password Hashing](./password-hashing.md)
- [Production Authentication Checklist](./production-auth-checklist.md)
