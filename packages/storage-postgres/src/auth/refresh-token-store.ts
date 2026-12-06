import { quoteTableName } from "../schema.js";

import type { PostgresStorageManager } from "../client.js";
import type { PostgresQueryable } from "../contracts.js";
import type {
  ConsumeAndRotateParams,
  ConsumeAndRotateResult,
  RefreshTokenFamily,
  RefreshTokenRecord,
  RefreshTokenStatus,
  RefreshTokenStore,
} from "@rovixjs/auth-jwt";

function toOptString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function toOptNumber(value: unknown): number | undefined {
  if (value === null || value === undefined) {
    return undefined;
  }
  const num = Number(value);
  return Number.isFinite(num) ? num : undefined;
}

function toOptRecord(value: unknown): Readonly<Record<string, unknown>> | undefined {
  if (value === null || value === undefined) {
    return undefined;
  }
  if (typeof value === "string") {
    const parsed = JSON.parse(value) as Record<string, unknown>;
    return Object.freeze(parsed);
  }
  if (typeof value === "object") {
    return Object.freeze({ ...(value as Record<string, unknown>) });
  }
  return undefined;
}

function mapTokenRow(row: Record<string, unknown>): RefreshTokenRecord {
  const deviceId = toOptString(row["device_id"]);
  const familyExpiresAtMs = toOptNumber(row["family_expires_at_ms"]);
  const metadata = toOptRecord(row["metadata"]);
  const parentTokenId = toOptString(row["parent_token_id"]);
  const replacedByTokenId = toOptString(row["replaced_by_token_id"]);
  const revokedAtMs = toOptNumber(row["revoked_at_ms"]);
  const revokedReason = toOptString(row["revoked_reason"]);
  const rotatedAtMs = toOptNumber(row["rotated_at_ms"]);
  const sessionId = toOptString(row["session_id"]);

  return Object.freeze({
    ...(deviceId !== undefined ? { deviceId } : {}),
    expiresAtMs: Number(row["expires_at_ms"]),
    ...(familyExpiresAtMs !== undefined ? { familyExpiresAtMs } : {}),
    familyId: String(row["family_id"]),
    generation: Number(row["generation"]),
    issuedAtMs: Number(row["issued_at_ms"]),
    ...(metadata !== undefined ? { metadata } : {}),
    ...(parentTokenId !== undefined ? { parentTokenId } : {}),
    ...(replacedByTokenId !== undefined ? { replacedByTokenId } : {}),
    ...(revokedAtMs !== undefined ? { revokedAtMs } : {}),
    ...(revokedReason !== undefined ? { revokedReason } : {}),
    ...(rotatedAtMs !== undefined ? { rotatedAtMs } : {}),
    ...(sessionId !== undefined ? { sessionId } : {}),
    status: String(row["status"]) as RefreshTokenStatus,
    tokenHash: String(row["token_hash"]),
    tokenId: String(row["token_id"]),
    userId: String(row["user_id"]),
  });
}

function mapFamilyRow(row: Record<string, unknown>): RefreshTokenFamily {
  const deviceId = toOptString(row["device_id"]);
  const expiresAtMs = toOptNumber(row["expires_at_ms"]);
  const revokedAtMs = toOptNumber(row["revoked_at_ms"]);
  const revokedReason = toOptString(row["revoked_reason"]);
  const sessionId = toOptString(row["session_id"]);

  return Object.freeze({
    createdAtMs: Number(row["created_at_ms"]),
    ...(deviceId !== undefined ? { deviceId } : {}),
    ...(expiresAtMs !== undefined ? { expiresAtMs } : {}),
    familyId: String(row["family_id"]),
    revoked: Boolean(row["revoked"]),
    ...(revokedAtMs !== undefined ? { revokedAtMs } : {}),
    ...(revokedReason !== undefined ? { revokedReason } : {}),
    ...(sessionId !== undefined ? { sessionId } : {}),
    userId: String(row["user_id"]),
  });
}

export interface PostgresRefreshTokenStoreOptions {
  readonly manager: PostgresStorageManager;
}

/**
 * PostgreSQL-backed {@link RefreshTokenStore} implementing atomic single-use rotation
 * and transaction-safe replay/reuse detection via row-level `FOR UPDATE` locking.
 */
export class PostgresRefreshTokenStore implements RefreshTokenStore {
  readonly #manager: PostgresStorageManager;
  readonly #familiesTable: string;
  readonly #tokensTable: string;

  constructor(options: PostgresRefreshTokenStoreOptions) {
    this.#manager = options.manager;
    this.#familiesTable = quoteTableName(options.manager.tablePrefix, "refresh_token_families");
    this.#tokensTable = quoteTableName(options.manager.tablePrefix, "refresh_tokens");
  }

  async createToken(record: RefreshTokenRecord): Promise<void> {
    await this.#manager.transaction(async (client) => {
      await client.query(
        `INSERT INTO ${this.#familiesTable} (
          family_id, user_id, device_id, session_id, created_at_ms, expires_at_ms, revoked
        ) VALUES ($1, $2, $3, $4, $5, $6, FALSE)
        ON CONFLICT (family_id) DO NOTHING`,
        [
          record.familyId,
          record.userId,
          record.deviceId ?? null,
          record.sessionId ?? null,
          record.issuedAtMs,
          record.familyExpiresAtMs ?? null,
        ],
      );

      await this.#insertToken(client, record);
    });
  }

  async getTokenByHash(tokenHash: string): Promise<RefreshTokenRecord | undefined> {
    const res = await this.#manager.query(
      `SELECT * FROM ${this.#tokensTable} WHERE token_hash = $1 LIMIT 1`,
      [tokenHash],
    );
    const row = res.rows[0];
    return row !== undefined ? mapTokenRow(row) : undefined;
  }

  async getFamily(familyId: string): Promise<RefreshTokenFamily | undefined> {
    const res = await this.#manager.query(
      `SELECT * FROM ${this.#familiesTable} WHERE family_id = $1 LIMIT 1`,
      [familyId],
    );
    const row = res.rows[0];
    return row !== undefined ? mapFamilyRow(row) : undefined;
  }

  async listUserFamilies(userId: string): Promise<readonly RefreshTokenFamily[]> {
    const res = await this.#manager.query(
      `SELECT * FROM ${this.#familiesTable} WHERE user_id = $1 ORDER BY created_at_ms DESC`,
      [userId],
    );
    return Object.freeze(res.rows.map((row) => mapFamilyRow(row)));
  }

  async consumeAndRotate(params: ConsumeAndRotateParams): Promise<ConsumeAndRotateResult> {
    return this.#manager.transaction(async (client) => {
      const tokenRes = await client.query(
        `SELECT * FROM ${this.#tokensTable} WHERE token_hash = $1 FOR UPDATE`,
        [params.currentTokenHash],
      );
      const currRow = tokenRes.rows[0];
      if (currRow === undefined) {
        return { status: "not_found" };
      }

      const current = mapTokenRow(currRow);

      const famRes = await client.query(
        `SELECT * FROM ${this.#familiesTable} WHERE family_id = $1 FOR UPDATE`,
        [current.familyId],
      );
      const famRow = famRes.rows[0];
      const family = famRow !== undefined ? mapFamilyRow(famRow) : undefined;

      if (family?.revoked === true || current.status === "revoked") {
        return { record: current, status: "revoked" };
      }

      if (current.status === "rotated") {
        await this.#revokeFamilyInTx(
          client,
          current.familyId,
          params.nowMs,
          "refresh_token_reuse_detected",
        );
        return { familyRevoked: true, record: current, status: "reuse_detected" };
      }

      if (
        params.nowMs >= current.expiresAtMs ||
        (current.familyExpiresAtMs !== undefined && params.nowMs >= current.familyExpiresAtMs)
      ) {
        return { record: current, status: "expired" };
      }

      const updateRes = await client.query(
        `UPDATE ${this.#tokensTable}
         SET status = 'rotated',
             replaced_by_token_id = $2,
             rotated_at_ms = $3
         WHERE token_hash = $1 AND status = 'active'
         RETURNING *`,
        [current.tokenHash, params.nextRecord.tokenId, params.nowMs],
      );

      const updatedRow = updateRes.rows[0];
      if (updatedRow === undefined) {
        return { record: current, status: "revoked" };
      }

      await this.#insertToken(client, params.nextRecord);

      return {
        current: Object.freeze({ ...params.nextRecord }),
        previous: mapTokenRow(updatedRow),
        status: "rotated",
      };
    });
  }

  async revokeTokenByHash(tokenHash: string, nowMs: number, reason = "revoked"): Promise<void> {
    await this.#manager.query(
      `UPDATE ${this.#tokensTable}
       SET status = 'revoked',
           revoked_at_ms = $2,
           revoked_reason = $3
       WHERE token_hash = $1 AND status <> 'revoked'`,
      [tokenHash, nowMs, reason],
    );
  }

  async revokeFamily(familyId: string, nowMs: number, reason = "family_revoked"): Promise<void> {
    await this.#manager.transaction(async (client) => {
      await this.#revokeFamilyInTx(client, familyId, nowMs, reason);
    });
  }

  async revokeUser(userId: string, nowMs: number, reason = "user_revoked"): Promise<number> {
    return this.#manager.transaction(async (client) => {
      const famUpdate = await client.query(
        `UPDATE ${this.#familiesTable}
         SET revoked = TRUE,
             revoked_at_ms = $2,
             revoked_reason = $3
         WHERE user_id = $1 AND revoked = FALSE
         RETURNING family_id`,
        [userId, nowMs, reason],
      );

      await client.query(
        `UPDATE ${this.#tokensTable}
         SET status = 'revoked',
             revoked_at_ms = $2,
             revoked_reason = $3
         WHERE user_id = $1 AND status <> 'revoked'`,
        [userId, nowMs, reason],
      );

      return famUpdate.rowCount ?? famUpdate.rows.length;
    });
  }

  async cleanupExpired(nowMs = Date.now()): Promise<number> {
    return this.#manager.transaction(async (client) => {
      const tokRes = await client.query(
        `DELETE FROM ${this.#tokensTable}
         WHERE expires_at_ms <= $1
            OR (family_expires_at_ms IS NOT NULL AND family_expires_at_ms <= $1)`,
        [nowMs],
      );
      await client.query(
        `DELETE FROM ${this.#familiesTable} f
         WHERE (f.expires_at_ms IS NOT NULL AND f.expires_at_ms <= $1)
           AND NOT EXISTS (
             SELECT 1 FROM ${this.#tokensTable} t WHERE t.family_id = f.family_id
           )`,
        [nowMs],
      );
      return tokRes.rowCount ?? 0;
    });
  }

  dispose(): Promise<void> {
    return this.#manager.close();
  }

  async #insertToken(client: PostgresQueryable, record: RefreshTokenRecord): Promise<void> {
    await client.query(
      `INSERT INTO ${this.#tokensTable} (
        token_hash, token_id, family_id, user_id, generation, status,
        issued_at_ms, expires_at_ms, family_expires_at_ms, parent_token_id,
        replaced_by_token_id, rotated_at_ms, revoked_at_ms, revoked_reason,
        device_id, session_id, metadata
      ) VALUES (
        $1, $2, $3, $4, $5, $6,
        $7, $8, $9, $10,
        $11, $12, $13, $14,
        $15, $16, $17::jsonb
      )`,
      [
        record.tokenHash,
        record.tokenId,
        record.familyId,
        record.userId,
        record.generation,
        record.status,
        record.issuedAtMs,
        record.expiresAtMs,
        record.familyExpiresAtMs ?? null,
        record.parentTokenId ?? null,
        record.replacedByTokenId ?? null,
        record.rotatedAtMs ?? null,
        record.revokedAtMs ?? null,
        record.revokedReason ?? null,
        record.deviceId ?? null,
        record.sessionId ?? null,
        record.metadata !== undefined ? JSON.stringify(record.metadata) : null,
      ],
    );
  }

  async #revokeFamilyInTx(
    client: PostgresQueryable,
    familyId: string,
    nowMs: number,
    reason: string,
  ): Promise<void> {
    await client.query(
      `UPDATE ${this.#familiesTable}
       SET revoked = TRUE,
           revoked_at_ms = COALESCE(revoked_at_ms, $2),
           revoked_reason = COALESCE(revoked_reason, $3)
       WHERE family_id = $1 AND revoked = FALSE`,
      [familyId, nowMs, reason],
    );
    await client.query(
      `UPDATE ${this.#tokensTable}
       SET status = 'revoked',
           revoked_at_ms = $2,
           revoked_reason = $3
       WHERE family_id = $1 AND status <> 'revoked'`,
      [familyId, nowMs, reason],
    );
  }
}
