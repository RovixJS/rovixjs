# Permission-Based Authorization

## 1. What It Does

Permission-based authorization (`requirePermission`, `requirePermissions`, `requirePolicy`, `authorize`, `AuthorizationService`, and `SubjectAccessResolver`) verifies fine-grained capabilities (`"reports.read"`, `"reports.export"`, `"users.manage"`) derived from user models, databases, tokens, or `RbacPolicy` mappings.

## 2. When to Use It

Use permission policies when endpoints depend on specific actions (`reports.export`) rather than static role names, or when combining `mode: "all"` (AND) / `mode: "any"` (OR) checks with custom ownership policies (`requirePolicy`).

## 3. Complete Functional & Class Examples

**File:** `src/permissions-example.ts`

```ts
import {
  AuthorizationService,
  authenticate,
  createAuthFeature,
  createRbacPolicy,
  requirePermission,
  requirePermissions,
  requirePolicy,
} from "@rovixjs/auth";
import { createFakeAuthStrategy, createTestPrincipal } from "@rovixjs/auth-testing";
import { createApp } from "@rovixjs/node";
import { withTestServer } from "@rovixjs/testing";

const rbac = createRbacPolicy({
  roles: {
    analyst: ["reports.read"],
    auditor: ["reports.read", "reports.export"],
  },
});

// Custom user-to-access resolver decoupled from any specific ORM/DB schema
const customDbRoles = new Map<string, { roles: string[]; permissions: string[] }>([
  ["user-1", { permissions: ["billing.read"], roles: ["analyst"] }],
  ["user-2", { permissions: ["billing.read"], roles: ["auditor"] }],
]);

const app = createApp({
  features: [
    createAuthFeature({
      passwordHasher: { algorithm: "scrypt", scrypt: { cost: 16_384, keyLength: 32 } },
      rbac,
      strategy: createFakeAuthStrategy({
        tokens: {
          "t-analyst": createTestPrincipal({ subject: "user-1" }),
          "t-auditor": createTestPrincipal({ subject: "user-2" }),
        },
      }),
      subjectAccessResolver(principal) {
        return customDbRoles.get(principal.subject) ?? {};
      },
    }),
  ],
  observability: false,
  rateLimit: false,
});

app.get("/reports", { middleware: [authenticate(), requirePermission("reports.read")] }, (ctx) =>
  ctx.json({ reports: [] }),
);

app.post(
  "/reports/export",
  {
    middleware: [
      authenticate(),
      requirePermissions(["reports.read", "reports.export"], { mode: "all" }),
    ],
  },
  (ctx) => ctx.json({ exported: true }),
);

app.get(
  "/accounts/:ownerId/billing",
  {
    middleware: [
      authenticate(),
      requirePolicy((ctx, principal, access) => {
        const ownerId = (ctx as { getParam(k: string): string | undefined }).getParam("ownerId");
        return principal.subject === ownerId && access.permissions.has("billing.read");
      }),
    ],
  },
  (ctx) => ctx.json({ billing: "ok" }),
);

await withTestServer(app, async ({ client }) => {
  const authzService = app.container?.get(AuthorizationService);
  console.log("AuthorizationService resolved:", authzService !== undefined);

  const exportBlocked = await client.post("/reports/export", {
    headers: { authorization: "Bearer t-analyst" },
  });
  const exportAllowed = await client.post("/reports/export", {
    headers: { authorization: "Bearer t-auditor" },
  });
  const ownBilling = await client.get("/accounts/user-1/billing", {
    headers: { authorization: "Bearer t-analyst" },
  });
  console.log("Analyst export (403):", exportBlocked.statusCode);
  console.log("Auditor export (200):", exportAllowed.statusCode);
  console.log("Owner billing (200):", ownBilling.statusCode);
});
```

## 4. Security Notes

- Wildcard permission matching (`"reports.*"`, `"*"`) is **disabled by default** and must be explicitly enabled via `wildcard: true` / `wildcardPermissions: true`.
- Custom `SubjectAccessResolver` lets you fetch fresh roles/permissions from PostgreSQL, Redis, or Prisma/Drizzle without tying `@rovixjs/auth` to any database schema.
