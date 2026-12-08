# PostgreSQL Authentication Adapters

## 1. What It Does

`@rovixjs/storage-postgres` provides optional, ORM-free PostgreSQL adapters for `RefreshTokenStore`, `SessionStore`, and `RevocationStore` built directly over `pg` (`PostgresPoolLike`) with parameterized SQL (`$1, $2, ...`), explicit `BEGIN`/`COMMIT`/`ROLLBACK` transactions, row-level `FOR UPDATE` locking, indexes, and cleanup helpers.

## 2. When to Use It

Use `@rovixjs/storage-postgres` when you need durable, ACID-backed authentication state in PostgreSQL without adopting a mandatory ORM.

## 3. Installation

```bash
pnpm add @rovixjs/auth @rovixjs/auth-jwt @rovixjs/auth-session @rovixjs/storage-postgres pg
```

## 4. Schema & Configuration

Inspect or apply `POSTGRES_AUTH_SCHEMA_SQL` (or `getPostgresAuthSchemaSql("custom_")`) via migrations, or enable `ensureSchemaOnStart: true` in development. Indexes are created on `family_id`, `user_id`, and `expires_at_ms`.

## 5. Complete Example

**File:** `src/postgres-auth-example.ts`

```ts
import {
  POSTGRES_AUTH_SCHEMA_SQL,
  POSTGRES_REFRESH_TOKEN_STORE_TOKEN,
  PostgresRefreshTokenStore,
  createPostgresStorageClient,
  createPostgresStorageFeature,
  type PostgresPoolLike,
} from "@rovixjs/storage-postgres";
import { createApp } from "@rovixjs/node";
import { withTestServer } from "@rovixjs/testing";

const demoPool: PostgresPoolLike = {
  async connect() {
    return {
      async query() {
        return { rowCount: 0, rows: [] };
      },
      release() {},
    };
  },
  async end() {},
  async query() {
    return { rowCount: 0, rows: [] };
  },
};

const pgManager = createPostgresStorageClient({
  pool: demoPool,
  tablePrefix: "rovix_",
});

class AuthCleanupWorker {
  static readonly inject = [POSTGRES_REFRESH_TOKEN_STORE_TOKEN] as const;
  readonly #store: PostgresRefreshTokenStore;
  constructor(store: PostgresRefreshTokenStore) {
    this.#store = store;
  }
  run() {
    return this.#store.cleanupExpired();
  }
}

const app = createApp({
  features: [createPostgresStorageFeature({ manager: pgManager })],
  observability: false,
  providers: [AuthCleanupWorker],
  rateLimit: false,
  routes: (routes, container) => {
    routes.get("/pg-status", async (ctx) => {
      const cleaned = await container?.get(AuthCleanupWorker).run();
      return ctx.json({ cleaned, schemaReady: POSTGRES_AUTH_SCHEMA_SQL.length > 0 });
    });
  },
});

await withTestServer(app, async ({ client }) => {
  const res = await client.get("/pg-status");
  console.log("Postgres status:", res.statusCode, res.json());
});
```

## 6. Failure, Security & Performance Notes

- **Atomicity**: `PostgresRefreshTokenStore.consumeAndRotate` locks the token and family rows with `FOR UPDATE` inside one transaction, preventing concurrent double-rotation and revoking compromised families atomically.
- **SQL Injection Defense**: All query values use `$1..$N` placeholders, and `tablePrefix` is validated against `/^[a-z_][a-z0-9_]{0,30}$/`.
- **Maintenance**: Schedule `cleanupExpired()` periodically to prune expired tokens, sessions, and revoked JTIs.
- **Testing & Production**: Run migrations explicitly in production (`ensureSchemaOnStart: false`) and size `maxConnections` to `(replicas * maxConnections) <= dbMaxConnections`.
