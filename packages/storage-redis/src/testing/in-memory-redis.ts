import type { RedisCommandClient } from "../contracts.js";

interface StoredStringEntry {
  expiresAtMs: number | undefined;
  value: string;
}

interface StoredSetEntry {
  expiresAtMs: number | undefined;
  members: Set<string>;
}

interface StoredZSetEntry {
  expiresAtMs: number | undefined;
  members: Map<string, number>;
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
  readonly #zsets = new Map<string, StoredZSetEntry>();
  readonly #pubsub = new Map<string, Set<InMemoryRedisClient>>();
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
    this.#zsets.clear();
    this.#pubsub.clear();
  }

  subscribeClient(client: InMemoryRedisClient, channel: string): number {
    let set = this.#pubsub.get(channel);
    if (set === undefined) {
      set = new Set();
      this.#pubsub.set(channel, set);
    }
    set.add(client);
    return set.size;
  }

  unsubscribeClient(client: InMemoryRedisClient, channel: string): number {
    const set = this.#pubsub.get(channel);
    if (set === undefined) {
      return 0;
    }
    set.delete(client);
    if (set.size === 0) {
      this.#pubsub.delete(channel);
    }
    return set.size;
  }

  unsubscribeAll(client: InMemoryRedisClient): void {
    for (const [channel, set] of this.#pubsub.entries()) {
      set.delete(client);
      if (set.size === 0) {
        this.#pubsub.delete(channel);
      }
    }
  }

  publishMessage(channel: string, message: string): number {
    const set = this.#pubsub.get(channel);
    if (set === undefined || set.size === 0) {
      return 0;
    }
    let delivered = 0;
    for (const subscriber of [...set]) {
      if (subscriber.deliverPubSubMessage(channel, message)) {
        delivered += 1;
      }
    }
    return delivered;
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

  #getZSetEntry(key: string): StoredZSetEntry | undefined {
    const entry = this.#zsets.get(key);
    if (entry === undefined) {
      return undefined;
    }
    if (this.#isExpired(entry.expiresAtMs)) {
      this.#zsets.delete(key);
      return undefined;
    }
    return entry;
  }

  #zadd(key: string, score: number, member: string): void {
    let entry = this.#getZSetEntry(key);
    if (entry === undefined) {
      entry = { expiresAtMs: undefined, members: new Map() };
      this.#zsets.set(key, entry);
    }
    entry.members.set(member, score);
  }

  #zrem(key: string, member: string): number {
    const entry = this.#getZSetEntry(key);
    if (entry === undefined) {
      return 0;
    }
    return entry.members.delete(member) ? 1 : 0;
  }

  #zcard(key: string): number {
    return this.#getZSetEntry(key)?.members.size ?? 0;
  }

  #zsorted(key: string): [string, number][] {
    const entry = this.#getZSetEntry(key);
    if (entry === undefined) {
      return [];
    }
    return [...entry.members.entries()].sort((a, b) =>
      a[1] !== b[1] ? a[1] - b[1] : a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0,
    );
  }

  #zrangebyscore(key: string, maxScore: number, limit?: number): string[] {
    const out: string[] = [];
    for (const [member, score] of this.#zsorted(key)) {
      if (score <= maxScore) {
        out.push(member);
        if (limit !== undefined && out.length >= limit) {
          break;
        }
      }
    }
    return out;
  }

  #zpopmin(key: string, count = 1): [string, number][] {
    const entry = this.#getZSetEntry(key);
    if (entry === undefined || entry.members.size === 0) {
      return [];
    }
    const sorted = this.#zsorted(key).slice(0, count);
    for (const [member] of sorted) {
      entry.members.delete(member);
    }
    return sorted;
  }

  #zcount(key: string, maxScore: number): number {
    let count = 0;
    const entry = this.#getZSetEntry(key);
    if (entry === undefined) {
      return 0;
    }
    for (const score of entry.members.values()) {
      if (score <= maxScore) {
        count += 1;
      }
    }
    return count;
  }

  #computeReadyScore(priority: number, seq: number): number {
    const clamped = Math.max(-999, Math.min(999, Math.trunc(priority)));
    return (999 - clamped) * 1_000_000_000_000 + (seq % 1_000_000_000_000);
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
    this.#zsets.delete(key);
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
      } else if (this.#getZSetEntry(key) !== undefined) {
        this.#zsets.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  exists(...keys: string[]): number {
    let count = 0;
    for (const key of keys) {
      if (
        this.#getStringEntry(key) !== undefined ||
        this.#getSetEntry(key) !== undefined ||
        this.#getZSetEntry(key) !== undefined
      ) {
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

  persist(key: string): number {
    const str = this.#getStringEntry(key);
    if (str !== undefined && str.expiresAtMs !== undefined) {
      str.expiresAtMs = undefined;
      return 1;
    }
    const setEntry = this.#getSetEntry(key);
    if (setEntry !== undefined && setEntry.expiresAtMs !== undefined) {
      setEntry.expiresAtMs = undefined;
      return 1;
    }
    return 0;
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
    if (script.includes("rec.updatedAtMs") && script.includes("rec.expiresAtMs")) {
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

    // 10. Queue Enqueue Lua
    if (script.includes("-- ROVIX_QUEUE_ENQUEUE")) {
      const seqKey = keys[0] ?? "";
      const readyKey = keys[1] ?? "";
      const delayedKey = keys[2] ?? "";
      const jobKey = keys[3] ?? "";
      const idemKey = keys[4] ?? "";
      const payloadKey = keys[5] ?? "";
      const jobId = argv[0] ?? "";
      const jobJson = argv[1] ?? "";
      const priority = Number(argv[2] ?? 0);
      const scheduledForMs = Number(argv[3]);
      const nowMs = Number(argv[4]);
      const idempotencyKey = argv[5] ?? "";
      const idemTtlMs = Number(argv[6] ?? 86_400_000);
      const jobPrefix = argv[7] ?? "";
      const payloadJson = argv[8] ?? "";
      const payloadPrefix = argv[9] ?? "";
      const resultPrefix = argv[10] ?? "";

      if (idempotencyKey !== "") {
        const existingId = this.get(idemKey);
        if (existingId !== null) {
          const existingRaw = this.get(`${jobPrefix}${existingId}`);
          if (existingRaw !== null) {
            const existingRec = JSON.parse(existingRaw) as Record<string, unknown>;
            if (existingRec["status"] !== "cancelled") {
              return [
                "deduplicated",
                existingRaw,
                this.get(`${payloadPrefix}${existingId}`),
                this.get(`${resultPrefix}${existingId}`),
              ];
            }
          }
        }
      }

      const seq = this.incr(seqKey);
      this.set(jobKey, jobJson);
      this.set(payloadKey, payloadJson);
      if (idempotencyKey !== "") {
        this.set(idemKey, jobId, "PX", Math.max(1000, idemTtlMs));
      }
      if (scheduledForMs > nowMs) {
        this.#zadd(delayedKey, scheduledForMs, jobId);
      } else {
        this.#zadd(readyKey, this.#computeReadyScore(priority, seq), jobId);
      }
      return ["enqueued", jobJson, payloadJson, false];
    }

    // 11. Queue Reserve Lua
    if (script.includes("-- ROVIX_QUEUE_RESERVE")) {
      const delayedKey = keys[0] ?? "";
      const readyKey = keys[1] ?? "";
      const activeKey = keys[2] ?? "";
      const seqKey = keys[3] ?? "";
      const workerId = argv[0] ?? "";
      const leaseDurationMs = Math.max(100, Number(argv[1]));
      const nowMs = Number(argv[2]);
      const jobPrefix = argv[3] ?? "";
      const promoteBatch = Number(argv[4] ?? 50);
      const payloadPrefix = argv[5] ?? "";

      const dueIds = this.#zrangebyscore(delayedKey, nowMs, promoteBatch);
      for (const id of dueIds) {
        this.#zrem(delayedKey, id);
        const raw = this.get(`${jobPrefix}${id}`);
        if (raw !== null) {
          const rec = JSON.parse(raw) as Record<string, unknown>;
          if (rec["status"] === "delayed") {
            rec["status"] = "waiting";
            rec["updatedAtMs"] = nowMs;
            this.set(`${jobPrefix}${id}`, JSON.stringify(rec));
            const seq = this.incr(seqKey);
            this.#zadd(readyKey, this.#computeReadyScore(Number(rec["priority"] ?? 0), seq), id);
          }
        }
      }

      for (let i = 0; i < 16; i += 1) {
        const popped = this.#zpopmin(readyKey, 1);
        if (popped.length === 0) {
          return false;
        }
        const id = popped[0]?.[0];
        if (id === undefined) {
          return false;
        }
        const raw = this.get(`${jobPrefix}${id}`);
        if (raw !== null) {
          const rec = JSON.parse(raw) as Record<string, unknown>;
          if (rec["status"] === "waiting") {
            rec["status"] = "active";
            rec["attempts"] = Number(rec["attempts"] ?? 0) + 1;
            rec["startedAtMs"] = nowMs;
            rec["updatedAtMs"] = nowMs;
            rec["leaseOwner"] = workerId;
            rec["leaseExpiresAtMs"] = nowMs + leaseDurationMs;
            const nextJson = JSON.stringify(rec);
            this.set(`${jobPrefix}${id}`, nextJson);
            this.#zadd(activeKey, Number(rec["leaseExpiresAtMs"]), id);
            return [nextJson, this.get(`${payloadPrefix}${id}`)];
          }
        }
      }
      return false;
    }

    // 12. Queue Ack Lua
    if (script.includes("-- ROVIX_QUEUE_ACK")) {
      const activeKey = keys[0] ?? "";
      const completedKey = keys[1] ?? "";
      const jobKey = keys[2] ?? "";
      const payloadKey = keys[3] ?? "";
      const resultKey = keys[4] ?? "";
      const workerId = argv[0] ?? "";
      const nowMs = Number(argv[1]);
      const resultJson = argv[2] ?? "";
      const hasResult = argv[3] === "1";
      const completedTtlMs = Number(argv[4] ?? 0);
      const maxCompleted = Number(argv[5] ?? 0);
      const jobPrefix = argv[6] ?? "";
      const payloadPrefix = argv[7] ?? "";
      const resultPrefix = argv[8] ?? "";

      const raw = this.get(jobKey);
      if (raw === null) {
        return false;
      }
      const rec = JSON.parse(raw) as Record<string, unknown>;
      if (rec["status"] !== "active" || rec["leaseOwner"] !== workerId) {
        return false;
      }
      const id = String(rec["id"]);
      this.#zrem(activeKey, id);
      rec["status"] = "completed";
      rec["completedAtMs"] = nowMs;
      rec["updatedAtMs"] = nowMs;
      delete rec["leaseOwner"];
      delete rec["leaseExpiresAtMs"];
      const nextJson = JSON.stringify(rec);
      if (completedTtlMs > 0) {
        this.set(jobKey, nextJson, "PX", completedTtlMs);
        this.pexpire(payloadKey, completedTtlMs);
        if (hasResult) {
          this.set(resultKey, resultJson, "PX", completedTtlMs);
        } else {
          this.del(resultKey);
        }
      } else {
        this.set(jobKey, nextJson);
        if (hasResult) {
          this.set(resultKey, resultJson);
        } else {
          this.del(resultKey);
        }
      }
      this.#zadd(completedKey, nowMs, id);
      if (maxCompleted > 0) {
        const count = this.#zcard(completedKey);
        if (count > maxCompleted) {
          const excess = this.#zpopmin(completedKey, count - maxCompleted);
          for (const [oldId] of excess) {
            this.del(`${jobPrefix}${oldId}`, `${payloadPrefix}${oldId}`, `${resultPrefix}${oldId}`);
          }
        }
      }
      return [nextJson, this.get(payloadKey), hasResult ? resultJson : false];
    }

    // 13. Queue Retry Lua
    if (script.includes("-- ROVIX_QUEUE_RETRY") && !script.includes("-- ROVIX_QUEUE_RETRY_DLQ")) {
      const activeKey = keys[0] ?? "";
      const delayedKey = keys[1] ?? "";
      const readyKey = keys[2] ?? "";
      const seqKey = keys[3] ?? "";
      const jobKey = keys[4] ?? "";
      const payloadKey = keys[5] ?? "";
      const workerId = argv[0] ?? "";
      const nowMs = Number(argv[1]);
      const nextRunAtMs = Number(argv[2]);
      const errorJson = argv[3] ?? "{}";
      const attemptJson = argv[4] ?? "{}";

      const raw = this.get(jobKey);
      if (raw === null) {
        return false;
      }
      const rec = JSON.parse(raw) as Record<string, unknown>;
      if (rec["status"] !== "active" || rec["leaseOwner"] !== workerId) {
        return false;
      }
      const id = String(rec["id"]);
      this.#zrem(activeKey, id);
      const history = Array.isArray(rec["attemptHistory"])
        ? (rec["attemptHistory"] as unknown[]).slice(-19)
        : [];
      history.push(JSON.parse(attemptJson) as unknown);
      rec["attemptHistory"] = history;
      rec["error"] = JSON.parse(errorJson) as unknown;
      rec["failedAtMs"] = nowMs;
      delete rec["leaseOwner"];
      delete rec["leaseExpiresAtMs"];
      rec["scheduledForMs"] = nextRunAtMs;
      rec["updatedAtMs"] = nowMs;

      const payloadRaw = this.get(payloadKey);
      if (nextRunAtMs > nowMs) {
        rec["status"] = "delayed";
        const nextJson = JSON.stringify(rec);
        this.set(jobKey, nextJson);
        this.#zadd(delayedKey, nextRunAtMs, id);
        return [nextJson, payloadRaw];
      }
      rec["status"] = "waiting";
      const nextJson = JSON.stringify(rec);
      this.set(jobKey, nextJson);
      const seq = this.incr(seqKey);
      this.#zadd(readyKey, this.#computeReadyScore(Number(rec["priority"] ?? 0), seq), id);
      return [nextJson, payloadRaw];
    }

    // 14. Queue Dead Letter Lua
    if (script.includes("-- ROVIX_QUEUE_DEAD_LETTER")) {
      const activeKey = keys[0] ?? "";
      const dlqKey = keys[1] ?? "";
      const jobKey = keys[2] ?? "";
      const payloadKey = keys[3] ?? "";
      const workerId = argv[0] ?? "";
      const nowMs = Number(argv[1]);
      const errorJson = argv[2] ?? "{}";
      const attemptJson = argv[3] ?? "{}";
      const dlqTtlMs = Number(argv[4] ?? 0);
      const maxDlq = Number(argv[5] ?? 0);
      const jobPrefix = argv[6] ?? "";
      const payloadPrefix = argv[7] ?? "";
      const resultPrefix = argv[8] ?? "";

      const raw = this.get(jobKey);
      if (raw === null) {
        return false;
      }
      const rec = JSON.parse(raw) as Record<string, unknown>;
      if (rec["status"] !== "active" || rec["leaseOwner"] !== workerId) {
        return false;
      }
      const id = String(rec["id"]);
      this.#zrem(activeKey, id);
      const history = Array.isArray(rec["attemptHistory"])
        ? (rec["attemptHistory"] as unknown[]).slice(-19)
        : [];
      history.push(JSON.parse(attemptJson) as unknown);
      rec["attemptHistory"] = history;
      rec["error"] = JSON.parse(errorJson) as unknown;
      rec["failedAtMs"] = nowMs;
      delete rec["leaseOwner"];
      delete rec["leaseExpiresAtMs"];
      rec["status"] = "dead_letter";
      rec["updatedAtMs"] = nowMs;

      const nextJson = JSON.stringify(rec);
      if (dlqTtlMs > 0) {
        this.set(jobKey, nextJson, "PX", dlqTtlMs);
        this.pexpire(payloadKey, dlqTtlMs);
      } else {
        this.set(jobKey, nextJson);
      }
      this.#zadd(dlqKey, nowMs, id);
      if (maxDlq > 0) {
        const count = this.#zcard(dlqKey);
        if (count > maxDlq) {
          const excess = this.#zpopmin(dlqKey, count - maxDlq);
          for (const [oldId] of excess) {
            this.del(`${jobPrefix}${oldId}`, `${payloadPrefix}${oldId}`, `${resultPrefix}${oldId}`);
          }
        }
      }
      return [nextJson, this.get(payloadKey)];
    }

    // 15. Queue Release Lua
    if (script.includes("-- ROVIX_QUEUE_RELEASE")) {
      const activeKey = keys[0] ?? "";
      const delayedKey = keys[1] ?? "";
      const readyKey = keys[2] ?? "";
      const seqKey = keys[3] ?? "";
      const jobKey = keys[4] ?? "";
      const payloadKey = keys[5] ?? "";
      const workerId = argv[0] ?? "";
      const nowMs = Number(argv[1]);
      const nextRunAtMs = Number(argv[2]);

      const raw = this.get(jobKey);
      if (raw === null) {
        return false;
      }
      const rec = JSON.parse(raw) as Record<string, unknown>;
      if (rec["status"] !== "active" || rec["leaseOwner"] !== workerId) {
        return false;
      }
      const id = String(rec["id"]);
      this.#zrem(activeKey, id);
      rec["attempts"] = Math.max(0, Number(rec["attempts"] ?? 1) - 1);
      delete rec["leaseOwner"];
      delete rec["leaseExpiresAtMs"];
      rec["scheduledForMs"] = nextRunAtMs;
      rec["updatedAtMs"] = nowMs;
      const payloadRaw = this.get(payloadKey);
      if (nextRunAtMs > nowMs) {
        rec["status"] = "delayed";
        const nextJson = JSON.stringify(rec);
        this.set(jobKey, nextJson);
        this.#zadd(delayedKey, nextRunAtMs, id);
        return [nextJson, payloadRaw];
      }
      rec["status"] = "waiting";
      const nextJson = JSON.stringify(rec);
      this.set(jobKey, nextJson);
      const seq = this.incr(seqKey);
      this.#zadd(readyKey, this.#computeReadyScore(Number(rec["priority"] ?? 0), seq), id);
      return [nextJson, payloadRaw];
    }

    // 16. Queue Renew Lease Lua
    if (script.includes("-- ROVIX_QUEUE_RENEW_LEASE")) {
      const activeKey = keys[0] ?? "";
      const jobKey = keys[1] ?? "";
      const workerId = argv[0] ?? "";
      const nowMs = Number(argv[1]);
      const leaseDurationMs = Math.max(100, Number(argv[2]));

      const raw = this.get(jobKey);
      if (raw === null) {
        return 0;
      }
      const rec = JSON.parse(raw) as Record<string, unknown>;
      if (
        rec["status"] !== "active" ||
        rec["leaseOwner"] !== workerId ||
        rec["cancellationRequested"] === true
      ) {
        return 0;
      }
      const exp = nowMs + leaseDurationMs;
      rec["leaseExpiresAtMs"] = exp;
      rec["updatedAtMs"] = nowMs;
      this.set(jobKey, JSON.stringify(rec));
      this.#zadd(activeKey, exp, String(rec["id"]));
      return 1;
    }

    // 17. Queue Recover Abandoned Lua
    if (script.includes("-- ROVIX_QUEUE_RECOVER_ABANDONED")) {
      const activeKey = keys[0] ?? "";
      const readyKey = keys[1] ?? "";
      const dlqKey = keys[2] ?? "";
      const seqKey = keys[3] ?? "";
      const nowMs = Number(argv[0]);
      const limit = Number(argv[1] ?? 100);
      const jobPrefix = argv[2] ?? "";
      const dlqTtlMs = Number(argv[3] ?? 0);
      const maxDlq = Number(argv[4] ?? 0);
      const payloadPrefix = argv[5] ?? "";
      const resultPrefix = argv[6] ?? "";

      const expiredIds = this.#zrangebyscore(activeKey, nowMs, limit);
      const recovered: (string | null)[] = [];

      for (const id of expiredIds) {
        this.#zrem(activeKey, id);
        const raw = this.get(`${jobPrefix}${id}`);
        if (raw !== null) {
          const rec = JSON.parse(raw) as Record<string, unknown>;
          if (rec["status"] === "active") {
            delete rec["leaseOwner"];
            delete rec["leaseExpiresAtMs"];
            rec["updatedAtMs"] = nowMs;
            const payloadRaw = this.get(`${payloadPrefix}${id}`);
            if (Number(rec["attempts"] ?? 0) < Number(rec["maxAttempts"] ?? 1)) {
              rec["status"] = "waiting";
              rec["scheduledForMs"] = nowMs;
              const nextJson = JSON.stringify(rec);
              this.set(`${jobPrefix}${id}`, nextJson);
              const seq = this.incr(seqKey);
              this.#zadd(readyKey, this.#computeReadyScore(Number(rec["priority"] ?? 0), seq), id);
              recovered.push(nextJson, payloadRaw);
            } else {
              rec["status"] = "dead_letter";
              rec["failedAtMs"] = nowMs;
              rec["error"] = {
                code: "ROVIX_JOB_LEASE_EXPIRED",
                message: "Worker lease expired after maximum attempts.",
                name: "JobLeaseExpiredError",
                occurredAtMs: nowMs,
                retryable: false,
              };
              const nextJson = JSON.stringify(rec);
              if (dlqTtlMs > 0) {
                this.set(`${jobPrefix}${id}`, nextJson, "PX", dlqTtlMs);
                this.pexpire(`${payloadPrefix}${id}`, dlqTtlMs);
              } else {
                this.set(`${jobPrefix}${id}`, nextJson);
              }
              this.#zadd(dlqKey, nowMs, id);
              recovered.push(nextJson, payloadRaw);
            }
          }
        }
      }
      if (maxDlq > 0) {
        const count = this.#zcard(dlqKey);
        if (count > maxDlq) {
          const excess = this.#zpopmin(dlqKey, count - maxDlq);
          for (const [oldId] of excess) {
            this.del(`${jobPrefix}${oldId}`, `${payloadPrefix}${oldId}`, `${resultPrefix}${oldId}`);
          }
        }
      }
      return recovered;
    }

    // 18. Queue Cancel Lua
    if (script.includes("-- ROVIX_QUEUE_CANCEL")) {
      const readyKey = keys[0] ?? "";
      const delayedKey = keys[1] ?? "";
      const cancelledKey = keys[2] ?? "";
      const jobKey = keys[3] ?? "";
      const payloadKey = keys[4] ?? "";
      const resultKey = keys[5] ?? "";
      const nowMs = Number(argv[0]);
      const reason = argv[1] ?? "";
      const cancelledTtlMs = Number(argv[2] ?? 0);

      const raw = this.get(jobKey);
      if (raw === null) {
        return false;
      }
      const payloadRaw = this.get(payloadKey);
      const resultRaw = this.get(resultKey);
      const rec = JSON.parse(raw) as Record<string, unknown>;
      if (
        rec["status"] === "completed" ||
        rec["status"] === "dead_letter" ||
        rec["status"] === "cancelled"
      ) {
        return [raw, payloadRaw, resultRaw];
      }
      const meta =
        rec["metadata"] !== null && typeof rec["metadata"] === "object"
          ? (rec["metadata"] as Record<string, unknown>)
          : {};
      if (reason !== "") {
        meta["cancellationReason"] = reason;
      }
      rec["metadata"] = meta;
      rec["cancellationRequested"] = true;
      rec["updatedAtMs"] = nowMs;
      if (rec["status"] === "active") {
        const nextJson = JSON.stringify(rec);
        this.set(jobKey, nextJson);
        return [nextJson, payloadRaw, resultRaw];
      }
      const id = String(rec["id"]);
      this.#zrem(readyKey, id);
      this.#zrem(delayedKey, id);
      rec["status"] = "cancelled";
      rec["cancelledAtMs"] = nowMs;
      const nextJson = JSON.stringify(rec);
      if (cancelledTtlMs > 0) {
        this.set(jobKey, nextJson, "PX", cancelledTtlMs);
        this.pexpire(payloadKey, cancelledTtlMs);
      } else {
        this.set(jobKey, nextJson);
      }
      this.#zadd(cancelledKey, nowMs, id);
      return [nextJson, payloadRaw, resultRaw];
    }

    // 19. Queue Update Progress Lua
    if (script.includes("-- ROVIX_QUEUE_UPDATE_PROGRESS")) {
      const jobKey = keys[0] ?? "";
      const workerId = argv[0] ?? "";
      const progressJson = argv[1] ?? "{}";
      const updatedAtMs = Number(argv[2]);

      const raw = this.get(jobKey);
      if (raw === null) {
        return 0;
      }
      const rec = JSON.parse(raw) as Record<string, unknown>;
      if (rec["status"] !== "active" || rec["leaseOwner"] !== workerId) {
        return 0;
      }
      rec["progress"] = JSON.parse(progressJson) as unknown;
      rec["updatedAtMs"] = updatedAtMs;
      this.set(jobKey, JSON.stringify(rec));
      return 1;
    }

    // 20. Queue Retry DLQ Lua
    if (script.includes("-- ROVIX_QUEUE_RETRY_DLQ")) {
      const dlqKey = keys[0] ?? "";
      const readyKey = keys[1] ?? "";
      const seqKey = keys[2] ?? "";
      const jobKey = keys[3] ?? "";
      const payloadKey = keys[4] ?? "";
      const nowMs = Number(argv[0]);

      const raw = this.get(jobKey);
      if (raw === null) {
        return false;
      }
      const rec = JSON.parse(raw) as Record<string, unknown>;
      if (rec["status"] !== "dead_letter") {
        return false;
      }
      const id = String(rec["id"]);
      this.#zrem(dlqKey, id);
      rec["status"] = "waiting";
      rec["attempts"] = 0;
      delete rec["error"];
      delete rec["failedAtMs"];
      delete rec["leaseOwner"];
      delete rec["leaseExpiresAtMs"];
      rec["scheduledForMs"] = nowMs;
      rec["updatedAtMs"] = nowMs;
      const nextJson = JSON.stringify(rec);
      this.set(jobKey, nextJson);
      this.persist(payloadKey);
      const seq = this.incr(seqKey);
      this.#zadd(readyKey, this.#computeReadyScore(Number(rec["priority"] ?? 0), seq), id);
      return [nextJson, this.get(payloadKey)];
    }

    // 20b. Queue Get Lua
    if (script.includes("-- ROVIX_QUEUE_GET")) {
      const raw = this.get(keys[0] ?? "");
      if (raw === null) {
        return false;
      }
      return [raw, this.get(keys[1] ?? ""), this.get(keys[2] ?? "")];
    }

    // 21. Queue Stats Lua
    if (script.includes("-- ROVIX_QUEUE_STATS")) {
      const readyKey = keys[0] ?? "";
      const delayedKey = keys[1] ?? "";
      const activeKey = keys[2] ?? "";
      const completedKey = keys[3] ?? "";
      const dlqKey = keys[4] ?? "";
      const cancelledKey = keys[5] ?? "";
      const nowMs = Number(argv[0]);

      const dueDelayed = this.#zcount(delayedKey, nowMs);
      const waiting = this.#zcard(readyKey) + dueDelayed;
      const delayed = Math.max(0, this.#zcard(delayedKey) - dueDelayed);
      return [
        waiting,
        delayed,
        this.#zcard(activeKey),
        this.#zcard(completedKey),
        this.#zcard(dlqKey),
        this.#zcard(cancelledKey),
      ];
    }

    // 22. Queue List Lua
    if (script.includes("-- ROVIX_QUEUE_LIST")) {
      const jobPrefix = argv[0] ?? "";
      const offset = Math.max(0, Number(argv[1] ?? 0));
      const limit = Math.max(1, Number(argv[2] ?? 100));
      const payloadPrefix = argv[3] ?? "";
      const resultPrefix = argv[4] ?? "";
      const collected: (string | null)[] = [];
      for (const k of keys) {
        for (const [id] of this.#zsorted(k)) {
          const raw = this.get(`${jobPrefix}${id}`);
          if (raw !== null) {
            collected.push(
              raw,
              this.get(`${payloadPrefix}${id}`),
              this.get(`${resultPrefix}${id}`),
            );
          } else {
            this.#zrem(k, id);
          }
        }
      }
      return collected.slice(offset * 3, (offset + limit) * 3);
    }

    // 23. Queue Purge DLQ Lua
    if (script.includes("-- ROVIX_QUEUE_PURGE_DLQ")) {
      const dlqKey = keys[0] ?? "";
      const jobPrefix = argv[0] ?? "";
      const targetJobId = argv[1] ?? "";
      const payloadPrefix = argv[2] ?? "";
      const resultPrefix = argv[3] ?? "";
      if (targetJobId !== "") {
        const removed = this.#zrem(dlqKey, targetJobId);
        if (removed > 0) {
          this.del(
            `${jobPrefix}${targetJobId}`,
            `${payloadPrefix}${targetJobId}`,
            `${resultPrefix}${targetJobId}`,
          );
        }
        return removed;
      }
      const items = this.#zsorted(dlqKey);
      for (const [id] of items) {
        this.del(`${jobPrefix}${id}`, `${payloadPrefix}${id}`, `${resultPrefix}${id}`);
      }
      this.#zsets.delete(dlqKey);
      return items.length;
    }

    // 24. Queue Cleanup Expired Lua
    if (script.includes("-- ROVIX_QUEUE_CLEANUP_EXPIRED")) {
      const jobPrefix = argv[0] ?? "";
      const payloadPrefix = argv[1] ?? "";
      const resultPrefix = argv[2] ?? "";
      let pruned = 0;
      for (const k of keys) {
        for (const [id] of this.#zsorted(k)) {
          if (this.exists(`${jobPrefix}${id}`) === 0) {
            this.#zrem(k, id);
            this.del(`${payloadPrefix}${id}`, `${resultPrefix}${id}`);
            pruned += 1;
          }
        }
      }
      return pruned;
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

  async publish(channel: string, message: string): Promise<number> {
    await this.#guard();
    return this.#server.publishMessage(channel, message);
  }

  async subscribe(...channels: string[]): Promise<number> {
    await this.#guard();
    let total = 0;
    for (const ch of channels) {
      total = this.#server.subscribeClient(this, ch);
    }
    return total;
  }

  async unsubscribe(...channels: string[]): Promise<number> {
    await this.#guard();
    let total = 0;
    for (const ch of channels) {
      total = this.#server.unsubscribeClient(this, ch);
    }
    return total;
  }

  deliverPubSubMessage(channel: string, message: string): boolean {
    if (
      this.#status === "end" ||
      this.#status === "close" ||
      this.#unavailableError !== undefined
    ) {
      return false;
    }
    this.#emit("message", channel, message);
    return true;
  }

  quit(): Promise<string> {
    this.#status = "end";
    this.#server.unsubscribeAll(this);
    this.#emit("end");
    return Promise.resolve("OK");
  }

  disconnect(): void {
    this.#status = "end";
    this.#server.unsubscribeAll(this);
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
