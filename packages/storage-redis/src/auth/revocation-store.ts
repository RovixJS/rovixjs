import { safeRedisJsonParse, safeRedisJsonStringify, type RedisManager } from "../client.js";

import type { RevocationStore } from "@rovixjs/auth";

export const REDIS_REVOKE_USER_MAX_LUA = `
-- KEYS[1] = userRevocationKey
-- ARGV[1] = revokedBeforeMs, ARGV[2] = reason, ARGV[3] = ttlMs (0 = no expire)
local candidate = tonumber(ARGV[1])
local raw = redis.call("GET", KEYS[1])
local effective = candidate
if raw then
  local existing = cjson.decode(raw)
  if existing.revokedBeforeMs and tonumber(existing.revokedBeforeMs) > effective then
    effective = tonumber(existing.revokedBeforeMs)
  end
end
local payload = cjson.encode({ revokedBeforeMs = effective, reason = ARGV[2] })
local ttl = tonumber(ARGV[3])
if ttl > 0 then
  redis.call("SET", KEYS[1], payload, "PX", ttl)
else
  redis.call("SET", KEYS[1], payload)
end
return effective
`.trim();

export interface RedisRevocationStoreOptions {
  readonly clock?: (() => number) | undefined;
  readonly defaultTokenTtlMs?: number | undefined;
  readonly manager: RedisManager;
  readonly namespace?: string | undefined;
  readonly userRevocationTtlMs?: number | undefined;
}

interface RevokedUserPayload {
  readonly reason?: string | undefined;
  readonly revokedBeforeMs: number;
}

/**
 * Shared Redis-backed {@link RevocationStore} supporting TTL-aware token revocation
 * and monotonic user-wide revocation timestamps across multiple application instances.
 */
export class RedisRevocationStore implements RevocationStore {
  readonly #manager: RedisManager;
  readonly #clock: () => number;
  readonly #ns: string;
  readonly #defaultTokenTtlMs: number | undefined;
  readonly #userRevocationTtlMs: number;

  constructor(options: RedisRevocationStoreOptions) {
    this.#manager = options.manager;
    this.#clock = options.clock ?? Date.now;
    this.#ns = options.namespace ?? "rev";
    this.#defaultTokenTtlMs = options.defaultTokenTtlMs;
    this.#userRevocationTtlMs =
      options.userRevocationTtlMs !== undefined && options.userRevocationTtlMs > 0
        ? Math.trunc(options.userRevocationTtlMs)
        : 0;
  }

  #tokenKey(tokenId: string): string {
    return this.#manager.prefixKey(`${this.#ns}:tok:${tokenId}`);
  }

  #userKey(userId: string): string {
    return this.#manager.prefixKey(`${this.#ns}:usr:${userId}`);
  }

  async revokeToken(tokenId: string, expiresAtMs?: number, reason?: string): Promise<void> {
    const now = this.#clock();
    let ttlMs: number | undefined;
    if (expiresAtMs !== undefined) {
      ttlMs = Math.trunc(expiresAtMs - now);
      if (ttlMs <= 0) {
        return;
      }
    } else if (this.#defaultTokenTtlMs !== undefined && this.#defaultTokenTtlMs > 0) {
      ttlMs = Math.trunc(this.#defaultTokenTtlMs);
    }

    const key = this.#tokenKey(tokenId);
    const payload = safeRedisJsonStringify({ reason, revokedAtMs: now });

    await this.#manager.exec("revocation.revoke_token", async (client) => {
      if (ttlMs !== undefined) {
        await client.set(key, payload, "PX", ttlMs);
      } else {
        await client.set(key, payload);
      }
    });
  }

  async isTokenRevoked(tokenId: string): Promise<boolean> {
    const key = this.#tokenKey(tokenId);
    const count = await this.#manager.exec("revocation.is_token_revoked", (client) =>
      client.exists(key),
    );
    return count > 0;
  }

  async revokeUser(userId: string, revokedBeforeMs?: number, reason?: string): Promise<void> {
    const timestamp = revokedBeforeMs ?? this.#clock();
    const key = this.#userKey(userId);
    await this.#manager.exec("revocation.revoke_user", (client) =>
      client.eval(
        REDIS_REVOKE_USER_MAX_LUA,
        1,
        key,
        timestamp,
        reason ?? "user_revoked",
        this.#userRevocationTtlMs,
      ),
    );
  }

  async getUserRevokedBefore(userId: string): Promise<number | undefined> {
    const raw = await this.#manager.exec("revocation.get_user", (client) =>
      client.get(this.#userKey(userId)),
    );
    if (raw === null) {
      return undefined;
    }
    const parsed = safeRedisJsonParse(raw) as RevokedUserPayload;
    return parsed.revokedBeforeMs;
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

  dispose(): Promise<void> {
    return this.#manager.close();
  }
}
