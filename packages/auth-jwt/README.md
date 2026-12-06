# `@rovixjs/auth-jwt`

JWT access-token signing/verification (powered by `jose`), strict algorithm allowlisting, key rotation (`kid`), and atomic refresh-token rotation with reuse detection for **RovixJS**.

---

## Quick Start

**File:** `src/auth-jwt-quickstart.ts`

```ts
import { authenticate, getAuthPrincipal } from "@rovixjs/auth";
import {
  InMemoryRefreshTokenStore,
  createJwtAuth,
  createJwtStrategy,
  createRefreshTokenManager,
} from "@rovixjs/auth-jwt";
import { createApp } from "@rovixjs/node";
import { withTestServer } from "@rovixjs/testing";

const jwt = createJwtAuth({
  algorithm: "HS256",
  audience: "orders-api",
  expiresIn: "15m",
  issuer: "auth.rovixjs.dev",
  secret: "replace-with-32-byte-minimum-secret-key!",
});

const refreshStore = new InMemoryRefreshTokenStore({ cleanupIntervalMs: 0 });
const refresh = createRefreshTokenManager({ store: refreshStore });

const app = createApp({ observability: false, rateLimit: false });
app.get("/me", { middleware: [authenticate(createJwtStrategy(jwt))] }, (ctx) => {
  const principal = getAuthPrincipal(ctx);
  return ctx.json({ subject: principal.subject, roles: principal.roles });
});

await withTestServer(app, async ({ client }) => {
  const accessToken = await jwt.signAccessToken({ roles: ["member"], subject: "u-42" });
  const issuedRefresh = await refresh.issue({ userId: "u-42" });
  const rotated = await refresh.rotate(issuedRefresh.refreshToken);

  const res = await client.get("/me", { headers: { authorization: `Bearer ${accessToken}` } });
  console.log("Me:", res.statusCode, res.json(), "Generation:", rotated.record.generation);
});

refreshStore.dispose();
```

---

## Exported API Summary

- **JWT Signing & Verification**: `JwtAuthService`, `createJwtAuth`, `createJwtStrategy`, `createJwtAuthFeature`, `ALLOWED_JWT_ALGORITHMS`, `JWT_AUTH_TOKEN`.
- **Refresh Token Rotation**: `RefreshTokenService`, `createRefreshTokenManager`, `RefreshTokenStore`, `InMemoryRefreshTokenStore`, `hashRefreshToken`, `REFRESH_TOKEN_SERVICE_TOKEN`, `REFRESH_TOKEN_STORE_TOKEN`.
- **Errors**: `JwtVerificationError`, `RefreshTokenError`, `RefreshTokenReuseError`.

---

## Full Guides

- [JWT Authentication](../../docs/guides/jwt-authentication.md)
- [Refresh-Token Rotation](../../docs/guides/refresh-token-rotation.md)
- [Custom Storage Adapters](../../docs/guides/auth-storage-adapters.md)
