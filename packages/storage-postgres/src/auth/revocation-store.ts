import { quoteTableName } from "../schema.js";

import type { PostgresStorageManager } from "../client.js";
import type { RevocationStore } from "@rovixjs/auth";

export interface PostgresRevocationStoreOptions {
  readonly clock?: (() => number) | undefined;
  readonly manager: PostgresStorageManager;
}

/**
 * PostgreSQL-backed {@link RevocationStore} with monotonic user-wide revocation
 * (`GREATEST`) and TTL-aware token revocation cleanup.
 */
export class PostgresRevocationStore implements RevocationStore {
  readonly #manager: PostgresStorageManager;
  readonly #clock: () => number;
  readonly #tokensTable: string;
  readonly #usersTable: string;

  constructor(options: PostgresRevocationStoreOptions) {
    this.#manager = options.manager;
    this.#clock = options.clock ?? Date.now;
    this.#tokensTable = quoteTableName(options.manager.tablePrefix, "revoked_tokens");
    this.#usersTable = quoteTableName(options.manager.tablePrefix, "revoked_users");
  }

  async revokeToken(tokenId: string, expiresAtMs?: number, reason?: string): Promise<void> {
    const now = this.#clock();
    if (expiresAtMs !== undefined && now >= expiresAtMs) {
      return;
    }

    await this.#manager.query(
      `INSERT INTO ${this.#tokensTable} (token_id, revoked_at_ms, expires_at_ms, reason)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (token_id) DO UPDATE SET
         revoked_at_ms = EXCLUDED.revoked_at_ms,
         expires_at_ms = COALESCE(EXCLUDED.expires_at_ms, ${this.#tokensTable}.expires_at_ms),
         reason = COALESCE(EXCLUDED.reason, ${this.#tokensTable}.reason)`,
      [tokenId, now, expiresAtMs ?? null, reason ?? null],
    );
  }

  async isTokenRevoked(tokenId: string): Promise<boolean> {
    const now = this.#clock();
    const res = await this.#manager.query(
      `SELECT expires_at_ms FROM ${this.#tokensTable} WHERE token_id = $1 LIMIT 1`,
      [tokenId],
    );
    const row = res.rows[0];
    if (row === undefined) {
      return false;
    }
    const exp =
      row["expires_at_ms"] !== null && row["expires_at_ms"] !== undefined
        ? Number(row["expires_at_ms"])
        : undefined;
    if (exp !== undefined && now >= exp) {
      await this.#manager.query(`DELETE FROM ${this.#tokensTable} WHERE token_id = $1`, [tokenId]);
      return false;
    }
    return true;
  }

  async revokeUser(userId: string, revokedBeforeMs?: number, reason?: string): Promise<void> {
    const timestamp = revokedBeforeMs ?? this.#clock();
    await this.#manager.query(
      `INSERT INTO ${this.#usersTable} (user_id, revoked_before_ms, reason)
       VALUES ($1, $2, $3)
       ON CONFLICT (user_id) DO UPDATE SET
         revoked_before_ms = GREATEST(${this.#usersTable}.revoked_before_ms, EXCLUDED.revoked_before_ms),
         reason = COALESCE(EXCLUDED.reason, ${this.#usersTable}.reason)`,
      [userId, timestamp, reason ?? null],
    );
  }

  async getUserRevokedBefore(userId: string): Promise<number | undefined> {
    const res = await this.#manager.query(
      `SELECT revoked_before_ms FROM ${this.#usersTable} WHERE user_id = $1 LIMIT 1`,
      [userId],
    );
    const row = res.rows[0];
    if (row === undefined || row["revoked_before_ms"] === undefined) {
      return undefined;
    }
    return Number(row["revoked_before_ms"]);
  }

  async isUserRevoked(userId: string, issuedAtMs?: number): Promise<boolean> {
    const revokedBefore = await this.getUserRevokedBefore(userId);
    if (revokedBefore === undefined) {
      return false;
    }
    if (issuedAtMs === undefined) {
      return true;
    }
    return issuedAtMs <= revokedBefore;
  }

  async cleanupExpired(nowMs = this.#clock()): Promise<number> {
    const res = await this.#manager.query(
      `DELETE FROM ${this.#tokensTable}
       WHERE expires_at_ms IS NOT NULL AND expires_at_ms <= $1`,
      [nowMs],
    );
    return res.rowCount ?? 0;
  }

  dispose(): Promise<void> {
    return this.#manager.close();
  }
}
