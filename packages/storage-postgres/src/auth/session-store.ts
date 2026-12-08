import { quoteTableName } from "../schema.js";

import type { PostgresStorageManager } from "../client.js";
import type { SessionRecord, SessionStore } from "@rovixjs/auth-session";

function parseJsonColumn(value: unknown): unknown {
  if (value === null || value === undefined) {
    return undefined;
  }
  if (typeof value === "string") {
    return JSON.parse(value);
  }
  return value;
}

function mapSessionRow<TData>(row: Record<string, unknown>): SessionRecord<TData> {
  const absoluteExpiresAtMs =
    row["absolute_expires_at_ms"] !== null && row["absolute_expires_at_ms"] !== undefined
      ? Number(row["absolute_expires_at_ms"])
      : undefined;
  const data = parseJsonColumn(row["data"]) as TData | undefined;
  const metadata = parseJsonColumn(row["metadata"]) as
    Readonly<Record<string, unknown>> | undefined;
  const permissions = parseJsonColumn(row["permissions"]) as readonly string[] | undefined;
  const roles = parseJsonColumn(row["roles"]) as readonly string[] | undefined;

  return Object.freeze({
    ...(absoluteExpiresAtMs !== undefined ? { absoluteExpiresAtMs } : {}),
    createdAtMs: Number(row["created_at_ms"]),
    ...(data !== undefined ? { data } : {}),
    expiresAtMs: Number(row["expires_at_ms"]),
    id: String(row["id"]),
    ...(metadata !== undefined ? { metadata: Object.freeze(metadata) } : {}),
    ...(permissions !== undefined ? { permissions: Object.freeze([...permissions]) } : {}),
    ...(roles !== undefined ? { roles: Object.freeze([...roles]) } : {}),
    updatedAtMs: Number(row["updated_at_ms"]),
    userId: String(row["user_id"]),
  });
}

export interface PostgresSessionStoreOptions {
  readonly clock?: (() => number) | undefined;
  readonly manager: PostgresStorageManager;
}

/**
 * PostgreSQL-backed {@link SessionStore} with parameterized queries, transactional
 * session rotation, user-session indexing, and expired-session cleanup.
 */
export class PostgresSessionStore<
  TData = Readonly<Record<string, unknown>>,
> implements SessionStore<TData> {
  readonly #manager: PostgresStorageManager;
  readonly #clock: () => number;
  readonly #table: string;

  constructor(options: PostgresSessionStoreOptions) {
    this.#manager = options.manager;
    this.#clock = options.clock ?? Date.now;
    this.#table = quoteTableName(options.manager.tablePrefix, "sessions");
  }

  async get(sessionKey: string): Promise<SessionRecord<TData> | undefined> {
    const res = await this.#manager.query(`SELECT * FROM ${this.#table} WHERE id = $1 LIMIT 1`, [
      sessionKey,
    ]);
    const row = res.rows[0];
    if (row === undefined) {
      return undefined;
    }
    const record = mapSessionRow<TData>(row);
    const now = this.#clock();
    if (
      now >= record.expiresAtMs ||
      (record.absoluteExpiresAtMs !== undefined && now >= record.absoluteExpiresAtMs)
    ) {
      await this.delete(sessionKey);
      return undefined;
    }
    return record;
  }

  async set(record: SessionRecord<TData>): Promise<void> {
    await this.#manager.query(
      `INSERT INTO ${this.#table} (
        id, user_id, created_at_ms, updated_at_ms, expires_at_ms,
        absolute_expires_at_ms, roles, permissions, data, metadata
      ) VALUES (
        $1, $2, $3, $4, $5,
        $6, $7::jsonb, $8::jsonb, $9::jsonb, $10::jsonb
      )
      ON CONFLICT (id) DO UPDATE SET
        user_id = EXCLUDED.user_id,
        updated_at_ms = EXCLUDED.updated_at_ms,
        expires_at_ms = EXCLUDED.expires_at_ms,
        absolute_expires_at_ms = EXCLUDED.absolute_expires_at_ms,
        roles = EXCLUDED.roles,
        permissions = EXCLUDED.permissions,
        data = EXCLUDED.data,
        metadata = EXCLUDED.metadata`,
      [
        record.id,
        record.userId,
        record.createdAtMs,
        record.updatedAtMs,
        record.expiresAtMs,
        record.absoluteExpiresAtMs ?? null,
        record.roles !== undefined ? JSON.stringify(record.roles) : null,
        record.permissions !== undefined ? JSON.stringify(record.permissions) : null,
        record.data !== undefined ? JSON.stringify(record.data) : null,
        record.metadata !== undefined ? JSON.stringify(record.metadata) : null,
      ],
    );
  }

  async touch(sessionKey: string, updatedAtMs: number, expiresAtMs: number): Promise<void> {
    await this.#manager.query(
      `UPDATE ${this.#table}
       SET updated_at_ms = $2,
           expires_at_ms = CASE
             WHEN absolute_expires_at_ms IS NOT NULL THEN LEAST($3::bigint, absolute_expires_at_ms)
             ELSE $3::bigint
           END
       WHERE id = $1`,
      [sessionKey, updatedAtMs, expiresAtMs],
    );
  }

  async rotate(oldSessionKey: string, nextRecord: SessionRecord<TData>): Promise<boolean> {
    return this.#manager.transaction(async (client) => {
      const deleted = await client.query(`DELETE FROM ${this.#table} WHERE id = $1 RETURNING id`, [
        oldSessionKey,
      ]);
      if (deleted.rows.length === 0) {
        return false;
      }

      await client.query(
        `INSERT INTO ${this.#table} (
          id, user_id, created_at_ms, updated_at_ms, expires_at_ms,
          absolute_expires_at_ms, roles, permissions, data, metadata
        ) VALUES (
          $1, $2, $3, $4, $5,
          $6, $7::jsonb, $8::jsonb, $9::jsonb, $10::jsonb
        )`,
        [
          nextRecord.id,
          nextRecord.userId,
          nextRecord.createdAtMs,
          nextRecord.updatedAtMs,
          nextRecord.expiresAtMs,
          nextRecord.absoluteExpiresAtMs ?? null,
          nextRecord.roles !== undefined ? JSON.stringify(nextRecord.roles) : null,
          nextRecord.permissions !== undefined ? JSON.stringify(nextRecord.permissions) : null,
          nextRecord.data !== undefined ? JSON.stringify(nextRecord.data) : null,
          nextRecord.metadata !== undefined ? JSON.stringify(nextRecord.metadata) : null,
        ],
      );

      return true;
    });
  }

  async delete(sessionKey: string): Promise<void> {
    await this.#manager.query(`DELETE FROM ${this.#table} WHERE id = $1`, [sessionKey]);
  }

  async deleteByUserId(userId: string): Promise<number> {
    const res = await this.#manager.query(`DELETE FROM ${this.#table} WHERE user_id = $1`, [
      userId,
    ]);
    return res.rowCount ?? 0;
  }

  async listByUserId(userId: string): Promise<readonly SessionRecord<TData>[]> {
    const now = this.#clock();
    const res = await this.#manager.query(
      `SELECT * FROM ${this.#table}
       WHERE user_id = $1
         AND expires_at_ms > $2
         AND (absolute_expires_at_ms IS NULL OR absolute_expires_at_ms > $2)
       ORDER BY created_at_ms DESC`,
      [userId, now],
    );
    return Object.freeze(res.rows.map((row) => mapSessionRow<TData>(row)));
  }

  async cleanupExpired(nowMs = this.#clock()): Promise<number> {
    const res = await this.#manager.query(
      `DELETE FROM ${this.#table}
       WHERE expires_at_ms <= $1
          OR (absolute_expires_at_ms IS NOT NULL AND absolute_expires_at_ms <= $1)`,
      [nowMs],
    );
    return res.rowCount ?? 0;
  }

  dispose(): Promise<void> {
    return this.#manager.close();
  }
}
