# Functional Authentication

## 1. What It Does

RovixJS treats functional composition as a first-class authoring style across authentication, authorization, and HTTP routing (`createJwtAuth`, `createSessionManager`, `createPasswordHasher`, `createRbacPolicy`, `authenticate`, `requireRole`, `requirePermissions`, `defineFeature`).

## 2. Complete Functional Application Example

**File:** `src/functional-auth-app.ts`

```ts
import {
  InMemoryRevocationStore,
  authenticate,
  createPasswordHasher,
  createRbacPolicy,
  getAuthPrincipal,
  requirePermissions,
  requireRole,
} from "@rovixjs/auth";
import {
  InMemoryRefreshTokenStore,
  createJwtAuth,
  createJwtStrategy,
  createRefreshTokenManager,
} from "@rovixjs/auth-jwt";
import { createApp, defineFeature } from "@rovixjs/node";
import { withTestServer } from "@rovixjs/testing";

const revocationStore = new InMemoryRevocationStore({ cleanupIntervalMs: 0 });
const refreshStore = new InMemoryRefreshTokenStore({ cleanupIntervalMs: 0 });

const jwt = createJwtAuth({
  algorithm: "HS256",
  audience: "functional-api",
  expiresIn: "15m",
  issuer: "rovix-auth",
  revocationStore,
  secret: "functional-demo-jwt-secret-32-bytes!",
});

const refresh = createRefreshTokenManager({ store: refreshStore });
const hasher = createPasswordHasher({
  algorithm: "scrypt",
  scrypt: { cost: 16_384, keyLength: 32 },
});
const rbac = createRbacPolicy({
  roles: { admin: ["reports.read", "reports.export"], member: ["reports.read"] },
});

const authGuard = authenticate(createJwtStrategy(jwt));

const accountFeature = defineFeature({
  name: "account",
  routes(routes) {
    routes.post("/auth/login", async (ctx) => {
      const body = await ctx.readJson<{ email: string; password: string }>();
      const validHash = await hasher.hash("SecretPass!123");
      if (!(await hasher.verify(body.password, validHash))) {
        return ctx.json({ error: "Invalid credentials" }, 401);
      }
      const accessToken = await jwt.signAccessToken({
        roles: ["admin"],
        subject: "user-100",
      });
      const refreshIssued = await refresh.issue({ userId: "user-100" });
      return ctx.json({ accessToken, refreshToken: refreshIssued.refreshToken });
    });

    routes.get("/auth/me", { middleware: [authGuard] }, (ctx) => {
      return ctx.json({ principal: getAuthPrincipal(ctx) });
    });

    routes.post(
      "/reports/export",
      {
        middleware: [
          authGuard,
          requireRole("admin", { rbac }),
          requirePermissions(["reports.read", "reports.export"], { mode: "all", rbac }),
        ],
      },
      (ctx) => ctx.json({ exportedBy: getAuthPrincipal(ctx).subject }),
    );
  },
});

const app = createApp({
  features: [accountFeature],
  observability: false,
  rateLimit: false,
});

await withTestServer(app, async ({ client }) => {
  const login = await client.post("/auth/login", {
    json: { email: "ada@example.com", password: "SecretPass!123" },
  });
  const { accessToken } = login.json<{ accessToken: string }>();
  const exported = await client.post("/reports/export", {
    headers: { authorization: `Bearer ${accessToken}` },
  });
  console.log("Functional export:", exported.statusCode, exported.json());
});

revocationStore.dispose();
refreshStore.dispose();
```

## 3. Related Guides

- [Class-Based Authentication](./class-based-authentication.md)
- [Authentication Guards](./authentication-guards.md)
