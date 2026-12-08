import { safeRedisJsonParse, safeRedisJsonStringify, type RedisManager } from "../client.js";

import type { SessionRecord, SessionStore } from "@rovixjs/auth-session";

export const REDIS_SESSION_ROTATE_LUA = `
-- KEYS[1] = oldSessionKey, KEYS[2] = nextSessionKey, KEYS[3] = nextUserSetKey
-- ARGV[1] = oldSessionId, ARGV[2] = nextRecordJson, ARGV[3] = nextTtlMs, ARGV[4] = nextSessionId, ARGV[5] = userSetPrefix
local oldRaw = redis.call("GET", KEYS[1])
if not oldRaw then
  return 0
end
local oldRec = cjson.decode(oldRaw)
redis.call("DEL", KEYS[1])
if oldRec.userId then
  redis.call("SREM", ARGV[5] .. oldRec.userId, ARGV[1])
end
local ttl = math.max(1, tonumber(ARGV[3]))
redis.call("SET", KEYS[2], ARGV[2], "PX", ttl)
redis.call("SADD", KEYS[3], ARGV[4])
redis.call("PEXPIRE", KEYS[3], ttl)
return 1
`.trim();

export const REDIS_SESSION_TOUCH_LUA = `
-- KEYS[1] = sessionKey, KEYS[2] = userSetKey
-- ARGV[1] = updatedAtMs, ARGV[2] = expiresAtMs, ARGV[3] = ttlMs
local raw = redis.call("GET", KEYS[1])
if not raw then
  return 0
end
local rec = cjson.decode(raw)
rec.updatedAtMs = tonumber(ARGV[1])
rec.expiresAtMs = tonumber(ARGV[2])
local ttl = math.max(1, tonumber(ARGV[3]))
redis.call("SET", KEYS[1], cjson.encode(rec), "PX", ttl)
redis.call("PEXPIRE", KEYS[2], ttl)
return 1
`.trim();

export interface RedisSessionStoreOptions {
  readonly clock?: (() => number) | undefined;
  readonly manager: RedisManager;
  readonly namespace?: string | undefined;
}

/**
 * Shared Redis-backed {@link SessionStore} supporting multi-instance session lookup,
 * atomic fixation-safe session rotation, atomic sliding-window touch, and user-wide
 * session destruction.
 */
export class RedisSessionStore<
  TData = Readonly<Record<string, unknown>>,
> implements SessionStore<TData> {
  readonly #manager: RedisManager;
  readonly #clock: () => number;
  readonly #ns: string;

  constructor(options: RedisSessionStoreOptions) {
    this.#manager = options.manager;
    this.#clock = options.clock ?? Date.now;
    this.#ns = options.namespace ?? "sess";
  }

  #sessionKey(sessionKey: string): string {
    return this.#manager.prefixKey(`${this.#ns}:${sessionKey}`);
  }

  #userSetPrefix(): string {
    return this.#manager.prefixKey(`${this.#ns}_usr:`);
  }

  #userSetKey(userId: string): string {
    return this.#manager.prefixKey(`${this.#ns}_usr:${userId}`);
  }

  #computeTtlMs(record: SessionRecord<TData>, nowMs: number): number {
    const effectiveExp =
      record.absoluteExpiresAtMs !== undefined
        ? Math.min(record.expiresAtMs, record.absoluteExpiresAtMs)
        : record.expiresAtMs;
    return Math.trunc(effectiveExp - nowMs);
  }

  async get(sessionKey: string): Promise<SessionRecord<TData> | undefined> {
    const raw = await this.#manager.exec("session.get", (client) =>
      client.get(this.#sessionKey(sessionKey)),
    );
    if (raw === null) {
      return undefined;
    }
    const record = safeRedisJsonParse(raw) as SessionRecord<TData>;
    const now = this.#clock();
    if (
      now >= record.expiresAtMs ||
      (record.absoluteExpiresAtMs !== undefined && now >= record.absoluteExpiresAtMs)
    ) {
      await this.delete(sessionKey);
      return undefined;
    }
    return Object.freeze(record);
  }

  async set(record: SessionRecord<TData>): Promise<void> {
    const now = this.#clock();
    const ttlMs = this.#computeTtlMs(record, now);
    if (ttlMs <= 0) {
      await this.delete(record.id);
      return;
    }

    const sKey = this.#sessionKey(record.id);
    const uKey = this.#userSetKey(record.userId);
    const encoded = safeRedisJsonStringify(record);

    await this.#manager.exec("session.set", async (client) => {
      await client.set(sKey, encoded, "PX", ttlMs);
      await client.sadd(uKey, record.id);
      await client.pexpire(uKey, ttlMs);
    });
  }

  async touch(sessionKey: string, updatedAtMs: number, expiresAtMs: number): Promise<void> {
    const now = this.#clock();
    const sKey = this.#sessionKey(sessionKey);
    const existing = await this.get(sessionKey);
    if (existing === undefined) {
      return;
    }

    const cappedExp =
      existing.absoluteExpiresAtMs !== undefined
        ? Math.min(expiresAtMs, existing.absoluteExpiresAtMs)
        : expiresAtMs;
    const ttlMs = Math.max(1, Math.trunc(cappedExp - now));
    const uKey = this.#userSetKey(existing.userId);

    await this.#manager.exec("session.touch", (client) =>
      client.eval(REDIS_SESSION_TOUCH_LUA, 2, sKey, uKey, updatedAtMs, cappedExp, ttlMs),
    );
  }

  async rotate(oldSessionKey: string, nextRecord: SessionRecord<TData>): Promise<boolean> {
    const now = this.#clock();
    const ttlMs = Math.max(1, this.#computeTtlMs(nextRecord, now));
    const oldKey = this.#sessionKey(oldSessionKey);
    const nextKey = this.#sessionKey(nextRecord.id);
    const nextUserKey = this.#userSetKey(nextRecord.userId);
    const encoded = safeRedisJsonStringify(nextRecord);

    const result = await this.#manager.exec("session.rotate", (client) =>
      client.eval(
        REDIS_SESSION_ROTATE_LUA,
        3,
        oldKey,
        nextKey,
        nextUserKey,
        oldSessionKey,
        encoded,
        ttlMs,
        nextRecord.id,
        this.#userSetPrefix(),
      ),
    );

    return Number(result) === 1;
  }

  async delete(sessionKey: string): Promise<void> {
    const sKey = this.#sessionKey(sessionKey);
    await this.#manager.exec("session.delete", async (client) => {
      const raw = await client.get(sKey);
      await client.del(sKey);
      if (raw !== null) {
        const record = safeRedisJsonParse(raw) as SessionRecord<TData>;
        await client.srem(this.#userSetKey(record.userId), sessionKey);
      }
    });
  }

  async deleteByUserId(userId: string): Promise<number> {
    const uKey = this.#userSetKey(userId);
    return this.#manager.exec("session.delete_by_user", async (client) => {
      const sessionIds = await client.smembers(uKey);
      if (sessionIds.length === 0) {
        await client.del(uKey);
        return 0;
      }
      const keys = sessionIds.map((id) => this.#sessionKey(id));
      const deletedCount = await client.del(...keys);
      await client.del(uKey);
      return deletedCount;
    });
  }

  async listByUserId(userId: string): Promise<readonly SessionRecord<TData>[]> {
    const uKey = this.#userSetKey(userId);
    const now = this.#clock();
    return this.#manager.exec("session.list_by_user", async (client) => {
      const sessionIds = await client.smembers(uKey);
      const active: SessionRecord<TData>[] = [];
      const staleIds: string[] = [];

      for (const id of sessionIds) {
        const raw = await client.get(this.#sessionKey(id));
        if (raw === null) {
          staleIds.push(id);
          continue;
        }
        const record = safeRedisJsonParse(raw) as SessionRecord<TData>;
        if (
          now >= record.expiresAtMs ||
          (record.absoluteExpiresAtMs !== undefined && now >= record.absoluteExpiresAtMs)
        ) {
          await client.del(this.#sessionKey(id));
          staleIds.push(id);
          continue;
        }
        active.push(Object.freeze(record));
      }

      if (staleIds.length > 0) {
        await client.srem(uKey, ...staleIds);
      }

      return Object.freeze(active);
    });
  }

  dispose(): Promise<void> {
    return this.#manager.close();
  }
}
