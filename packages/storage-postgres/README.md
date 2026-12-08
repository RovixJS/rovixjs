# `@rovixjs/storage-postgres`

Optional ORM-free PostgreSQL persistent storage adapters for **RovixJS** authentication (`PostgresRefreshTokenStore`, `PostgresSessionStore`, `PostgresRevocationStore`), schema SQL with indexes, transactional `FOR UPDATE` rotation, health checks, and credential redaction.

---

## Installation

```bash
pnpm add @rovixjs/storage-postgres pg
```

---

## Quick Start

**File:** `src/postgres-quickstart.ts`

```ts
import {
  POSTGRES_AUTH_SCHEMA_SQL,
  PostgresRefreshTokenStore,
  PostgresRevocationStore,
  PostgresSessionStore,
  createPostgresStorageClient,
  type PostgresPoolLike,
} from "@rovixjs/storage-postgres";

const stubPool: PostgresPoolLike = {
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

const manager = createPostgresStorageClient({ pool: stubPool, tablePrefix: "rovix_" });
const refreshStore = new PostgresRefreshTokenStore({ manager });
const sessionStore = new PostgresSessionStore({ manager });
const revocationStore = new PostgresRevocationStore({ manager });

console.log("Health:", (await manager.ping()).status);
console.log("Schema bytes:", POSTGRES_AUTH_SCHEMA_SQL.length);
console.log("Stores ready:", Boolean(refreshStore && sessionStore && revocationStore));

await manager.close();
```

---

## Exported API Summary

- **Pool & Schema**: `PostgresStorageManager`, `createPostgresStorageClient`, `createPostgresStorageFeature`, `POSTGRES_AUTH_SCHEMA_SQL`, `getPostgresAuthSchemaSql`, `validateTablePrefix`.
- **Auth Stores**: `PostgresRefreshTokenStore`, `PostgresSessionStore`, `PostgresRevocationStore`.
- **Tokens**: `POSTGRES_STORAGE_MANAGER_TOKEN`, `POSTGRES_HEALTH_CHECK_TOKEN`, `POSTGRES_REFRESH_TOKEN_STORE_TOKEN`, `POSTGRES_SESSION_STORE_TOKEN`, `POSTGRES_REVOCATION_STORE_TOKEN`.

---

## Full Guides

- [PostgreSQL Authentication Adapters](../../docs/guides/postgres-authentication.md)
- [Distributed Storage Architecture](../../docs/guides/distributed-storage.md)
