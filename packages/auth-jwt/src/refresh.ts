import { createHash, randomBytes, randomUUID } from "node:crypto";

import { AuthConfigurationError } from "@rovixjs/auth";

import { RefreshTokenError, RefreshTokenReuseError } from "./errors.js";
import { REFRESH_TOKEN_STORE_TOKEN } from "./tokens.js";

export type RefreshTokenStatus = "active" | "revoked" | "rotated";

export interface RefreshTokenRecord {
  readonly deviceId?: string | undefined;
  readonly expiresAtMs: number;
  readonly familyExpiresAtMs?: number | undefined;
  readonly familyId: string;
  readonly generation: number;
  readonly issuedAtMs: number;
  readonly metadata?: Readonly<Record<string, unknown>> | undefined;
  readonly parentTokenId?: string | undefined;
  readonly replacedByTokenId?: string | undefined;
  readonly revokedAtMs?: number | undefined;
  readonly revokedReason?: string | undefined;
  readonly rotatedAtMs?: number | undefined;
  readonly sessionId?: string | undefined;
  readonly status: RefreshTokenStatus;
  readonly tokenHash: string;
  readonly tokenId: string;
  readonly userId: string;
}

export interface RefreshTokenFamily {
  readonly createdAtMs: number;
  readonly deviceId?: string | undefined;
  readonly expiresAtMs?: number | undefined;
  readonly familyId: string;
  readonly revoked: boolean;
  readonly revokedAtMs?: number | undefined;
  readonly revokedReason?: string | undefined;
  readonly sessionId?: string | undefined;
  readonly userId: string;
}

export interface ConsumeAndRotateParams {
  readonly currentTokenHash: string;
  readonly nextRecord: RefreshTokenRecord;
  readonly nowMs: number;
}

export type ConsumeAndRotateResult =
  | {
      readonly current: RefreshTokenRecord;
      readonly previous: RefreshTokenRecord;
      readonly status: "rotated";
    }
  | { readonly status: "not_found" }
  | { readonly record: RefreshTokenRecord; readonly status: "expired" }
  | { readonly record: RefreshTokenRecord; readonly status: "revoked" }
  | {
      readonly familyRevoked: boolean;
      readonly record: RefreshTokenRecord;
      readonly status: "reuse_detected";
    };

/**
 * Database-independent storage contract for refresh-token rotation and family tracking.
 *
 * Production adapters MUST implement {@link consumeAndRotate} atomically
 * (e.g., via a SQL `UPDATE ... WHERE token_hash = $1 AND status = 'active' RETURNING *`
 * inside a transaction or an atomic Redis Lua script) so concurrent refresh
 * requests cannot create multiple active token descendants.
 */
export interface RefreshTokenStore {
  consumeAndRotate(
    params: ConsumeAndRotateParams,
  ): Promise<ConsumeAndRotateResult> | ConsumeAndRotateResult;
  createToken(record: RefreshTokenRecord): Promise<void> | void;
  dispose?(): Promise<void> | void;
  getFamily?(
    familyId: string,
  ): Promise<RefreshTokenFamily | undefined> | RefreshTokenFamily | undefined;
  getTokenByHash(
    tokenHash: string,
  ): Promise<RefreshTokenRecord | undefined> | RefreshTokenRecord | undefined;
  listUserFamilies?(
    userId: string,
  ): Promise<readonly RefreshTokenFamily[]> | readonly RefreshTokenFamily[];
  revokeFamily(familyId: string, nowMs: number, reason?: string): Promise<void> | void;
  revokeTokenByHash(tokenHash: string, nowMs: number, reason?: string): Promise<void> | void;
  revokeUser(userId: string, nowMs: number, reason?: string): Promise<number> | number;
}

export interface InMemoryRefreshTokenStoreOptions {
  readonly cleanupIntervalMs?: number | undefined;
  readonly clock?: (() => number) | undefined;
  readonly maxTokens?: number | undefined;
}

/**
 * Development and testing in-memory {@link RefreshTokenStore}.
 *
 * WARNING: Not suitable for multi-process or distributed production deployments.
 * State exists only in the current Node.js process memory.
 */
export class InMemoryRefreshTokenStore implements RefreshTokenStore {
  readonly #tokensByHash = new Map<string, RefreshTokenRecord>();
  readonly #hashesByFamily = new Map<string, Set<string>>();
  readonly #families = new Map<string, RefreshTokenFamily>();
  readonly #familiesByUser = new Map<string, Set<string>>();
  readonly #clock: () => number;
  readonly #maxTokens: number;
  readonly #cleanupTimer: NodeJS.Timeout | undefined;

  constructor(options: InMemoryRefreshTokenStoreOptions = {}) {
    this.#clock = options.clock ?? Date.now;
    this.#maxTokens = Math.max(1, Math.trunc(options.maxTokens ?? 50_000));
    const cleanupIntervalMs = options.cleanupIntervalMs ?? 60_000;

    if (cleanupIntervalMs > 0) {
      this.#cleanupTimer = setInterval(() => {
        this.sweep();
      }, cleanupIntervalMs);
      if (typeof this.#cleanupTimer.unref === "function") {
        this.#cleanupTimer.unref();
      }
    }
  }

  createToken(record: RefreshTokenRecord): void {
    if (this.#tokensByHash.size >= this.#maxTokens && !this.#tokensByHash.has(record.tokenHash)) {
      this.sweep();
      if (this.#tokensByHash.size >= this.#maxTokens) {
        const oldestKey = this.#tokensByHash.keys().next().value;
        if (oldestKey !== undefined) {
          this.#deleteTokenRecord(oldestKey);
        }
      }
    }

    const stored = Object.freeze({ ...record });
    this.#tokensByHash.set(stored.tokenHash, stored);

    let familyHashes = this.#hashesByFamily.get(stored.familyId);
    if (familyHashes === undefined) {
      familyHashes = new Set();
      this.#hashesByFamily.set(stored.familyId, familyHashes);
    }
    familyHashes.add(stored.tokenHash);

    if (!this.#families.has(stored.familyId)) {
      const family: RefreshTokenFamily = Object.freeze({
        createdAtMs: stored.issuedAtMs,
        ...(stored.deviceId !== undefined ? { deviceId: stored.deviceId } : {}),
        ...(stored.familyExpiresAtMs !== undefined
          ? { expiresAtMs: stored.familyExpiresAtMs }
          : {}),
        familyId: stored.familyId,
        revoked: false,
        ...(stored.sessionId !== undefined ? { sessionId: stored.sessionId } : {}),
        userId: stored.userId,
      });
      this.#families.set(stored.familyId, family);

      let userFamilies = this.#familiesByUser.get(stored.userId);
      if (userFamilies === undefined) {
        userFamilies = new Set();
        this.#familiesByUser.set(stored.userId, userFamilies);
      }
      userFamilies.add(stored.familyId);
    }
  }

  getTokenByHash(tokenHash: string): RefreshTokenRecord | undefined {
    return this.#tokensByHash.get(tokenHash);
  }

  getFamily(familyId: string): RefreshTokenFamily | undefined {
    return this.#families.get(familyId);
  }

  listUserFamilies(userId: string): readonly RefreshTokenFamily[] {
    const familyIds = this.#familiesByUser.get(userId);
    if (familyIds === undefined) {
      return Object.freeze([]);
    }
    const families: RefreshTokenFamily[] = [];
    for (const id of familyIds) {
      const fam = this.#families.get(id);
      if (fam !== undefined) {
        families.push(fam);
      }
    }
    return Object.freeze(families);
  }

  consumeAndRotate(params: ConsumeAndRotateParams): ConsumeAndRotateResult {
    const current = this.#tokensByHash.get(params.currentTokenHash);
    if (current === undefined) {
      return { status: "not_found" };
    }

    const family = this.#families.get(current.familyId);
    if (family?.revoked === true || current.status === "revoked") {
      return { record: current, status: "revoked" };
    }

    if (current.status === "rotated") {
      // Reuse / replay detected: immediately revoke entire family and all descendants
      this.revokeFamily(current.familyId, params.nowMs, "refresh_token_reuse_detected");
      return { familyRevoked: true, record: current, status: "reuse_detected" };
    }

    if (
      params.nowMs >= current.expiresAtMs ||
      (current.familyExpiresAtMs !== undefined && params.nowMs >= current.familyExpiresAtMs)
    ) {
      return { record: current, status: "expired" };
    }

    const updatedCurrent: RefreshTokenRecord = Object.freeze({
      ...current,
      replacedByTokenId: params.nextRecord.tokenId,
      rotatedAtMs: params.nowMs,
      status: "rotated",
    });
    this.#tokensByHash.set(current.tokenHash, updatedCurrent);

    this.createToken(params.nextRecord);

    return {
      current: Object.freeze({ ...params.nextRecord }),
      previous: updatedCurrent,
      status: "rotated",
    };
  }

  revokeTokenByHash(tokenHash: string, nowMs: number, reason = "revoked"): void {
    const existing = this.#tokensByHash.get(tokenHash);
    if (existing === undefined || existing.status === "revoked") {
      return;
    }
    this.#tokensByHash.set(
      tokenHash,
      Object.freeze({
        ...existing,
        revokedAtMs: nowMs,
        revokedReason: reason,
        status: "revoked",
      }),
    );
  }

  revokeFamily(familyId: string, nowMs: number, reason = "family_revoked"): void {
    const family = this.#families.get(familyId);
    if (family !== undefined && !family.revoked) {
      this.#families.set(
        familyId,
        Object.freeze({
          ...family,
          revoked: true,
          revokedAtMs: nowMs,
          revokedReason: reason,
        }),
      );
    }

    const hashes = this.#hashesByFamily.get(familyId);
    if (hashes !== undefined) {
      for (const hash of hashes) {
        this.revokeTokenByHash(hash, nowMs, reason);
      }
    }
  }

  revokeUser(userId: string, nowMs: number, reason = "user_revoked"): number {
    const familyIds = this.#familiesByUser.get(userId);
    if (familyIds === undefined) {
      return 0;
    }
    let count = 0;
    for (const familyId of familyIds) {
      const fam = this.#families.get(familyId);
      if (fam !== undefined && !fam.revoked) {
        count += 1;
      }
      this.revokeFamily(familyId, nowMs, reason);
    }
    return count;
  }

  sweep(): void {
    const now = this.#clock();
    for (const [hash, record] of this.#tokensByHash.entries()) {
      const familyExpired =
        record.familyExpiresAtMs !== undefined && now >= record.familyExpiresAtMs;
      // Keep rotated tokens until their expiration so reuse detection still catches replay
      if (now >= record.expiresAtMs || familyExpired) {
        this.#deleteTokenRecord(hash);
      }
    }
  }

  dispose(): void {
    if (this.#cleanupTimer !== undefined) {
      clearInterval(this.#cleanupTimer);
    }
    this.#tokensByHash.clear();
    this.#hashesByFamily.clear();
    this.#families.clear();
    this.#familiesByUser.clear();
  }

  #deleteTokenRecord(tokenHash: string): void {
    const existing = this.#tokensByHash.get(tokenHash);
    if (existing === undefined) {
      return;
    }
    this.#tokensByHash.delete(tokenHash);
    const familyHashes = this.#hashesByFamily.get(existing.familyId);
    if (familyHashes !== undefined) {
      familyHashes.delete(tokenHash);
      if (familyHashes.size === 0) {
        this.#hashesByFamily.delete(existing.familyId);
        this.#families.delete(existing.familyId);
        const userFamilies = this.#familiesByUser.get(existing.userId);
        userFamilies?.delete(existing.familyId);
        if (userFamilies?.size === 0) {
          this.#familiesByUser.delete(existing.userId);
        }
      }
    }
  }
}

export function hashRefreshToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

function generateOpaqueRefreshToken(prefix: string): string {
  return `${prefix}${randomBytes(32).toString("base64url")}`;
}

export interface RefreshTokenServiceOptions {
  readonly clock?: (() => number) | undefined;
  readonly familyTtlMs?: number | undefined;
  readonly store: RefreshTokenStore;
  readonly tokenPrefix?: string | undefined;
  readonly ttlMs?: number | undefined;
}

export interface IssueRefreshTokenInput {
  readonly deviceId?: string | undefined;
  readonly familyId?: string | undefined;
  readonly familyTtlMs?: number | undefined;
  readonly metadata?: Readonly<Record<string, unknown>> | undefined;
  readonly sessionId?: string | undefined;
  readonly ttlMs?: number | undefined;
  readonly userId: string;
}

export interface IssuedRefreshToken {
  readonly record: RefreshTokenRecord;
  readonly refreshToken: string;
}

export interface RotateRefreshTokenOptions {
  readonly deviceId?: string | undefined;
  readonly metadata?: Readonly<Record<string, unknown>> | undefined;
  readonly sessionId?: string | undefined;
  readonly ttlMs?: number | undefined;
}

export interface RotatedRefreshTokenResult {
  readonly previous: RefreshTokenRecord;
  readonly record: RefreshTokenRecord;
  readonly refreshToken: string;
}

const DEFAULT_REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

/**
 * Class-based refresh token manager with single-use rotation, family tracking,
 * reuse/replay detection, and revocation.
 */
export class RefreshTokenService {
  static readonly inject = [REFRESH_TOKEN_STORE_TOKEN] as const;
  readonly #clock: () => number;
  readonly #familyTtlMs: number | undefined;
  readonly #store: RefreshTokenStore;
  readonly #tokenPrefix: string;
  readonly #ttlMs: number;

  constructor(storeOrOptions: RefreshTokenStore | RefreshTokenServiceOptions) {
    const options: RefreshTokenServiceOptions =
      "consumeAndRotate" in storeOrOptions ? { store: storeOrOptions } : storeOrOptions;

    if (typeof options.store !== "object" || (options.store as unknown) === null) {
      throw new AuthConfigurationError(
        "ROVIX_AUTH_REFRESH_INVALID_CONFIG",
        "RefreshTokenService requires a RefreshTokenStore.",
      );
    }

    const ttlMs = options.ttlMs ?? DEFAULT_REFRESH_TTL_MS;
    if (!Number.isFinite(ttlMs) || ttlMs <= 0) {
      throw new AuthConfigurationError(
        "ROVIX_AUTH_REFRESH_INVALID_CONFIG",
        "Refresh token ttlMs must be a positive finite number.",
      );
    }
    if (
      options.familyTtlMs !== undefined &&
      (!Number.isFinite(options.familyTtlMs) || options.familyTtlMs <= 0)
    ) {
      throw new AuthConfigurationError(
        "ROVIX_AUTH_REFRESH_INVALID_CONFIG",
        "Refresh token familyTtlMs must be a positive finite number.",
      );
    }

    this.#store = options.store;
    this.#ttlMs = ttlMs;
    this.#familyTtlMs = options.familyTtlMs;
    this.#clock = options.clock ?? Date.now;
    this.#tokenPrefix = options.tokenPrefix ?? "rvx_rt_";
  }

  async issue(input: IssueRefreshTokenInput): Promise<IssuedRefreshToken> {
    if (typeof input.userId !== "string" || input.userId.trim().length === 0) {
      throw new AuthConfigurationError(
        "ROVIX_AUTH_REFRESH_INVALID_USER",
        "Refresh token userId must be a non-empty string.",
      );
    }

    const nowMs = this.#clock();
    const ttlMs = input.ttlMs ?? this.#ttlMs;
    const familyTtlMs = input.familyTtlMs ?? this.#familyTtlMs;
    const familyExpiresAtMs = familyTtlMs !== undefined ? nowMs + familyTtlMs : undefined;
    const rawExpiresAt = nowMs + ttlMs;
    const expiresAtMs =
      familyExpiresAtMs !== undefined ? Math.min(rawExpiresAt, familyExpiresAtMs) : rawExpiresAt;

    const refreshToken = generateOpaqueRefreshToken(this.#tokenPrefix);
    const tokenHash = hashRefreshToken(refreshToken);
    const record: RefreshTokenRecord = Object.freeze({
      ...(input.deviceId !== undefined ? { deviceId: input.deviceId } : {}),
      expiresAtMs,
      ...(familyExpiresAtMs !== undefined ? { familyExpiresAtMs } : {}),
      familyId: input.familyId ?? randomUUID(),
      generation: 1,
      issuedAtMs: nowMs,
      ...(input.metadata !== undefined ? { metadata: Object.freeze({ ...input.metadata }) } : {}),
      ...(input.sessionId !== undefined ? { sessionId: input.sessionId } : {}),
      status: "active",
      tokenHash,
      tokenId: randomUUID(),
      userId: input.userId,
    });

    await this.#store.createToken(record);
    return Object.freeze({ record, refreshToken });
  }

  async verify(refreshToken: string): Promise<RefreshTokenRecord> {
    if (typeof refreshToken !== "string" || refreshToken.trim().length < 16) {
      throw new RefreshTokenError("Malformed refresh token.", {
        code: "ROVIX_AUTH_REFRESH_MALFORMED",
      });
    }

    const tokenHash = hashRefreshToken(refreshToken);
    const record = await this.#store.getTokenByHash(tokenHash);
    if (record === undefined) {
      throw new RefreshTokenError("Invalid refresh token.", {
        code: "ROVIX_AUTH_REFRESH_INVALID",
      });
    }

    const nowMs = this.#clock();
    if (record.status === "rotated") {
      await this.#store.revokeFamily(record.familyId, nowMs, "refresh_token_reuse_detected");
      throw new RefreshTokenReuseError();
    }

    if (record.status === "revoked") {
      throw new RefreshTokenError("Refresh token has been revoked.", {
        code: "ROVIX_AUTH_REFRESH_REVOKED",
      });
    }

    const family =
      this.#store.getFamily !== undefined
        ? await this.#store.getFamily(record.familyId)
        : undefined;
    if (family?.revoked === true) {
      throw new RefreshTokenError("Refresh token family has been revoked.", {
        code: "ROVIX_AUTH_REFRESH_REVOKED",
      });
    }

    if (
      nowMs >= record.expiresAtMs ||
      (record.familyExpiresAtMs !== undefined && nowMs >= record.familyExpiresAtMs)
    ) {
      throw new RefreshTokenError("Refresh token has expired.", {
        code: "ROVIX_AUTH_REFRESH_EXPIRED",
      });
    }

    return record;
  }

  async rotate(
    refreshToken: string,
    options: RotateRefreshTokenOptions = {},
  ): Promise<RotatedRefreshTokenResult> {
    if (typeof refreshToken !== "string" || refreshToken.trim().length < 16) {
      throw new RefreshTokenError("Malformed refresh token.", {
        code: "ROVIX_AUTH_REFRESH_MALFORMED",
      });
    }

    const currentTokenHash = hashRefreshToken(refreshToken);
    const existing = await this.#store.getTokenByHash(currentTokenHash);
    if (existing === undefined) {
      throw new RefreshTokenError("Invalid refresh token.", {
        code: "ROVIX_AUTH_REFRESH_INVALID",
      });
    }

    const nowMs = this.#clock();
    const ttlMs = options.ttlMs ?? this.#ttlMs;
    const rawExpiresAt = nowMs + ttlMs;
    const expiresAtMs =
      existing.familyExpiresAtMs !== undefined
        ? Math.min(rawExpiresAt, existing.familyExpiresAtMs)
        : rawExpiresAt;

    const nextRefreshToken = generateOpaqueRefreshToken(this.#tokenPrefix);
    const nextRecord: RefreshTokenRecord = Object.freeze({
      ...(options.deviceId !== undefined
        ? { deviceId: options.deviceId }
        : existing.deviceId !== undefined
          ? { deviceId: existing.deviceId }
          : {}),
      expiresAtMs,
      ...(existing.familyExpiresAtMs !== undefined
        ? { familyExpiresAtMs: existing.familyExpiresAtMs }
        : {}),
      familyId: existing.familyId,
      generation: existing.generation + 1,
      issuedAtMs: nowMs,
      ...(options.metadata !== undefined
        ? { metadata: Object.freeze({ ...options.metadata }) }
        : existing.metadata !== undefined
          ? { metadata: existing.metadata }
          : {}),
      parentTokenId: existing.tokenId,
      ...(options.sessionId !== undefined
        ? { sessionId: options.sessionId }
        : existing.sessionId !== undefined
          ? { sessionId: existing.sessionId }
          : {}),
      status: "active",
      tokenHash: hashRefreshToken(nextRefreshToken),
      tokenId: randomUUID(),
      userId: existing.userId,
    });

    const result = await this.#store.consumeAndRotate({
      currentTokenHash,
      nextRecord,
      nowMs,
    });

    if (result.status === "rotated") {
      return Object.freeze({
        previous: result.previous,
        record: result.current,
        refreshToken: nextRefreshToken,
      });
    }

    if (result.status === "reuse_detected") {
      if (!result.familyRevoked) {
        await this.#store.revokeFamily(
          result.record.familyId,
          nowMs,
          "refresh_token_reuse_detected",
        );
      }
      throw new RefreshTokenReuseError();
    }

    if (result.status === "expired") {
      throw new RefreshTokenError("Refresh token has expired.", {
        code: "ROVIX_AUTH_REFRESH_EXPIRED",
      });
    }

    if (result.status === "revoked") {
      throw new RefreshTokenError("Refresh token has been revoked.", {
        code: "ROVIX_AUTH_REFRESH_REVOKED",
      });
    }

    throw new RefreshTokenError("Invalid refresh token.", {
      code: "ROVIX_AUTH_REFRESH_INVALID",
    });
  }

  async revoke(refreshToken: string, reason = "revoked", revokeEntireFamily = true): Promise<void> {
    if (typeof refreshToken !== "string" || refreshToken.trim().length < 16) {
      return;
    }
    const tokenHash = hashRefreshToken(refreshToken);
    const existing = await this.#store.getTokenByHash(tokenHash);
    if (existing === undefined) {
      return;
    }
    const nowMs = this.#clock();
    if (revokeEntireFamily) {
      await this.#store.revokeFamily(existing.familyId, nowMs, reason);
    } else {
      await this.#store.revokeTokenByHash(tokenHash, nowMs, reason);
    }
  }

  async revokeFamily(familyId: string, reason = "family_revoked"): Promise<void> {
    await this.#store.revokeFamily(familyId, this.#clock(), reason);
  }

  async revokeAllForUser(userId: string, reason = "user_revoked"): Promise<number> {
    return this.#store.revokeUser(userId, this.#clock(), reason);
  }
}

export function createRefreshTokenManager(
  options: RefreshTokenServiceOptions,
): RefreshTokenService {
  return new RefreshTokenService(options);
}
