import { createHash, randomBytes } from "node:crypto";

import { AuthConfigurationError, type RevocationStore } from "@rovixjs/auth";
import {
  resolveAuthCookieOptions,
  serializeCookie,
  serializeDeletedCookie,
  type AuthCookieOptions,
  type CookieSerializeOptions,
} from "@rovixjs/http";

import { SessionError } from "./errors.js";
import { SESSION_STORE_TOKEN } from "./tokens.js";

import type { SessionRecord, SessionStore } from "./store.js";

export interface SessionServiceOptions<TData = Readonly<Record<string, unknown>>> {
  readonly clock?: (() => number) | undefined;
  readonly cookie?: AuthCookieOptions | undefined;
  readonly cookieName?: string | undefined;
  readonly hashSessionId?: boolean | undefined;
  readonly maxLifetimeMs?: number | undefined;
  readonly revocationStore?: RevocationStore | undefined;
  readonly sliding?: boolean | undefined;
  readonly store: SessionStore<TData>;
  readonly ttlMs?: number | undefined;
}

export interface CreateSessionInput<TData = Readonly<Record<string, unknown>>> {
  readonly data?: TData | undefined;
  readonly maxLifetimeMs?: number | undefined;
  readonly metadata?: Readonly<Record<string, unknown>> | undefined;
  readonly permissions?: readonly string[] | undefined;
  readonly roles?: readonly string[] | undefined;
  readonly ttlMs?: number | undefined;
  readonly userId: string;
}

export interface UpdateSessionInput<TData = Readonly<Record<string, unknown>>> {
  readonly data?: TData | undefined;
  readonly metadata?: Readonly<Record<string, unknown>> | undefined;
  readonly permissions?: readonly string[] | undefined;
  readonly roles?: readonly string[] | undefined;
}

export interface ActiveSession<TData = Readonly<Record<string, unknown>>> {
  readonly record: SessionRecord<TData>;
  readonly sessionId: string;
  readonly setCookieHeader: string;
}

const DEFAULT_SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const DEFAULT_SESSION_MAX_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const DEFAULT_COOKIE_NAME = "rvx_session";

function generateSessionId(): string {
  return randomBytes(32).toString("base64url");
}

export function hashSessionId(sessionId: string): string {
  return createHash("sha256").update(sessionId, "utf8").digest("hex");
}

function isPlausibleSessionId(sessionId: unknown): sessionId is string {
  return (
    typeof sessionId === "string" &&
    sessionId.length >= 22 &&
    sessionId.length <= 256 &&
    /^[A-Za-z0-9_-]+$/.test(sessionId)
  );
}

/**
 * Class-based session lifecycle manager supporting secure 256-bit session IDs,
 * hashed storage keys, idle + absolute timeouts, sliding renewal, fixation-safe
 * regeneration/rotation, and logout-all-devices.
 */
export class SessionService<TData = Readonly<Record<string, unknown>>> {
  static readonly inject = [SESSION_STORE_TOKEN] as const;
  readonly #clock: () => number;
  readonly #cookieName: string;
  readonly #cookieOptions: CookieSerializeOptions;
  readonly #hashIds: boolean;
  readonly #maxLifetimeMs: number;
  readonly #revocationStore: RevocationStore | undefined;
  readonly #sliding: boolean;
  readonly #store: SessionStore<TData>;
  readonly #ttlMs: number;

  constructor(storeOrOptions: SessionStore<TData> | SessionServiceOptions<TData>) {
    const options: SessionServiceOptions<TData> =
      "get" in storeOrOptions && "set" in storeOrOptions && "delete" in storeOrOptions
        ? { store: storeOrOptions }
        : storeOrOptions;

    if (typeof options.store !== "object" || (options.store as unknown) === null) {
      throw new AuthConfigurationError(
        "ROVIX_AUTH_SESSION_INVALID_CONFIG",
        "SessionService requires a SessionStore.",
      );
    }

    const ttlMs = options.ttlMs ?? DEFAULT_SESSION_TTL_MS;
    if (!Number.isFinite(ttlMs) || ttlMs <= 0) {
      throw new AuthConfigurationError(
        "ROVIX_AUTH_SESSION_INVALID_CONFIG",
        "Session ttlMs must be a positive finite number.",
      );
    }

    const maxLifetimeMs = options.maxLifetimeMs ?? DEFAULT_SESSION_MAX_LIFETIME_MS;
    if (!Number.isFinite(maxLifetimeMs) || maxLifetimeMs < ttlMs) {
      throw new AuthConfigurationError(
        "ROVIX_AUTH_SESSION_INVALID_CONFIG",
        "Session maxLifetimeMs must be a finite number >= ttlMs.",
      );
    }

    const cookieName = options.cookieName ?? DEFAULT_COOKIE_NAME;
    if (typeof cookieName !== "string" || cookieName.trim().length === 0) {
      throw new AuthConfigurationError(
        "ROVIX_AUTH_SESSION_INVALID_CONFIG",
        "Session cookieName must be a non-empty string.",
      );
    }

    try {
      this.#cookieOptions = resolveAuthCookieOptions(options.cookie);
    } catch (cause) {
      throw new AuthConfigurationError(
        "ROVIX_AUTH_SESSION_INSECURE_COOKIE",
        cause instanceof Error ? cause.message : "Invalid session cookie configuration.",
        cause,
      );
    }

    this.#store = options.store;
    this.#ttlMs = ttlMs;
    this.#maxLifetimeMs = maxLifetimeMs;
    this.#cookieName = cookieName;
    this.#hashIds = options.hashSessionId ?? true;
    this.#sliding = options.sliding ?? false;
    this.#clock = options.clock ?? Date.now;
    this.#revocationStore = options.revocationStore;
  }

  get cookieName(): string {
    return this.#cookieName;
  }

  get cookieOptions(): CookieSerializeOptions {
    return this.#cookieOptions;
  }

  #toStorageKey(sessionId: string): string {
    return this.#hashIds ? hashSessionId(sessionId) : sessionId;
  }

  serializeSessionCookie(sessionId: string, expiresAtMs?: number): string {
    const maxAgeSec =
      expiresAtMs !== undefined
        ? Math.max(0, Math.floor((expiresAtMs - this.#clock()) / 1000))
        : Math.floor(this.#ttlMs / 1000);
    return serializeCookie(this.#cookieName, sessionId, {
      ...this.#cookieOptions,
      maxAge: this.#cookieOptions.maxAge ?? maxAgeSec,
    });
  }

  serializeLogoutCookie(): string {
    return serializeDeletedCookie(this.#cookieName, this.#cookieOptions);
  }

  async createSession(input: CreateSessionInput<TData>): Promise<ActiveSession<TData>> {
    if (typeof input.userId !== "string" || input.userId.trim().length === 0) {
      throw new AuthConfigurationError(
        "ROVIX_AUTH_SESSION_INVALID_USER",
        "Session userId must be a non-empty string.",
      );
    }

    const nowMs = this.#clock();
    const ttlMs = input.ttlMs ?? this.#ttlMs;
    const maxLifetimeMs = input.maxLifetimeMs ?? this.#maxLifetimeMs;
    const absoluteExpiresAtMs = nowMs + maxLifetimeMs;
    const expiresAtMs = Math.min(nowMs + ttlMs, absoluteExpiresAtMs);
    const sessionId = generateSessionId();
    const storageKey = this.#toStorageKey(sessionId);

    const record: SessionRecord<TData> = Object.freeze({
      absoluteExpiresAtMs,
      createdAtMs: nowMs,
      ...(input.data !== undefined ? { data: input.data } : {}),
      expiresAtMs,
      id: storageKey,
      ...(input.metadata !== undefined ? { metadata: Object.freeze({ ...input.metadata }) } : {}),
      ...(input.permissions !== undefined
        ? { permissions: Object.freeze([...input.permissions]) }
        : {}),
      ...(input.roles !== undefined ? { roles: Object.freeze([...input.roles]) } : {}),
      updatedAtMs: nowMs,
      userId: input.userId,
    });

    await this.#store.set(record);

    return Object.freeze({
      record,
      sessionId,
      setCookieHeader: this.serializeSessionCookie(sessionId, expiresAtMs),
    });
  }

  async getSession(
    sessionId: string,
  ): Promise<{ readonly refreshed: boolean; readonly session: ActiveSession<TData> } | undefined> {
    if (!isPlausibleSessionId(sessionId)) {
      return undefined;
    }

    const storageKey = this.#toStorageKey(sessionId);
    const record = await this.#store.get(storageKey);
    if (record === undefined) {
      return undefined;
    }

    const nowMs = this.#clock();
    if (
      nowMs >= record.expiresAtMs ||
      (record.absoluteExpiresAtMs !== undefined && nowMs >= record.absoluteExpiresAtMs)
    ) {
      await this.#store.delete(storageKey);
      return undefined;
    }

    if (
      this.#revocationStore !== undefined &&
      (await this.#revocationStore.isUserRevoked(record.userId, record.createdAtMs))
    ) {
      await this.#store.delete(storageKey);
      return undefined;
    }

    let currentRecord = record;
    let refreshed = false;

    if (this.#sliding) {
      const nextIdleExp = nowMs + this.#ttlMs;
      const nextExpiresAtMs =
        record.absoluteExpiresAtMs !== undefined
          ? Math.min(nextIdleExp, record.absoluteExpiresAtMs)
          : nextIdleExp;

      if (nextExpiresAtMs > record.expiresAtMs) {
        if (this.#store.touch !== undefined) {
          await this.#store.touch(storageKey, nowMs, nextExpiresAtMs);
        } else {
          await this.#store.set(
            Object.freeze({
              ...record,
              expiresAtMs: nextExpiresAtMs,
              updatedAtMs: nowMs,
            }),
          );
        }
        currentRecord = Object.freeze({
          ...record,
          expiresAtMs: nextExpiresAtMs,
          updatedAtMs: nowMs,
        });
        refreshed = true;
      }
    }

    return Object.freeze({
      refreshed,
      session: Object.freeze({
        record: currentRecord,
        sessionId,
        setCookieHeader: this.serializeSessionCookie(sessionId, currentRecord.expiresAtMs),
      }),
    });
  }

  async requireSession(sessionId: string): Promise<ActiveSession<TData>> {
    const result = await this.getSession(sessionId);
    if (result === undefined) {
      throw new SessionError("Invalid or expired session.", {
        code: "ROVIX_AUTH_SESSION_INVALID",
      });
    }
    return result.session;
  }

  /**
   * Rotate / regenerate the session ID (e.g., on login or privilege elevation)
   * to prevent session fixation attacks, invalidating the old session identifier.
   */
  async regenerateSession(
    oldSessionId: string,
    updates: UpdateSessionInput<TData> = {},
  ): Promise<ActiveSession<TData>> {
    const active = await this.requireSession(oldSessionId);
    const oldKey = this.#toStorageKey(oldSessionId);
    const newSessionId = generateSessionId();
    const newKey = this.#toStorageKey(newSessionId);
    const nowMs = this.#clock();
    const nextIdleExp = nowMs + this.#ttlMs;
    const expiresAtMs =
      active.record.absoluteExpiresAtMs !== undefined
        ? Math.min(nextIdleExp, active.record.absoluteExpiresAtMs)
        : nextIdleExp;

    const nextRecord: SessionRecord<TData> = Object.freeze({
      ...(active.record.absoluteExpiresAtMs !== undefined
        ? { absoluteExpiresAtMs: active.record.absoluteExpiresAtMs }
        : {}),
      createdAtMs: active.record.createdAtMs,
      ...(updates.data !== undefined
        ? { data: updates.data }
        : active.record.data !== undefined
          ? { data: active.record.data }
          : {}),
      expiresAtMs,
      id: newKey,
      ...(updates.metadata !== undefined
        ? { metadata: Object.freeze({ ...updates.metadata }) }
        : active.record.metadata !== undefined
          ? { metadata: active.record.metadata }
          : {}),
      ...(updates.permissions !== undefined
        ? { permissions: Object.freeze([...updates.permissions]) }
        : active.record.permissions !== undefined
          ? { permissions: active.record.permissions }
          : {}),
      ...(updates.roles !== undefined
        ? { roles: Object.freeze([...updates.roles]) }
        : active.record.roles !== undefined
          ? { roles: active.record.roles }
          : {}),
      updatedAtMs: nowMs,
      userId: active.record.userId,
    });

    if (this.#store.rotate !== undefined) {
      const rotated = await this.#store.rotate(oldKey, nextRecord);
      if (!rotated) {
        throw new SessionError("Session could not be rotated because it no longer exists.", {
          code: "ROVIX_AUTH_SESSION_INVALID",
        });
      }
    } else {
      await this.#store.delete(oldKey);
      await this.#store.set(nextRecord);
    }

    return Object.freeze({
      record: nextRecord,
      sessionId: newSessionId,
      setCookieHeader: this.serializeSessionCookie(newSessionId, expiresAtMs),
    });
  }

  async rotateSession(
    oldSessionId: string,
    updates: UpdateSessionInput<TData> = {},
  ): Promise<ActiveSession<TData>> {
    return this.regenerateSession(oldSessionId, updates);
  }

  async updateSession(
    sessionId: string,
    updates: UpdateSessionInput<TData>,
  ): Promise<ActiveSession<TData>> {
    const active = await this.requireSession(sessionId);
    const nowMs = this.#clock();
    const updated: SessionRecord<TData> = Object.freeze({
      ...active.record,
      ...(updates.data !== undefined ? { data: updates.data } : {}),
      ...(updates.metadata !== undefined
        ? { metadata: Object.freeze({ ...updates.metadata }) }
        : {}),
      ...(updates.permissions !== undefined
        ? { permissions: Object.freeze([...updates.permissions]) }
        : {}),
      ...(updates.roles !== undefined ? { roles: Object.freeze([...updates.roles]) } : {}),
      updatedAtMs: nowMs,
    });

    await this.#store.set(updated);

    return Object.freeze({
      record: updated,
      sessionId,
      setCookieHeader: this.serializeSessionCookie(sessionId, updated.expiresAtMs),
    });
  }

  async destroySession(sessionId: string): Promise<string> {
    if (isPlausibleSessionId(sessionId)) {
      await this.#store.delete(this.#toStorageKey(sessionId));
    }
    return this.serializeLogoutCookie();
  }

  async destroyAllUserSessions(userId: string): Promise<number> {
    let deletedCount = 0;
    if (this.#store.deleteByUserId !== undefined) {
      deletedCount = await this.#store.deleteByUserId(userId);
    } else if (this.#revocationStore === undefined) {
      throw new AuthConfigurationError(
        "ROVIX_AUTH_SESSION_STORE_CAPABILITY_MISSING",
        "Configured SessionStore does not implement deleteByUserId() and no RevocationStore is configured for logout-all-devices.",
      );
    }

    if (this.#revocationStore !== undefined) {
      await this.#revocationStore.revokeUser(userId, this.#clock(), "logout_all_devices");
    }

    return deletedCount;
  }

  async listUserSessions(userId: string): Promise<readonly SessionRecord<TData>[]> {
    if (this.#store.listByUserId === undefined) {
      throw new AuthConfigurationError(
        "ROVIX_AUTH_SESSION_STORE_CAPABILITY_MISSING",
        "Configured SessionStore does not implement listByUserId().",
      );
    }
    return this.#store.listByUserId(userId);
  }
}

export function createSessionManager<TData = Readonly<Record<string, unknown>>>(
  options: SessionServiceOptions<TData>,
): SessionService<TData> {
  return new SessionService(options);
}
