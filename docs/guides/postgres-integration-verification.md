# PostgreSQL Integration Verification

## 1. ORM-Free Pool & Transaction Model

`@rovixjs/storage-postgres` intentionally wraps `pg` (`PostgresPoolLike`) behind clean contracts rather than forcing a heavy ORM. This keeps RovixJS compatible with Prisma (`@rovixjs/db-prisma`), Drizzle (`@rovixjs/db-drizzle`), Mongoose (`@rovixjs/db-mongoose`), or raw parameterized SQL side by side in the same application.

Phase 17 hardened and verified the following behaviors in `PostgresStorageManager`:

1. **Pool Error Listener Attachment**: Pools created by `PostgresStorageManager` register a defensive `"error"` listener (routing unexpected idle-client errors through `CoreLogger` instead of emitting uncaught Node.js `EventEmitter` exceptions) and detach that listener during `close()`.
2. **Safe Rollback & Client Release**: Inside `transaction()`, if the user callback throws an error, `ROLLBACK` runs first. `client.release(rollbackFailed)` passes `true` only when `ROLLBACK` itself failed, avoiding unnecessary destruction of healthy pooled connections on normal domain/validation failures.
3. **Parameterized Queries & Prefix Safety**: Table prefixes are strictly validated via `validateTablePrefix` before quoting (`quoteTableName`), and all query values are passed as positional parameters (`$1`, `$2`, ...).
4. **Atomic `FOR UPDATE` Token Rotation**: `PostgresRefreshTokenStore.consumeAndRotate()` locks the token row with `SELECT ... FOR UPDATE`, preventing double-spend races across concurrent API replicas.
5. **Bounded Shutdown**: `createPostgresStorageFeature` registers an application lifecycle shutdown hook so `pool.end()` executes cleanly on process termination.

## 2. Verifying Lifecycle, Transactions & Error Handling

**File:** `src/postgres-verification-example.ts`

```ts
import {
  createPostgresStorageClient,
  type PostgresPoolClientLike,
  type PostgresPoolLike,
  type PostgresQueryResult,
} from "@rovixjs/storage-postgres";

const sqlLog: string[] = [];
let destroyedCount = 0;

const fakeClient: PostgresPoolClientLike = {
  async query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
  ): Promise<PostgresQueryResult<T>> {
    sqlLog.push(sql);
    return { rowCount: 1, rows: [] };
  },
  release(err?: boolean | Error): void {
    if (err === true || err instanceof Error) {
      destroyedCount += 1;
    }
  },
};

const fakePool: PostgresPoolLike = {
  async connect() {
    return fakeClient;
  },
  async end() {},
  async query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
  ): Promise<PostgresQueryResult<T>> {
    sqlLog.push(sql);
    return { rowCount: 1, rows: [{ ok: 1 } as unknown as T] };
  },
};

const pg = createPostgresStorageClient({ pool: fakePool });
await pg.ping();

let caughtMessage = "";
try {
  await pg.transaction(async () => {
    throw new Error("domain conflict");
  });
} catch (error) {
  caughtMessage = error instanceof Error ? error.message : String(error);
}

if (
  !caughtMessage.includes("domain conflict") ||
  destroyedCount !== 0 ||
  !sqlLog.includes("ROLLBACK")
) {
  throw new Error("Expected clean rollback without destroying healthy pooled client");
}

await pg.close();
```

## 3. Running Against Live PostgreSQL

When an isolated PostgreSQL instance is available, provide `POSTGRES_URL` before running the live verification suite:

```bash
POSTGRES_URL=postgres://user:password@127.0.0.1:5432/rovixjs_test pnpm vitest run tests/infra-verification.test.ts
```

When `POSTGRES_URL` is unset, live TCP/SQL tests skip explicitly while unit and simulated pool-lifecycle verification tests still execute deterministically.

## 4. Related Documentation

- [PostgreSQL Authentication Stores](./postgres-authentication.md)
- [Production Redis Verification](./production-redis-verification.md)
- [Database Guide](./database.md)
