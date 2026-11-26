# `@rovixjs-internal/database`

Adapter-agnostic database lifecycle management, branded DI tokens, health checking, credential redaction, multi-database registry, and mock test adapter for **RovixJS** (`ADR-017`, `ADR-031`).

- **Runtime dependencies**: `@rovixjs-internal/core` (zero third-party dependencies).
- **ORM neutrality (`ADR-017`)**: Manages connection lifecycle and exposes native ORM/driver clients directly—never wraps queries in synthetic abstractions.

---

## Quick Start

**File:** `src/database-quickstart.ts`

```ts
import {
  createDatabaseFeature,
  createDatabaseHealthCheck,
  createMockDatabaseAdapter,
  getDatabaseConnectionToken,
  getDatabaseToken,
  type DatabaseConnection,
  type MockDatabaseClient,
} from "@rovixjs-internal/database";
import { createApplication } from "@rovixjs-internal/node";

const adapter = createMockDatabaseAdapter({ name: "primary" });

const dbFeature = createDatabaseFeature({
  adapter,
  name: "primary",
  options: { url: "postgres://app:secret@localhost:5432/rovix" },
});

const app = createApplication({ features: [dbFeature] });

app.get("/db-status", async (ctx) => {
  const conn = app.container!.get<DatabaseConnection<MockDatabaseClient>>(
    getDatabaseConnectionToken("primary"),
  );
  const client = app.container!.get<MockDatabaseClient>(getDatabaseToken("primary"));
  const query = await client.query("SELECT 1");
  const health = await createDatabaseHealthCheck(conn).check();
  return ctx.json({ health, rowCount: query.rowCount });
});

const addr = await app.listen(0, "127.0.0.1");
const res = await fetch(`http://${addr.host}:${String(addr.port)}/db-status`);
console.log(res.status, await res.json());
await app.shutdown();
```

---

## Exported API Summary

- **Feature & Registration**: `createDatabaseFeature` (`defineDatabaseFeature`), `registerDatabaseConnection`, `DatabaseRegistry`, `createDatabaseRegistry`.
- **Tokens**: `getDatabaseToken`, `getDatabaseConnectionToken`, `createDatabaseToken`, `normalizeConnectionName`, `clearDatabaseTokenCache`.
- **Connections & Health**: `createDatabaseConnection`, `createUnavailableConnection`, `createDatabaseHealthCheck`, `createDatabaseHealthChecker` (`.check()`, `.checkAll()`).
- **Redaction**: `redactDatabaseSecrets`, `redactDatabaseUrl`, `redactDatabaseError`.
- **Testing**: `createMockDatabaseAdapter` (tracks `connectCalls`, `closeCalls`, `pingCalls`, `queries`, and failure flags).
- **Errors**: `DatabaseError`, `DatabaseConnectionError`, `DatabaseInitializationError`, `DatabaseDisposalError`, `DatabaseDuplicateConnectionError`, `DatabaseNotFoundError`.

---

## Hands-on Practice

1. **Beginner**: Pass `"postgres://admin:p@ssw0rd@db.host:5432/prod"` into `redactDatabaseUrl` and inspect the redacted string.
2. **Intermediate**: Register two mock connections in `DatabaseRegistry` (`primary` healthy + `backup` with `{ shouldFailConnect: true }` and `optional: true`), start Core `createApplication`, and verify `createDatabaseHealthChecker` reports aggregate `status === "degraded"`.

<details>
<summary>Practice Solution</summary>

```ts
import { createApplication } from "@rovixjs-internal/core";
import {
  createDatabaseHealthChecker,
  createDatabaseRegistry,
  createMockDatabaseAdapter,
  getDatabaseConnectionToken,
  redactDatabaseUrl,
} from "@rovixjs-internal/database";

console.log("Redacted:", redactDatabaseUrl("postgres://admin:pass@db.host:5432/prod"));

const registry = createDatabaseRegistry()
  .register({
    adapter: createMockDatabaseAdapter({ name: "primary" }),
    name: "primary",
    options: {},
  })
  .register({
    adapter: createMockDatabaseAdapter({ name: "backup", shouldFailConnect: true }),
    name: "backup",
    options: { optional: true },
  });

const app = createApplication({
  configuration: { input: {}, validate: (v) => v },
  features: [registry.toFeature()],
});

await app.initialize();
const checker = createDatabaseHealthChecker([
  app.container!.get(getDatabaseConnectionToken("primary")),
  app.container!.get(getDatabaseConnectionToken("backup")),
]);
console.log("Aggregate:", await checker.checkAll());
await app.shutdown();
```

</details>

---

## Troubleshooting

| Symptom                                       | Cause                                                | Solution                                                                  |
| :-------------------------------------------- | :--------------------------------------------------- | :------------------------------------------------------------------------ |
| `DatabaseInitializationError` crashes startup | Required DB unreachable and `optional` is `false`    | Verify DB URL/server or set `optional: true` on non-critical connections. |
| `DatabaseDuplicateConnectionError`            | Registered two connections with same normalized name | Pass distinct names such as `"primary"` and `"analytics"`.                |

---

## Full Guides

- [Database Integration Guide](../../docs/guides/database.md)
- ORM Adapters: [`db-drizzle`](../db-drizzle/README.md) · [`db-prisma`](../db-prisma/README.md) · [`db-mongoose`](../db-mongoose/README.md)
