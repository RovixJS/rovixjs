import { safeRedisJsonParse, safeRedisJsonStringify, type RedisManager } from "../client.js";

import type {
  ConsumeAndRotateParams,
  ConsumeAndRotateResult,
  RefreshTokenFamily,
  RefreshTokenRecord,
  RefreshTokenStore,
} from "@rovixjs/auth-jwt";

const DEFAULT_MAX_FAMILY_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export const REDIS_REFRESH_CONSUME_AND_ROTATE_LUA = `
-- KEYS[1] = currTokKey, KEYS[2] = famKey, KEYS[3] = famTokSetKey, KEYS[4] = nextTokKey, KEYS[5] = usrFamSetKey
-- ARGV[1] = nowMs, ARGV[2] = nextRecordJson, ARGV[3] = nextTtlMs, ARGV[4] = nextTokenId, ARGV[5] = nextTokenHash, ARGV[6] = famTtlMs, ARGV[7] = tokenKeyPrefix
local currRaw = redis.call("GET", KEYS[1])
if not currRaw then
  return { "not_found" }
end

local curr = cjson.decode(currRaw)
local famRaw = redis.call("GET", KEYS[2])
local fam = nil
if famRaw then
  fam = cjson.decode(famRaw)
end

if (fam and fam.revoked == true) or curr.status == "revoked" then
  return { "revoked", currRaw }
end

local nowMs = tonumber(ARGV[1])
if curr.status == "rotated" then
  if not fam then
    fam = {
      createdAtMs = curr.issuedAtMs,
      familyId = curr.familyId,
      revoked = true,
      revokedAtMs = nowMs,
      revokedReason = "refresh_token_reuse_detected",
      userId = curr.userId
    }
  else
    fam.revoked = true
    fam.revokedAtMs = nowMs
    fam.revokedReason = "refresh_token_reuse_detected"
  end
  local famTtl = tonumber(ARGV[6])
  if famTtl > 0 then
    redis.call("SET", KEYS[2], cjson.encode(fam), "PX", famTtl)
  else
    redis.call("SET", KEYS[2], cjson.encode(fam))
  end

  local hashes = redis.call("SMEMBERS", KEYS[3])
  for _, h in ipairs(hashes) do
    local tKey = ARGV[7] .. h
    local tRaw = redis.call("GET", tKey)
    if tRaw then
      local tRec = cjson.decode(tRaw)
      if tRec.status ~= "revoked" then
        tRec.status = "revoked"
        tRec.revokedAtMs = nowMs
        tRec.revokedReason = "refresh_token_reuse_detected"
        local remTtl = redis.call("PTTL", tKey)
        if remTtl > 0 then
          redis.call("SET", tKey, cjson.encode(tRec), "PX", remTtl)
        else
          redis.call("SET", tKey, cjson.encode(tRec))
        end
      end
    end
  end
  return { "reuse_detected", currRaw }
end

if nowMs >= tonumber(curr.expiresAtMs) or (curr.familyExpiresAtMs ~= nil and nowMs >= tonumber(curr.familyExpiresAtMs)) then
  return { "expired", currRaw }
end

curr.status = "rotated"
curr.replacedByTokenId = ARGV[4]
curr.rotatedAtMs = nowMs
local updatedCurrJson = cjson.encode(curr)
local currPttl = redis.call("PTTL", KEYS[1])
if currPttl > 0 then
  redis.call("SET", KEYS[1], updatedCurrJson, "PX", currPttl)
else
  redis.call("SET", KEYS[1], updatedCurrJson, "PX", math.max(1, tonumber(ARGV[3])))
end

local nextTtl = math.max(1, tonumber(ARGV[3]))
redis.call("SET", KEYS[4], ARGV[2], "PX", nextTtl)
redis.call("SADD", KEYS[3], ARGV[5])
redis.call("SADD", KEYS[5], curr.familyId)

local famTtl = tonumber(ARGV[6])
if famTtl > 0 then
  redis.call("PEXPIRE", KEYS[3], famTtl)
  redis.call("PEXPIRE", KEYS[2], famTtl)
  redis.call("PEXPIRE", KEYS[5], famTtl)
end

return { "rotated", updatedCurrJson, ARGV[2] }
`.trim();

export const REDIS_REFRESH_REVOKE_FAMILY_LUA = `
-- KEYS[1] = famKey, KEYS[2] = famTokSetKey
-- ARGV[1] = familyId, ARGV[2] = nowMs, ARGV[3] = reason, ARGV[4] = tokenKeyPrefix
local nowMs = tonumber(ARGV[2])
local famRaw = redis.call("GET", KEYS[1])
if famRaw then
  local fam = cjson.decode(famRaw)
  if fam.revoked ~= true then
    fam.revoked = true
    fam.revokedAtMs = nowMs
    fam.revokedReason = ARGV[3]
    local remFamTtl = redis.call("PTTL", KEYS[1])
    if remFamTtl > 0 then
      redis.call("SET", KEYS[1], cjson.encode(fam), "PX", remFamTtl)
    else
      redis.call("SET", KEYS[1], cjson.encode(fam))
    end
  end
end

local hashes = redis.call("SMEMBERS", KEYS[2])
for _, h in ipairs(hashes) do
  local tKey = ARGV[4] .. h
  local tRaw = redis.call("GET", tKey)
  if tRaw then
    local tRec = cjson.decode(tRaw)
    if tRec.status ~= "revoked" then
      tRec.status = "revoked"
      tRec.revokedAtMs = nowMs
      tRec.revokedReason = ARGV[3]
      local remTtl = redis.call("PTTL", tKey)
      if remTtl > 0 then
        redis.call("SET", tKey, cjson.encode(tRec), "PX", remTtl)
      else
        redis.call("SET", tKey, cjson.encode(tRec))
      end
    end
  end
end
return 1
`.trim();

export interface RedisRefreshTokenStoreOptions {
  readonly clock?: (() => number) | undefined;
  readonly defaultFamilyTtlMs?: number | undefined;
  readonly manager: RedisManager;
  readonly namespace?: string | undefined;
}

/**
 * Atomic, multi-instance Redis {@link RefreshTokenStore} implementing Phase 14
 * single-use token rotation, family tracking, and atomic replay/reuse revocation via Lua.
 */
export class RedisRefreshTokenStore implements RefreshTokenStore {
  readonly #manager: RedisManager;
  readonly #clock: () => number;
  readonly #defaultFamilyTtlMs: number;
  readonly #ns: string;

  constructor(options: RedisRefreshTokenStoreOptions) {
    this.#manager = options.manager;
    this.#clock = options.clock ?? Date.now;
    this.#defaultFamilyTtlMs = Math.max(
      1000,
      Math.trunc(options.defaultFamilyTtlMs ?? DEFAULT_MAX_FAMILY_TTL_MS),
    );
    this.#ns = options.namespace ?? "rt";
  }

  #tokenPrefix(): string {
    return this.#manager.prefixKey(`${this.#ns}:tok:`);
  }

  #tokenKey(tokenHash: string): string {
    return this.#manager.prefixKey(`${this.#ns}:tok:${tokenHash}`);
  }

  #familyKey(familyId: string): string {
    return this.#manager.prefixKey(`${this.#ns}:fam:${familyId}`);
  }

  #familyTokensKey(familyId: string): string {
    return this.#manager.prefixKey(`${this.#ns}:ftok:${familyId}`);
  }

  #userFamiliesKey(userId: string): string {
    return this.#manager.prefixKey(`${this.#ns}:ufam:${userId}`);
  }

  #computeTtlMs(expiresAtMs: number, familyExpiresAtMs: number | undefined, nowMs: number): number {
    const effective =
      familyExpiresAtMs !== undefined ? Math.min(expiresAtMs, familyExpiresAtMs) : expiresAtMs;
    return Math.max(1, Math.trunc(effective - nowMs));
  }

  async createToken(record: RefreshTokenRecord): Promise<void> {
    const nowMs = this.#clock();
    const tokenTtlMs = this.#computeTtlMs(record.expiresAtMs, record.familyExpiresAtMs, nowMs);
    const familyTtlMs =
      record.familyExpiresAtMs !== undefined
        ? Math.max(tokenTtlMs, Math.trunc(record.familyExpiresAtMs - nowMs))
        : Math.max(tokenTtlMs, this.#defaultFamilyTtlMs);

    const tokKey = this.#tokenKey(record.tokenHash);
    const famKey = this.#familyKey(record.familyId);
    const famTokKey = this.#familyTokensKey(record.familyId);
    const usrFamKey = this.#userFamiliesKey(record.userId);
    const tokenJson = safeRedisJsonStringify(record);

    await this.#manager.exec("rt.create", async (client) => {
      await client.set(tokKey, tokenJson, "PX", tokenTtlMs);
      await client.sadd(famTokKey, record.tokenHash);
      await client.pexpire(famTokKey, familyTtlMs);
      await client.sadd(usrFamKey, record.familyId);
      await client.pexpire(usrFamKey, familyTtlMs);

      const existingFam = await client.get(famKey);
      if (existingFam === null) {
        const family: RefreshTokenFamily = {
          createdAtMs: record.issuedAtMs,
          ...(record.deviceId !== undefined ? { deviceId: record.deviceId } : {}),
          ...(record.familyExpiresAtMs !== undefined
            ? { expiresAtMs: record.familyExpiresAtMs }
            : {}),
          familyId: record.familyId,
          revoked: false,
          ...(record.sessionId !== undefined ? { sessionId: record.sessionId } : {}),
          userId: record.userId,
        };
        await client.set(famKey, safeRedisJsonStringify(family), "PX", familyTtlMs);
      }
    });
  }

  async getTokenByHash(tokenHash: string): Promise<RefreshTokenRecord | undefined> {
    const raw = await this.#manager.exec("rt.get_token", (client) =>
      client.get(this.#tokenKey(tokenHash)),
    );
    if (raw === null) {
      return undefined;
    }
    return Object.freeze(safeRedisJsonParse(raw) as RefreshTokenRecord);
  }

  async getFamily(familyId: string): Promise<RefreshTokenFamily | undefined> {
    const raw = await this.#manager.exec("rt.get_family", (client) =>
      client.get(this.#familyKey(familyId)),
    );
    if (raw === null) {
      return undefined;
    }
    return Object.freeze(safeRedisJsonParse(raw) as RefreshTokenFamily);
  }

  async listUserFamilies(userId: string): Promise<readonly RefreshTokenFamily[]> {
    const usrFamKey = this.#userFamiliesKey(userId);
    return this.#manager.exec("rt.list_user_families", async (client) => {
      const familyIds = await client.smembers(usrFamKey);
      const result: RefreshTokenFamily[] = [];
      const staleIds: string[] = [];

      for (const famId of familyIds) {
        const raw = await client.get(this.#familyKey(famId));
        if (raw === null) {
          staleIds.push(famId);
        } else {
          result.push(Object.freeze(safeRedisJsonParse(raw) as RefreshTokenFamily));
        }
      }

      if (staleIds.length > 0) {
        await client.srem(usrFamKey, ...staleIds);
      }

      return Object.freeze(result);
    });
  }

  async consumeAndRotate(params: ConsumeAndRotateParams): Promise<ConsumeAndRotateResult> {
    const currKey = this.#tokenKey(params.currentTokenHash);
    const nextRecord = params.nextRecord;
    const famKey = this.#familyKey(nextRecord.familyId);
    const famTokKey = this.#familyTokensKey(nextRecord.familyId);
    const nextKey = this.#tokenKey(nextRecord.tokenHash);
    const usrFamKey = this.#userFamiliesKey(nextRecord.userId);

    const nextTtlMs = this.#computeTtlMs(
      nextRecord.expiresAtMs,
      nextRecord.familyExpiresAtMs,
      params.nowMs,
    );
    const famTtlMs =
      nextRecord.familyExpiresAtMs !== undefined
        ? Math.max(nextTtlMs, Math.trunc(nextRecord.familyExpiresAtMs - params.nowMs))
        : Math.max(nextTtlMs, this.#defaultFamilyTtlMs);
    const nextJson = safeRedisJsonStringify(nextRecord);

    const raw = await this.#manager.exec("rt.consume_and_rotate", (client) =>
      client.eval(
        REDIS_REFRESH_CONSUME_AND_ROTATE_LUA,
        5,
        currKey,
        famKey,
        famTokKey,
        nextKey,
        usrFamKey,
        params.nowMs,
        nextJson,
        nextTtlMs,
        nextRecord.tokenId,
        nextRecord.tokenHash,
        famTtlMs,
        this.#tokenPrefix(),
      ),
    );

    if (!Array.isArray(raw) || raw.length === 0) {
      throw new Error("Redis refresh consumeAndRotate script returned unexpected response.");
    }

    const status = String(raw[0]);
    if (status === "not_found") {
      return { status: "not_found" };
    }
    if (status === "revoked") {
      const record = Object.freeze(safeRedisJsonParse(String(raw[1])) as RefreshTokenRecord);
      return { record, status: "revoked" };
    }
    if (status === "reuse_detected") {
      const record = Object.freeze(safeRedisJsonParse(String(raw[1])) as RefreshTokenRecord);
      return { familyRevoked: true, record, status: "reuse_detected" };
    }
    if (status === "expired") {
      const record = Object.freeze(safeRedisJsonParse(String(raw[1])) as RefreshTokenRecord);
      return { record, status: "expired" };
    }
    if (status === "rotated") {
      const previous = Object.freeze(safeRedisJsonParse(String(raw[1])) as RefreshTokenRecord);
      const current = Object.freeze(safeRedisJsonParse(String(raw[2])) as RefreshTokenRecord);
      return { current, previous, status: "rotated" };
    }

    throw new Error(`Unexpected consumeAndRotate status "${status}" from Redis.`);
  }

  async revokeTokenByHash(tokenHash: string, nowMs: number, reason = "revoked"): Promise<void> {
    const key = this.#tokenKey(tokenHash);
    await this.#manager.exec("rt.revoke_token", async (client) => {
      const raw = await client.get(key);
      if (raw === null) {
        return;
      }
      const existing = safeRedisJsonParse(raw) as RefreshTokenRecord;
      if (existing.status === "revoked") {
        return;
      }
      const updated: RefreshTokenRecord = {
        ...existing,
        revokedAtMs: nowMs,
        revokedReason: reason,
        status: "revoked",
      };
      const ttl = await client.pttl(key);
      if (ttl > 0) {
        await client.set(key, safeRedisJsonStringify(updated), "PX", ttl);
      } else {
        await client.set(key, safeRedisJsonStringify(updated));
      }
    });
  }

  async revokeFamily(familyId: string, nowMs: number, reason = "family_revoked"): Promise<void> {
    await this.#manager.exec("rt.revoke_family", (client) =>
      client.eval(
        REDIS_REFRESH_REVOKE_FAMILY_LUA,
        2,
        this.#familyKey(familyId),
        this.#familyTokensKey(familyId),
        familyId,
        nowMs,
        reason,
        this.#tokenPrefix(),
      ),
    );
  }

  async revokeUser(userId: string, nowMs: number, reason = "user_revoked"): Promise<number> {
    const families = await this.listUserFamilies(userId);
    let activeCount = 0;
    for (const fam of families) {
      if (!fam.revoked) {
        activeCount += 1;
      }
      await this.revokeFamily(fam.familyId, nowMs, reason);
    }
    return activeCount;
  }

  dispose(): Promise<void> {
    return this.#manager.close();
  }
}
