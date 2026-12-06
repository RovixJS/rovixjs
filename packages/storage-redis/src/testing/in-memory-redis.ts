import type { RedisCommandClient } from "../contracts.js";

interface StoredStringEntry {
  expiresAtMs: number | undefined;
  value: string;
}

interface StoredSetEntry {
  expiresAtMs: number | undefined;
  members: Set<string>;
}

export interface InMemoryRedisServerOptions {
  readonly clock?: (() => number) | undefined;
}

/**
 * Deterministic single-process Redis test server for unit tests and CI integration
 * fixtures without an external Redis daemon.
 *
 * WARNING: For testing and local simulation ONLY. Never use in production;
 * state exists only in process memory.
 */
export class InMemoryRedisServer {
  readonly #strings = new Map<string, StoredStringEntry>();
  readonly #sets = new Map<string, StoredSetEntry>();
  readonly #clock: () => number;

  constructor(options: InMemoryRedisServerOptions = {}) {
    this.#clock = options.clock ?? Date.now;
  }

  createClient(options: { readonly initialStatus?: string | undefined } = {}): InMemoryRedisClient {
    return new InMemoryRedisClient(this, options.initialStatus ?? "ready");
  }

  clear(): void {
    this.#strings.clear();
    this.#sets.clear();
  }

  #isExpired(expiresAtMs: number | undefined): boolean {
    return expiresAtMs !== undefined && this.#clock() >= expiresAtMs;
  }

  #getStringEntry(key: string): StoredStringEntry | undefined {
    const entry = this.#strings.get(key);
    if (entry === undefined) {
      return undefined;
    }
    if (this.#isExpired(entry.expiresAtMs)) {
      this.#strings.delete(key);
      return undefined;
    }
    return entry;
  }

  #getSetEntry(key: string): StoredSetEntry | undefined {
    const entry = this.#sets.get(key);
    if (entry === undefined) {
      return undefined;
    }
    if (this.#isExpired(entry.expiresAtMs)) {
      this.#sets.delete(key);
      return undefined;
    }
    return entry;
  }

  get(key: string): string | null {
    return this.#getStringEntry(key)?.value ?? null;
  }

  set(key: string, value: string, ...args: (string | number)[]): string | null {
    let px: number | undefined;
    let nx = false;
    let xx = false;
    for (let i = 0; i < args.length; i += 1) {
      const token = String(args[i]).toUpperCase();
      if (token === "PX") {
        px = Number(args[i + 1]);
        i += 1;
      } else if (token === "EX") {
        px = Number(args[i + 1]) * 1000;
        i += 1;
      } else if (token === "NX") {
        nx = true;
      } else if (token === "XX") {
        xx = true;
      }
    }

    const exists = this.#getStringEntry(key) !== undefined;
    if (nx && exists) {
      return null;
    }
    if (xx && !exists) {
      return null;
    }

    this.#sets.delete(key);
    this.#strings.set(key, {
      expiresAtMs: px !== undefined ? this.#clock() + Math.max(1, Math.trunc(px)) : undefined,
      value,
    });
    return "OK";
  }

  del(...keys: string[]): number {
    let removed = 0;
    for (const key of keys) {
      if (this.#getStringEntry(key) !== undefined) {
        this.#strings.delete(key);
        removed += 1;
      } else if (this.#getSetEntry(key) !== undefined) {
        this.#sets.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  exists(...keys: string[]): number {
    let count = 0;
    for (const key of keys) {
      if (this.#getStringEntry(key) !== undefined || this.#getSetEntry(key) !== undefined) {
        count += 1;
      }
    }
    return count;
  }

  incr(key: string): number {
    const existing = this.#getStringEntry(key);
    const current = existing !== undefined ? Number(existing.value) : 0;
    const next = current + 1;
    this.#strings.set(key, {
      expiresAtMs: existing?.expiresAtMs,
      value: String(next),
    });
    return next;
  }

  pexpire(key: string, ttlMs: number): number {
    const exp = this.#clock() + Math.max(1, Math.trunc(ttlMs));
    const str = this.#getStringEntry(key);
    if (str !== undefined) {
      str.expiresAtMs = exp;
      return 1;
    }
    const setEntry = this.#getSetEntry(key);
    if (setEntry !== undefined) {
      setEntry.expiresAtMs = exp;
      return 1;
    }
    return 0;
  }

  pttl(key: string): number {
    const str = this.#getStringEntry(key);
    if (str !== undefined) {
      if (str.expiresAtMs === undefined) {
        return -1;
      }
      return Math.max(0, str.expiresAtMs - this.#clock());
    }
    const setEntry = this.#getSetEntry(key);
    if (setEntry !== undefined) {
      if (setEntry.expiresAtMs === undefined) {
        return -1;
      }
      return Math.max(0, setEntry.expiresAtMs - this.#clock());
    }
    return -2;
  }

  sadd(key: string, ...members: string[]): number {
    let setEntry = this.#getSetEntry(key);
    if (setEntry === undefined) {
      setEntry = { expiresAtMs: undefined, members: new Set() };
      this.#sets.set(key, setEntry);
    }
    let added = 0;
    for (const member of members) {
      if (!setEntry.members.has(member)) {
        setEntry.members.add(member);
        added += 1;
      }
    }
    return added;
  }

  srem(key: string, ...members: string[]): number {
    const setEntry = this.#getSetEntry(key);
    if (setEntry === undefined) {
      return 0;
    }
    let removed = 0;
    for (const member of members) {
      if (setEntry.members.delete(member)) {
        removed += 1;
      }
    }
    return removed;
  }

  smembers(key: string): string[] {
    const setEntry = this.#getSetEntry(key);
    return setEntry !== undefined ? [...setEntry.members] : [];
  }

  scan(_cursor: string | number, ...args: (string | number)[]): [string, string[]] {
    let pattern = "*";
    for (let i = 0; i < args.length; i += 2) {
      if (String(args[i]).toUpperCase() === "MATCH" && args[i + 1] !== undefined) {
        pattern = String(args[i + 1]);
      }
    }
    const regex = new RegExp(
      `^${pattern
        .replace(/[.+^${}()|[\]\\]/g, "\\$&")
        .replace(/\*/g, ".*")
        .replace(/\?/g, ".")}$`,
    );
    const matched: string[] = [];
    for (const key of [...this.#strings.keys()]) {
      if (this.#getStringEntry(key) !== undefined && regex.test(key)) {
        matched.push(key);
      }
    }
    return ["0", matched];
  }

  eval(script: string, numKeys: number, ...args: (string | number)[]): unknown {
    const keys = args.slice(0, numKeys).map((k) => String(k));
    const argv = args.slice(numKeys).map((a) => String(a));

    // 1. Fixed-window rate limit Lua
    if (script.includes('redis.call("INCR"') && script.includes("PTTL")) {
      const key = keys[0] ?? "";
      const windowMs = Number(argv[0] ?? 1000);
      const current = this.incr(key);
      if (current === 1) {
        this.pexpire(key, windowMs);
      }
      let ttl = this.pttl(key);
      if (ttl < 0) {
        this.pexpire(key, windowMs);
        ttl = windowMs;
      }
      return [current, ttl];
    }

    // 2. Compare-and-set Lua
    if (script.includes("__ROVIX_ABSENT__")) {
      const key = keys[0] ?? "";
      const expected = argv[0] ?? "";
      const nextVal = argv[1] ?? "";
      const ttlMs = Number(argv[2] ?? 0);
      const current = this.get(key);
      if (expected === "__ROVIX_ABSENT__") {
        if (current !== null) {
          return 0;
        }
      } else if (current !== expected) {
        return 0;
      }
      if (ttlMs > 0) {
        this.set(key, nextVal, "PX", ttlMs);
      } else {
        const remTtl = this.pttl(key);
        if (remTtl > 0) {
          this.set(key, nextVal, "PX", remTtl);
        } else {
          this.set(key, nextVal);
        }
      }
      return 1;
    }

    // 3. Delete if equals Lua
    if (script.includes('return redis.call("DEL", KEYS[1])') && !script.includes("PEXPIRE")) {
      const key = keys[0] ?? "";
      const expected = argv[0] ?? "";
      if (this.get(key) === expected) {
        return this.del(key);
      }
      return 0;
    }

    // 4. Lock extend Lua
    if (script.includes('return redis.call("PEXPIRE", KEYS[1], tonumber(ARGV[2]))')) {
      const key = keys[0] ?? "";
      const token = argv[0] ?? "";
      const ttlMs = Number(argv[1] ?? 1000);
      if (this.get(key) === token) {
        return this.pexpire(key, ttlMs);
      }
      return 0;
    }

    // 5. RefreshTokenStore consumeAndRotate Lua
    if (script.includes("refresh_token_reuse_detected") && keys.length >= 5) {
      const currKey = keys[0] ?? "";
      const famKey = keys[1] ?? "";
      const famTokSetKey = keys[2] ?? "";
      const nextKey = keys[3] ?? "";
      const usrFamSetKey = keys[4] ?? "";

      const nowMs = Number(argv[0]);
      const nextJson = argv[1] ?? "";
      const nextTtlMs = Math.max(1, Number(argv[2]));
      const nextTokenId = argv[3] ?? "";
      const nextTokenHash = argv[4] ?? "";
      const famTtlMs = Number(argv[5]);
      const tokPrefix = argv[6] ?? "";

      const currRaw = this.get(currKey);
      if (currRaw === null) {
        return ["not_found"];
      }
      const curr = JSON.parse(currRaw) as Record<string, unknown>;
      const famRaw = this.get(famKey);
      const fam = famRaw !== null ? (JSON.parse(famRaw) as Record<string, unknown>) : undefined;

      if (fam?.["revoked"] === true || curr["status"] === "revoked") {
        return ["revoked", currRaw];
      }

      if (curr["status"] === "rotated") {
        const nextFam: Record<string, unknown> = fam
          ? { ...fam }
          : {
              createdAtMs: curr["issuedAtMs"],
              familyId: curr["familyId"],
              userId: curr["userId"],
            };
        nextFam["revoked"] = true;
        nextFam["revokedAtMs"] = nowMs;
        nextFam["revokedReason"] = "refresh_token_reuse_detected";
        if (famTtlMs > 0) {
          this.set(famKey, JSON.stringify(nextFam), "PX", famTtlMs);
        } else {
          this.set(famKey, JSON.stringify(nextFam));
        }

        for (const h of this.smembers(famTokSetKey)) {
          const tKey = `${tokPrefix}${h}`;
          const tRaw = this.get(tKey);
          if (tRaw !== null) {
            const tRec = JSON.parse(tRaw) as Record<string, unknown>;
            if (tRec["status"] !== "revoked") {
              tRec["status"] = "revoked";
              tRec["revokedAtMs"] = nowMs;
              tRec["revokedReason"] = "refresh_token_reuse_detected";
              const remTtl = this.pttl(tKey);
              if (remTtl > 0) {
                this.set(tKey, JSON.stringify(tRec), "PX", remTtl);
              } else {
                this.set(tKey, JSON.stringify(tRec));
              }
            }
          }
        }
        return ["reuse_detected", currRaw];
      }

      const exp = Number(curr["expiresAtMs"]);
      const famExp =
        curr["familyExpiresAtMs"] !== undefined ? Number(curr["familyExpiresAtMs"]) : undefined;
      if (nowMs >= exp || (famExp !== undefined && nowMs >= famExp)) {
        return ["expired", currRaw];
      }

      const updatedCurr: Record<string, unknown> = {
        ...curr,
        replacedByTokenId: nextTokenId,
        rotatedAtMs: nowMs,
        status: "rotated",
      };
      const updatedCurrJson = JSON.stringify(updatedCurr);
      const currPttl = this.pttl(currKey);
      this.set(currKey, updatedCurrJson, "PX", currPttl > 0 ? currPttl : nextTtlMs);
      this.set(nextKey, nextJson, "PX", nextTtlMs);
      this.sadd(famTokSetKey, nextTokenHash);
      this.sadd(usrFamSetKey, String(curr["familyId"]));
      if (famTtlMs > 0) {
        this.pexpire(famTokSetKey, famTtlMs);
        this.pexpire(famKey, famTtlMs);
        this.pexpire(usrFamSetKey, famTtlMs);
      }

      return ["rotated", updatedCurrJson, nextJson];
    }

    // 6. RefreshTokenStore revokeFamily Lua
    if (script.includes("remFamTtl")) {
      const famKey = keys[0] ?? "";
      const famTokSetKey = keys[1] ?? "";
      const nowMs = Number(argv[1]);
      const reason = argv[2] ?? "family_revoked";
      const tokPrefix = argv[3] ?? "";

      const famRaw = this.get(famKey);
      if (famRaw !== null) {
        const fam = JSON.parse(famRaw) as Record<string, unknown>;
        if (fam["revoked"] !== true) {
          fam["revoked"] = true;
          fam["revokedAtMs"] = nowMs;
          fam["revokedReason"] = reason;
          const remFamTtl = this.pttl(famKey);
          if (remFamTtl > 0) {
            this.set(famKey, JSON.stringify(fam), "PX", remFamTtl);
          } else {
            this.set(famKey, JSON.stringify(fam));
          }
        }
      }
      for (const h of this.smembers(famTokSetKey)) {
        const tKey = `${tokPrefix}${h}`;
        const tRaw = this.get(tKey);
        if (tRaw !== null) {
          const tRec = JSON.parse(tRaw) as Record<string, unknown>;
          if (tRec["status"] !== "revoked") {
            tRec["status"] = "revoked";
            tRec["revokedAtMs"] = nowMs;
            tRec["revokedReason"] = reason;
            const remTtl = this.pttl(tKey);
            if (remTtl > 0) {
              this.set(tKey, JSON.stringify(tRec), "PX", remTtl);
            } else {
              this.set(tKey, JSON.stringify(tRec));
            }
          }
        }
      }
      return 1;
    }

    // 7. SessionStore rotate Lua
    if (script.includes("oldRec.userId")) {
      const oldKey = keys[0] ?? "";
      const nextKey = keys[1] ?? "";
      const nextUserKey = keys[2] ?? "";
      const oldSessionId = argv[0] ?? "";
      const nextJson = argv[1] ?? "";
      const ttl = Math.max(1, Number(argv[2]));
      const nextSessionId = argv[3] ?? "";
      const userSetPrefix = argv[4] ?? "";

      const oldRaw = this.get(oldKey);
      if (oldRaw === null) {
        return 0;
      }
      const oldRec = JSON.parse(oldRaw) as Record<string, unknown>;
      this.del(oldKey);
      if (typeof oldRec["userId"] === "string") {
        this.srem(`${userSetPrefix}${oldRec["userId"]}`, oldSessionId);
      }
      this.set(nextKey, nextJson, "PX", ttl);
      this.sadd(nextUserKey, nextSessionId);
      this.pexpire(nextUserKey, ttl);
      return 1;
    }

    // 8. SessionStore touch Lua
    if (script.includes("rec.updatedAtMs")) {
      const sessionKey = keys[0] ?? "";
      const userSetKey = keys[1] ?? "";
      const updatedAtMs = Number(argv[0]);
      const expiresAtMs = Number(argv[1]);
      const ttl = Math.max(1, Number(argv[2]));
      const raw = this.get(sessionKey);
      if (raw === null) {
        return 0;
      }
      const rec = JSON.parse(raw) as Record<string, unknown>;
      rec["updatedAtMs"] = updatedAtMs;
      rec["expiresAtMs"] = expiresAtMs;
      this.set(sessionKey, JSON.stringify(rec), "PX", ttl);
      this.pexpire(userSetKey, ttl);
      return 1;
    }

    // 9. RevocationStore revokeUser MAX Lua
    if (script.includes("revokedBeforeMs")) {
      const key = keys[0] ?? "";
      const candidate = Number(argv[0]);
      const reason = argv[1] ?? "user_revoked";
      const ttl = Number(argv[2] ?? 0);
      const raw = this.get(key);
      let effective = candidate;
      if (raw !== null) {
        const existing = JSON.parse(raw) as Record<string, unknown>;
        if (
          typeof existing["revokedBeforeMs"] === "number" &&
          existing["revokedBeforeMs"] > effective
        ) {
          effective = existing["revokedBeforeMs"];
        }
      }
      const payload = JSON.stringify({ reason, revokedBeforeMs: effective });
      if (ttl > 0) {
        this.set(key, payload, "PX", ttl);
      } else {
        this.set(key, payload);
      }
      return effective;
    }

    throw new Error("Unsupported Lua script in InMemoryRedisServer.");
  }
}

export class InMemoryRedisClient implements RedisCommandClient {
  readonly #server: InMemoryRedisServer;
  readonly #listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  #status: string;
  #unavailableError: Error | undefined;
  #artificialDelayMs = 0;

  constructor(server: InMemoryRedisServer, initialStatus = "ready") {
    this.#server = server;
    this.#status = initialStatus;
  }

  get status(): string {
    return this.#status;
  }

  setArtificialDelay(ms: number): void {
    this.#artificialDelayMs = Math.max(0, ms);
  }

  simulateDisconnect(errorMessage = "Redis connection is unavailable"): void {
    this.#status = "reconnecting";
    this.#unavailableError = new Error(errorMessage);
    this.#emit("reconnecting");
    this.#emit("error", this.#unavailableError);
  }

  simulateReconnect(): void {
    this.#unavailableError = undefined;
    this.#status = "ready";
    this.#emit("ready");
  }

  async #guard(): Promise<void> {
    if (this.#artificialDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.#artificialDelayMs));
    }
    if (this.#status === "end" || this.#status === "close") {
      throw new Error("Connection is closed.");
    }
    if (this.#unavailableError !== undefined) {
      throw this.#unavailableError;
    }
  }

  connect(): Promise<void> {
    if (this.#unavailableError !== undefined) {
      return Promise.reject(this.#unavailableError);
    }
    this.#status = "ready";
    this.#emit("ready");
    return Promise.resolve();
  }

  async ping(message?: string): Promise<string> {
    await this.#guard();
    return message ?? "PONG";
  }

  async get(key: string): Promise<string | null> {
    await this.#guard();
    return this.#server.get(key);
  }

  async set(key: string, value: string, ...args: (string | number)[]): Promise<string | null> {
    await this.#guard();
    return this.#server.set(key, value, ...args);
  }

  async del(...keys: string[]): Promise<number> {
    await this.#guard();
    return this.#server.del(...keys);
  }

  async exists(...keys: string[]): Promise<number> {
    await this.#guard();
    return this.#server.exists(...keys);
  }

  async incr(key: string): Promise<number> {
    await this.#guard();
    return this.#server.incr(key);
  }

  async pexpire(key: string, ttlMs: number): Promise<number> {
    await this.#guard();
    return this.#server.pexpire(key, ttlMs);
  }

  async pttl(key: string): Promise<number> {
    await this.#guard();
    return this.#server.pttl(key);
  }

  async sadd(key: string, ...members: string[]): Promise<number> {
    await this.#guard();
    return this.#server.sadd(key, ...members);
  }

  async srem(key: string, ...members: string[]): Promise<number> {
    await this.#guard();
    return this.#server.srem(key, ...members);
  }

  async smembers(key: string): Promise<string[]> {
    await this.#guard();
    return this.#server.smembers(key);
  }

  async scan(cursor: string | number, ...args: (string | number)[]): Promise<[string, string[]]> {
    await this.#guard();
    return this.#server.scan(cursor, ...args);
  }

  async eval(script: string, numKeys: number, ...args: (string | number)[]): Promise<unknown> {
    await this.#guard();
    return this.#server.eval(script, numKeys, ...args);
  }

  quit(): Promise<string> {
    this.#status = "end";
    this.#emit("end");
    return Promise.resolve("OK");
  }

  disconnect(): void {
    this.#status = "end";
    this.#emit("end");
  }

  on(event: string, listener: (...args: unknown[]) => void): this {
    let set = this.#listeners.get(event);
    if (set === undefined) {
      set = new Set();
      this.#listeners.set(event, set);
    }
    set.add(listener);
    return this;
  }

  off(event: string, listener: (...args: unknown[]) => void): this {
    this.#listeners.get(event)?.delete(listener);
    return this;
  }

  #emit(event: string, ...args: unknown[]): void {
    const listeners = this.#listeners.get(event);
    if (listeners !== undefined) {
      for (const listener of listeners) {
        listener(...args);
      }
    }
  }
}

export function createInMemoryRedisServer(
  options: InMemoryRedisServerOptions = {},
): InMemoryRedisServer {
  return new InMemoryRedisServer(options);
}
