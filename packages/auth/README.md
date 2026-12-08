# `@rovixjs/auth`

Core authentication contracts, Argon2id/scrypt password hashing, credential extractors, functional & class-based authentication guards, RBAC, permission policies, and revocation abstractions for **RovixJS**.

- **Runtime dependencies**: Zero third-party runtime dependencies (`@rovixjs/core`, `@rovixjs/http`).
- **Optional peers**: `@node-rs/argon2` or `argon2` for Argon2id on Node.js `< 24.7` (Node.js `>= 24.7` uses native `node:crypto.argon2` with zero external packages).

---

## Quick Start

**File:** `src/auth-quickstart.ts`

```ts
import {
  authenticate,
  createPasswordHasher,
  createRbacPolicy,
  getAuthPrincipal,
  requirePermissions,
  requireRole,
  type AuthStrategy,
} from "@rovixjs/auth";
import { createApp } from "@rovixjs/node";
import { withTestServer } from "@rovixjs/testing";

const hasher = createPasswordHasher({
  algorithm: "scrypt",
  scrypt: { cost: 16_384, keyLength: 32 },
});
const hash = await hasher.hash("StrongPassword!2026");
console.log("Verified:", await hasher.verify("StrongPassword!2026", hash));

const rbac = createRbacPolicy({
  roles: { admin: ["reports.read", "reports.export"], member: ["reports.read"] },
});

const tokenStrategy: AuthStrategy = {
  name: "bearer-demo",
  authenticate(target) {
    const req = (target as { request: { headers: Record<string, string | undefined> } }).request;
    if (req.headers["authorization"] === "Bearer demo-admin") {
      return {
        authenticated: true,
        principal: { authMethod: "custom", roles: ["admin"], subject: "user-1" },
      };
    }
    return { authenticated: false, code: "ROVIX_AUTH_UNAUTHENTICATED", reason: "Unauthorized" };
  },
};

const app = createApp({ observability: false, rateLimit: false });
app.get(
  "/reports/export",
  {
    middleware: [
      authenticate(tokenStrategy),
      requireRole("admin", { rbac }),
      requirePermissions(["reports.read", "reports.export"], { mode: "all", rbac }),
    ],
  },
  (ctx) => ctx.json({ subject: getAuthPrincipal(ctx).subject }),
);

await withTestServer(app, async ({ client }) => {
  const res = await client.get("/reports/export", {
    headers: { authorization: "Bearer demo-admin" },
  });
  console.log("Status:", res.statusCode, res.json());
});
```

---

## Exported API Summary

- **Strategies & Context**: `AuthPrincipal`, `AuthStrategy`, `AuthenticationResult`, `setAuthPrincipal`, `getAuthPrincipal`, `getOptionalAuthPrincipal`, `clearAuthPrincipal`, `isAuthenticated`, `AUTH_CONTEXT_TOKEN`, `AUTH_SERVICE_TOKEN`, `AUTH_STRATEGY_TOKEN`.
- **Credential Extractors**: `extractBearerToken`, `extractCookieToken`, `extractHeaderToken`, `composeExtractors`.
- **Password Hashing**: `createPasswordHasher`, `PasswordHasherService`, `hashPassword`, `verifyPassword`, `needsPasswordRehash`, `parsePhcHash`, `isNativeArgon2Supported`, `PASSWORD_HASHER_TOKEN`.
- **Authentication Guards**: `authenticate`, `optionalAuthenticate`, `AuthService`, `AuthGuard`.
- **Authorization (RBAC & Permissions)**: `RbacPolicy`, `createRbacPolicy`, `AuthorizationService`, `createAuthorizationService`, `AuthorizationGuard`, `requireAuth`, `requireRole`, `requireRoles`, `requirePermission`, `requirePermissions`, `requirePolicy`, `authorize`.
- **Revocation & DI Feature**: `RevocationStore`, `InMemoryRevocationStore`, `createAuthFeature`, `AuthConfigurationError`, `AuthenticationError`, `AuthorizationError`.

---

## Full Guides

- [Authentication Overview](../../docs/guides/authentication-overview.md)
- [Password Hashing](../../docs/guides/password-hashing.md)
- [Authentication Guards](../../docs/guides/authentication-guards.md)
- [Role-Based Access Control (RBAC)](../../docs/guides/rbac.md)
- [Permission-Based Authorization](../../docs/guides/permission-authorization.md)
