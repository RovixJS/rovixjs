import { RefreshTokenReuseError, RefreshTokenService } from "@rovixjs/auth-jwt";
import { SessionService } from "@rovixjs/auth-session";
import {
  POSTGRES_AUTH_SCHEMA_SQL,
  POSTGRES_HEALTH_CHECK_TOKEN,
  POSTGRES_REFRESH_TOKEN_STORE_TOKEN,
  POSTGRES_REVOCATION_STORE_TOKEN,
  POSTGRES_SESSION_STORE_TOKEN,
  POSTGRES_STORAGE_MANAGER_TOKEN,
  PostgresConfigurationError,
  PostgresRefreshTokenStore,
  PostgresRevocationStore,
  PostgresSessionStore,
  createPostgresStorageClient,
  createPostgresStorageFeature,
  getPostgresAuthSchemaSql,
  validateTablePrefix,
  type PostgresPoolClientLike,
  type PostgresPoolLike,
  type PostgresQueryResult,
  type PostgresStorageManager,
} from "@rovixjs/storage-postgres";
import { createFakeClock, withTestApplication } from "@rovixjs/testing";
import { afterEach, describe, expect, it } from "vitest";

const livePostgresUrl = process.env["POSTGRES_URL"];
const requireInfraTests =
  process.env["ROVIX_REQUIRE_INFRA_TESTS"] === "1" ||
  process.env["ROVIX_REQUIRE_INFRA_TESTS"] === "true";

/**
 * Deterministic in-memory transactional PostgreSQL pool mock supporting parameterized
 * queries, `FOR UPDATE` row-level serialization via transaction mutex, `BEGIN`/`COMMIT`/`ROLLBACK`,
 * and the exact auth tables defined in `POSTGRES_AUTH_SCHEMA_SQL`.
 */
function createFakeTransactionalPostgresPool(): {
  readonly pool: PostgresPoolLike;
  readonly queryLog: string[];
  setFailNextQuery(error: Error): void;
} {
  const families = new Map<string, Record<string, unknown>>();
  const tokens = new Map<string, Record<string, unknown>>();
  const sessions = new Map<string, Record<string, unknown>>();
  const revokedTokens = new Map<string, Record<string, unknown>>();
  const revokedUsers = new Map<string, Record<string, unknown>>();
  const queryLog: string[] = [];
  let failNext: Error | undefined;
  let txQueue = Promise.resolve();

  function cloneRow(row: Record<string, unknown>): Record<string, unknown> {
    return { ...row };
  }

  function parseParamJson(value: unknown): unknown {
    return typeof value === "string" ? JSON.parse(value) : null;
  }

  function cloneMap(
    map: Map<string, Record<string, unknown>>,
  ): Map<string, Record<string, unknown>> {
    const out = new Map<string, Record<string, unknown>>();
    for (const [k, v] of map.entries()) {
      out.set(k, { ...v });
    }
    return out;
  }

  function executeSql(text: string, values: readonly unknown[] = []): PostgresQueryResult {
    queryLog.push(text);
    if (failNext !== undefined) {
      const err = failNext;
      failNext = undefined;
      throw err;
    }

    const sql = text.replace(/\s+/g, " ").trim();

    if (sql === "SELECT 1 AS ok" || sql.startsWith("CREATE TABLE IF NOT EXISTS")) {
      return { rowCount: 0, rows: [] };
    }

    // refresh_token_families
    if (sql.includes('INSERT INTO "rovix_refresh_token_families"')) {
      const familyId = String(values[0]);
      if (!families.has(familyId)) {
        families.set(familyId, {
          created_at_ms: values[4],
          device_id: values[2],
          expires_at_ms: values[5],
          family_id: familyId,
          revoked: false,
          revoked_at_ms: null,
          revoked_reason: null,
          session_id: values[3],
          user_id: values[1],
        });
      }
      return { rowCount: 1, rows: [] };
    }

    if (sql.includes('FROM "rovix_refresh_token_families" WHERE family_id = $1')) {
      const row = families.get(String(values[0]));
      return { rowCount: row ? 1 : 0, rows: row ? [cloneRow(row)] : [] };
    }

    if (sql.includes('FROM "rovix_refresh_token_families" WHERE user_id = $1')) {
      const rows = [...families.values()].filter((f) => f["user_id"] === values[0]).map(cloneRow);
      return { rowCount: rows.length, rows };
    }

    if (
      sql.includes('UPDATE "rovix_refresh_token_families"') &&
      sql.includes("WHERE family_id = $1")
    ) {
      const fam = families.get(String(values[0]));
      if (fam && fam["revoked"] === false) {
        fam["revoked"] = true;
        fam["revoked_at_ms"] = fam["revoked_at_ms"] ?? values[1];
        fam["revoked_reason"] = fam["revoked_reason"] ?? values[2];
        return { rowCount: 1, rows: [] };
      }
      return { rowCount: 0, rows: [] };
    }

    if (
      sql.includes('UPDATE "rovix_refresh_token_families"') &&
      sql.includes("WHERE user_id = $1")
    ) {
      const returned: Record<string, unknown>[] = [];
      for (const fam of families.values()) {
        if (fam["user_id"] === values[0] && fam["revoked"] === false) {
          fam["revoked"] = true;
          fam["revoked_at_ms"] = values[1];
          fam["revoked_reason"] = values[2];
          returned.push({ family_id: fam["family_id"] });
        }
      }
      return { rowCount: returned.length, rows: returned };
    }

    if (sql.includes('DELETE FROM "rovix_refresh_token_families"')) {
      const now = Number(values[0]);
      let count = 0;
      for (const [id, fam] of families.entries()) {
        const exp = fam["expires_at_ms"] !== null ? Number(fam["expires_at_ms"]) : null;
        const hasTokens = [...tokens.values()].some((t) => t["family_id"] === id);
        if (exp !== null && exp <= now && !hasTokens) {
          families.delete(id);
          count += 1;
        }
      }
      return { rowCount: count, rows: [] };
    }

    // refresh_tokens
    if (sql.includes('INSERT INTO "rovix_refresh_tokens"')) {
      const hash = String(values[0]);
      tokens.set(hash, {
        device_id: values[14],
        expires_at_ms: values[7],
        family_expires_at_ms: values[8],
        family_id: values[2],
        generation: values[4],
        issued_at_ms: values[6],
        metadata: parseParamJson(values[16]),
        parent_token_id: values[9],
        replaced_by_token_id: values[10],
        revoked_at_ms: values[12],
        revoked_reason: values[13],
        rotated_at_ms: values[11],
        session_id: values[15],
        status: values[5],
        token_hash: hash,
        token_id: values[1],
        user_id: values[3],
      });
      return { rowCount: 1, rows: [] };
    }

    if (sql.includes('FROM "rovix_refresh_tokens" WHERE token_hash = $1')) {
      const row = tokens.get(String(values[0]));
      return { rowCount: row ? 1 : 0, rows: row ? [cloneRow(row)] : [] };
    }

    if (sql.includes('UPDATE "rovix_refresh_tokens"') && sql.includes("SET status = 'rotated'")) {
      const row = tokens.get(String(values[0]));
      if (row && row["status"] === "active") {
        row["status"] = "rotated";
        row["replaced_by_token_id"] = values[1];
        row["rotated_at_ms"] = values[2];
        return { rowCount: 1, rows: [cloneRow(row)] };
      }
      return { rowCount: 0, rows: [] };
    }

    if (sql.includes('UPDATE "rovix_refresh_tokens"') && sql.includes("WHERE token_hash = $1")) {
      const row = tokens.get(String(values[0]));
      if (row && row["status"] !== "revoked") {
        row["status"] = "revoked";
        row["revoked_at_ms"] = values[1];
        row["revoked_reason"] = values[2];
        return { rowCount: 1, rows: [] };
      }
      return { rowCount: 0, rows: [] };
    }

    if (sql.includes('UPDATE "rovix_refresh_tokens"') && sql.includes("WHERE family_id = $1")) {
      let count = 0;
      for (const row of tokens.values()) {
        if (row["family_id"] === values[0] && row["status"] !== "revoked") {
          row["status"] = "revoked";
          row["revoked_at_ms"] = values[1];
          row["revoked_reason"] = values[2];
          count += 1;
        }
      }
      return { rowCount: count, rows: [] };
    }

    if (sql.includes('UPDATE "rovix_refresh_tokens"') && sql.includes("WHERE user_id = $1")) {
      let count = 0;
      for (const row of tokens.values()) {
        if (row["user_id"] === values[0] && row["status"] !== "revoked") {
          row["status"] = "revoked";
          row["revoked_at_ms"] = values[1];
          row["revoked_reason"] = values[2];
          count += 1;
        }
      }
      return { rowCount: count, rows: [] };
    }

    if (sql.includes('DELETE FROM "rovix_refresh_tokens"')) {
      const now = Number(values[0]);
      let count = 0;
      for (const [h, row] of tokens.entries()) {
        const exp = Number(row["expires_at_ms"]);
        const famExp =
          row["family_expires_at_ms"] !== null ? Number(row["family_expires_at_ms"]) : null;
        if (exp <= now || (famExp !== null && famExp <= now)) {
          tokens.delete(h);
          count += 1;
        }
      }
      return { rowCount: count, rows: [] };
    }

    // sessions
    if (sql.includes('INSERT INTO "rovix_sessions"')) {
      const id = String(values[0]);
      sessions.set(id, {
        absolute_expires_at_ms: values[5],
        created_at_ms: values[2],
        data: parseParamJson(values[8]),
        expires_at_ms: values[4],
        id,
        metadata: parseParamJson(values[9]),
        permissions: parseParamJson(values[7]),
        roles: parseParamJson(values[6]),
        updated_at_ms: values[3],
        user_id: values[1],
      });
      return { rowCount: 1, rows: [] };
    }

    if (sql.includes('SELECT * FROM "rovix_sessions" WHERE id = $1')) {
      const row = sessions.get(String(values[0]));
      return { rowCount: row ? 1 : 0, rows: row ? [cloneRow(row)] : [] };
    }

    if (sql.includes('UPDATE "rovix_sessions"')) {
      const row = sessions.get(String(values[0]));
      if (row) {
        row["updated_at_ms"] = values[1];
        const abs =
          row["absolute_expires_at_ms"] !== null ? Number(row["absolute_expires_at_ms"]) : null;
        const cand = Number(values[2]);
        row["expires_at_ms"] = abs !== null ? Math.min(cand, abs) : cand;
        return { rowCount: 1, rows: [] };
      }
      return { rowCount: 0, rows: [] };
    }

    if (sql.includes('DELETE FROM "rovix_sessions" WHERE id = $1 RETURNING id')) {
      const id = String(values[0]);
      const existed = sessions.delete(id);
      return { rowCount: existed ? 1 : 0, rows: existed ? [{ id }] : [] };
    }

    if (sql.includes('DELETE FROM "rovix_sessions" WHERE id = $1')) {
      const existed = sessions.delete(String(values[0]));
      return { rowCount: existed ? 1 : 0, rows: [] };
    }

    if (sql.includes('DELETE FROM "rovix_sessions" WHERE user_id = $1')) {
      let count = 0;
      for (const [id, row] of sessions.entries()) {
        if (row["user_id"] === values[0]) {
          sessions.delete(id);
          count += 1;
        }
      }
      return { rowCount: count, rows: [] };
    }

    if (sql.includes('SELECT * FROM "rovix_sessions" WHERE user_id = $1')) {
      const now = Number(values[1]);
      const rows = [...sessions.values()]
        .filter((s) => {
          if (s["user_id"] !== values[0]) return false;
          if (Number(s["expires_at_ms"]) <= now) return false;
          if (s["absolute_expires_at_ms"] !== null && Number(s["absolute_expires_at_ms"]) <= now) {
            return false;
          }
          return true;
        })
        .map(cloneRow);
      return { rowCount: rows.length, rows };
    }

    if (sql.includes('DELETE FROM "rovix_sessions" WHERE expires_at_ms <= $1')) {
      const now = Number(values[0]);
      let count = 0;
      for (const [id, s] of sessions.entries()) {
        const abs =
          s["absolute_expires_at_ms"] !== null ? Number(s["absolute_expires_at_ms"]) : null;
        if (Number(s["expires_at_ms"]) <= now || (abs !== null && abs <= now)) {
          sessions.delete(id);
          count += 1;
        }
      }
      return { rowCount: count, rows: [] };
    }

    // revocations
    if (sql.includes('INSERT INTO "rovix_revoked_tokens"')) {
      const id = String(values[0]);
      const existing = revokedTokens.get(id);
      revokedTokens.set(id, {
        expires_at_ms: values[2] ?? existing?.["expires_at_ms"] ?? null,
        reason: values[3] ?? existing?.["reason"] ?? null,
        revoked_at_ms: values[1],
        token_id: id,
      });
      return { rowCount: 1, rows: [] };
    }

    if (sql.includes('FROM "rovix_revoked_tokens" WHERE token_id = $1')) {
      const row = revokedTokens.get(String(values[0]));
      return { rowCount: row ? 1 : 0, rows: row ? [cloneRow(row)] : [] };
    }

    if (sql.includes('DELETE FROM "rovix_revoked_tokens" WHERE token_id = $1')) {
      const existed = revokedTokens.delete(String(values[0]));
      return { rowCount: existed ? 1 : 0, rows: [] };
    }

    if (sql.includes('DELETE FROM "rovix_revoked_tokens" WHERE expires_at_ms')) {
      const now = Number(values[0]);
      let count = 0;
      for (const [id, row] of revokedTokens.entries()) {
        if (row["expires_at_ms"] !== null && Number(row["expires_at_ms"]) <= now) {
          revokedTokens.delete(id);
          count += 1;
        }
      }
      return { rowCount: count, rows: [] };
    }

    if (sql.includes('INSERT INTO "rovix_revoked_users"')) {
      const userId = String(values[0]);
      const existing = revokedUsers.get(userId);
      const nextTs = Number(values[1]);
      const effective =
        existing !== undefined ? Math.max(Number(existing["revoked_before_ms"]), nextTs) : nextTs;
      revokedUsers.set(userId, {
        reason: values[2] ?? existing?.["reason"] ?? null,
        revoked_before_ms: effective,
        user_id: userId,
      });
      return { rowCount: 1, rows: [] };
    }

    if (sql.includes('FROM "rovix_revoked_users" WHERE user_id = $1')) {
      const row = revokedUsers.get(String(values[0]));
      return { rowCount: row ? 1 : 0, rows: row ? [cloneRow(row)] : [] };
    }

    throw new Error(`Unhandled SQL in test mock: ${sql}`);
  }

  let closed = false;

  const pool: PostgresPoolLike = {
    connect(): Promise<PostgresPoolClientLike> {
      // Serialize transactions so `FOR UPDATE` locking behaves deterministically across concurrent callers
      let releaseLock!: () => void;
      const prev = txQueue;
      txQueue = new Promise<void>((resolve) => {
        releaseLock = resolve;
      });

      return prev.then(() => {
        let snapshotFamilies: Map<string, Record<string, unknown>> | undefined;
        let snapshotTokens: Map<string, Record<string, unknown>> | undefined;
        let snapshotSessions: Map<string, Record<string, unknown>> | undefined;

        const client: PostgresPoolClientLike = {
          query(text, values) {
            const sql = text.trim().toUpperCase();
            if (sql === "BEGIN") {
              snapshotFamilies = cloneMap(families);
              snapshotTokens = cloneMap(tokens);
              snapshotSessions = cloneMap(sessions);
              return Promise.resolve({ rowCount: 0, rows: [] });
            }
            if (sql === "COMMIT") {
              snapshotFamilies = undefined;
              snapshotTokens = undefined;
              snapshotSessions = undefined;
              return Promise.resolve({ rowCount: 0, rows: [] });
            }
            if (sql === "ROLLBACK") {
              if (snapshotFamilies) {
                families.clear();
                for (const [k, v] of snapshotFamilies) families.set(k, v);
              }
              if (snapshotTokens) {
                tokens.clear();
                for (const [k, v] of snapshotTokens) tokens.set(k, v);
              }
              if (snapshotSessions) {
                sessions.clear();
                for (const [k, v] of snapshotSessions) sessions.set(k, v);
              }
              return Promise.resolve({ rowCount: 0, rows: [] });
            }
            return Promise.resolve(executeSql(text, values));
          },
          release() {
            releaseLock();
          },
        };
        return client;
      });
    },
    end() {
      closed = true;
      return Promise.resolve();
    },
    query(text, values) {
      if (closed) {
        return Promise.reject(new Error("Pool is closed."));
      }
      return Promise.resolve(executeSql(text, values));
    },
  };

  return {
    pool,
    queryLog,
    setFailNextQuery(err: Error) {
      failNext = err;
    },
  };
}

describe("@rovixjs/storage-postgres", () => {
  const managers: PostgresStorageManager[] = [];

  afterEach(async () => {
    while (managers.length > 0) {
      await managers.pop()?.close();
    }
  });

  it("validates table prefixes, connection strings, schema SQL, and redacts credentials", async () => {
    expect(() => validateTablePrefix("bad; DROP TABLE users;--")).toThrow(
      PostgresConfigurationError,
    );
    expect(() =>
      createPostgresStorageClient({ connectionString: "mysql://user:pass@localhost/db" }),
    ).toThrow(PostgresConfigurationError);
    expect(POSTGRES_AUTH_SCHEMA_SQL).toContain("CREATE TABLE IF NOT EXISTS");
    expect(getPostgresAuthSchemaSql("auth_")).toContain('"auth_refresh_tokens"');

    const fake = createFakeTransactionalPostgresPool();
    const manager = createPostgresStorageClient({ managePool: true, pool: fake.pool });
    managers.push(manager);

    expect((await manager.ping()).status).toBe("healthy");

    fake.setFailNextQuery(
      new Error("connect ECONNREFUSED postgres://admin:topSecret99@db:5432/prod"),
    );
    const failedHealth = await manager.ping();
    expect(failedHealth.status).toBe("unavailable");
    expect(failedHealth.error).not.toContain("topSecret99");
    expect(failedHealth.error).toContain("***@db:5432");

    // Transaction rollback preserves atomicity
    await expect(
      manager.transaction(async (client) => {
        await client.query(
          'INSERT INTO "rovix_sessions" (id, user_id, created_at_ms, updated_at_ms, expires_at_ms, absolute_expires_at_ms, roles, permissions, data, metadata) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
          ["s-rollback", "u-1", 1, 1, 999999, null, null, null, null, null],
        );
        throw new Error("abort tx");
      }),
    ).rejects.toThrow(/transaction failed/i);

    const sessionStore = new PostgresSessionStore({ manager });
    expect(await sessionStore.get("s-rollback")).toBeUndefined();
  });

  it("executes parameterized queries and handles concurrent refresh-token rotation + replay detection", async () => {
    const clock = createFakeClock(10_000_000);
    const fake = createFakeTransactionalPostgresPool();
    const manager = createPostgresStorageClient({ pool: fake.pool });
    managers.push(manager);

    const rtStore = new PostgresRefreshTokenStore({ manager });
    const svc = new RefreshTokenService({ clock: () => clock.now(), store: rtStore });

    const issued = await svc.issue({ userId: "pg-user-1" });
    expect((await rtStore.listUserFamilies("pg-user-1")).length).toBe(1);

    // Concurrent refresh race serialized by FOR UPDATE transaction
    const race = await Promise.allSettled([
      svc.rotate(issued.refreshToken),
      svc.rotate(issued.refreshToken),
    ]);
    const wins = race.filter((r) => r.status === "fulfilled");
    const losses = race.filter((r) => r.status === "rejected");
    expect(wins.length).toBe(1);
    expect(losses.length).toBe(1);
    expect(losses[0]?.reason).toBeInstanceOf(RefreshTokenReuseError);

    // Family and descendant token are revoked
    const winner = wins[0]?.status === "fulfilled" ? wins[0].value.refreshToken : "";
    await expect(svc.verify(winner)).rejects.toMatchObject({
      code: "ROVIX_AUTH_REFRESH_REVOKED",
    });

    // Expired token cleanup
    clock.advanceBy(40 * 24 * 60 * 60 * 1000);
    expect(await rtStore.cleanupExpired(clock.now())).toBeGreaterThanOrEqual(2);

    // All queries used parameterized bindings ($1, ...)
    expect(fake.queryLog.every((q) => !q.includes("pg-user-1"))).toBe(true);
  });

  it("supports PostgresSessionStore, PostgresRevocationStore, and createPostgresStorageFeature DI", async () => {
    const clock = createFakeClock(20_000_000);
    const fake = createFakeTransactionalPostgresPool();
    const manager = createPostgresStorageClient({ managePool: true, pool: fake.pool });
    managers.push(manager);

    const sessStore = new PostgresSessionStore({ clock: () => clock.now(), manager });
    const sessionSvc = new SessionService({
      clock: () => clock.now(),
      cookie: { allowInsecureInProduction: true, secure: false },
      sliding: true,
      store: sessStore,
      ttlMs: 10_000,
    });

    const created = await sessionSvc.createSession({ roles: ["user"], userId: "pg-u2" });
    clock.advanceBy(2_000);
    const rotated = await sessionSvc.regenerateSession(created.sessionId, { roles: ["admin"] });
    expect(await sessionSvc.getSession(created.sessionId)).toBeUndefined();
    expect((await sessionSvc.getSession(rotated.sessionId))?.session.record.roles).toEqual([
      "admin",
    ]);

    expect(await sessStore.deleteByUserId("pg-u2")).toBe(1);

    const revStore = new PostgresRevocationStore({ clock: () => clock.now(), manager });
    await revStore.revokeToken("jti-pg", clock.now() + 500, "logout");
    expect(await revStore.isTokenRevoked("jti-pg")).toBe(true);
    clock.advanceBy(600);
    expect(await revStore.isTokenRevoked("jti-pg")).toBe(false);

    await revStore.revokeUser("pg-u2", 5000);
    await revStore.revokeUser("pg-u2", 2000);
    expect(await revStore.getUserRevokedBefore("pg-u2")).toBe(5000);

    await withTestApplication(
      {
        features: [createPostgresStorageFeature({ ensureSchemaOnStart: true, manager })],
        routes: (routes, container) => {
          expect(container?.has(POSTGRES_STORAGE_MANAGER_TOKEN)).toBe(true);
          expect(container?.has(POSTGRES_HEALTH_CHECK_TOKEN)).toBe(true);
          expect(container?.has(POSTGRES_REFRESH_TOKEN_STORE_TOKEN)).toBe(true);
          expect(container?.has(POSTGRES_SESSION_STORE_TOKEN)).toBe(true);
          expect(container?.has(POSTGRES_REVOCATION_STORE_TOKEN)).toBe(true);
          routes.get("/pg-health", async (ctx) => {
            const hc = container?.get(POSTGRES_HEALTH_CHECK_TOKEN);
            return ctx.json(await hc?.check());
          });
        },
      },
      async ({ client }) => {
        const res = await client.get("/pg-health");
        expect(res.statusCode).toBe(200);
        expect(res.json<{ status: string }>()).toMatchObject({ status: "healthy" });
      },
    );
  });

  describe.skipIf(!requireInfraTests && !livePostgresUrl)(
    "Optional Real PostgreSQL Integration",
    () => {
      it("creates schema, rotates refresh tokens atomically, and cleans up against PostgreSQL", async () => {
        if (livePostgresUrl === undefined || livePostgresUrl.trim().length === 0) {
          throw new Error("ROVIX_REQUIRE_INFRA_TESTS=1 requires POSTGRES_URL to be configured.");
        }
        const tablePrefix = `rovix_pg_${String(Date.now()).slice(-6)}_`;
        const manager = createPostgresStorageClient({
          connectionString: livePostgresUrl,
          tablePrefix,
        });
        managers.push(manager);
        try {
          await manager.ensureSchema();
          expect((await manager.ping()).status).toBe("healthy");

          const rtStore = new PostgresRefreshTokenStore({ manager });
          const svc = new RefreshTokenService({ store: rtStore });
          const issued = await svc.issue({ userId: "real-pg-user" });
          const rotated = await svc.rotate(issued.refreshToken);
          expect(rotated.record.generation).toBe(2);
          await expect(svc.rotate(issued.refreshToken)).rejects.toThrow(RefreshTokenReuseError);

          await expect(
            manager.query(`SELECT * FROM "${tablePrefix}nonexistent_table"`),
          ).rejects.toThrow(/query failed/i);
        } finally {
          await manager
            .query(
              `DROP TABLE IF EXISTS "${tablePrefix}refresh_tokens", "${tablePrefix}refresh_token_families", "${tablePrefix}sessions", "${tablePrefix}revoked_tokens", "${tablePrefix}revoked_users" CASCADE`,
            )
            .catch(() => {});
          await manager.close();
        }
      });
    },
  );
});
