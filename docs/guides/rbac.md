# Role-Based Access Control (RBAC)

## 1. What It Does

`RbacPolicy` (`createRbacPolicy`) precompiles role-to-permission mappings and optional role inheritance hierarchies at startup (with cycle detection) and pairs with `requireRole`, `requireRoles`, and `AuthorizationGuard` to enforce coarse- and medium-grained access control.

## 2. When to Use It

Use RBAC when your application organizes access around roles (`member`, `analyst`, `admin`) that inherit or bundle permissions.

## 3. Complete Working Example (Functional + Class Parity)

**File:** `src/rbac-example.ts`

```ts
import {
  AuthorizationGuard,
  authenticate,
  createAuthFeature,
  createRbacPolicy,
  requireRole,
  requireRoles,
} from "@rovixjs/auth";
import { createFakeAuthStrategy, createTestPrincipal } from "@rovixjs/auth-testing";
import { createApp, defineFeature } from "@rovixjs/node";
import { withTestServer } from "@rovixjs/testing";

const rbac = createRbacPolicy({
  hierarchy: {
    admin: ["editor"],
    editor: ["viewer"],
  },
  roles: {
    admin: ["users.manage"],
    editor: ["posts.write"],
    viewer: ["posts.read"],
  },
});

const strategy = createFakeAuthStrategy({
  tokens: {
    "admin-token": createTestPrincipal({ roles: ["admin"], subject: "u-admin" }),
    "viewer-token": createTestPrincipal({ roles: ["viewer"], subject: "u-viewer" }),
  },
});

const app = createApp({
  features: [
    createAuthFeature({
      passwordHasher: { algorithm: "scrypt", scrypt: { cost: 16_384, keyLength: 32 } },
      rbac,
      strategy,
    }),
    defineFeature({
      name: "admin-panel",
      routes(routes, container) {
        const authz = container.get(AuthorizationGuard);
        routes.get(
          "/admin/users",
          { middleware: [authenticate(), authz.requireRole("admin")] },
          (ctx) => ctx.json({ panel: "admin" }),
        );
      },
    }),
  ],
  observability: false,
  rateLimit: false,
});

app.get(
  "/staff/workspace",
  { middleware: [authenticate(), requireRoles(["editor", "admin"], { mode: "any" })] },
  (ctx) => ctx.json({ workspace: "staff" }),
);

app.get(
  "/strict/dual",
  { middleware: [authenticate(), requireRoles(["viewer", "admin"], { mode: "all" })] },
  (ctx) => ctx.json({ strict: true }),
);

app.get("/viewer/home", { middleware: [authenticate(), requireRole("viewer")] }, (ctx) =>
  ctx.json({ home: "viewer" }),
);

await withTestServer(app, async ({ client }) => {
  const viewerAdmin = await client.get("/admin/users", {
    headers: { authorization: "Bearer viewer-token" },
  });
  const adminPanel = await client.get("/admin/users", {
    headers: { authorization: "Bearer admin-token" },
  });
  const staffOk = await client.get("/staff/workspace", {
    headers: { authorization: "Bearer admin-token" },
  });
  console.log("Viewer on /admin/users (403):", viewerAdmin.statusCode);
  console.log("Admin on /admin/users (200):", adminPanel.statusCode);
  console.log("Admin on /staff/workspace (200):", staffOk.statusCode);
});
```

## 4. Security Notes & Pitfalls

- Authentication (`401`) and authorization (`403`) are strictly separated: unauthenticated callers always receive `401`, whereas authenticated callers lacking the required role receive `403`.
- Circular role hierarchies throw `AuthConfigurationError` (`ROVIX_AUTH_RBAC_CYCLE`) at startup before traffic is accepted.
