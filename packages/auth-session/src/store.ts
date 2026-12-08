export interface SessionRecord<TData = Readonly<Record<string, unknown>>> {
  readonly absoluteExpiresAtMs?: number | undefined;
  readonly createdAtMs: number;
  readonly data?: TData | undefined;
  readonly expiresAtMs: number;
  readonly id: string;
  readonly metadata?: Readonly<Record<string, unknown>> | undefined;
  readonly permissions?: readonly string[] | undefined;
  readonly roles?: readonly string[] | undefined;
  readonly updatedAtMs: number;
  readonly userId: string;
}

/**
 * Database-independent storage contract for server-side authentication sessions.
 */
export interface SessionStore<TData = Readonly<Record<string, unknown>>> {
  delete(sessionKey: string): Promise<void> | void;
  deleteByUserId?(userId: string): Promise<number> | number;
  dispose?(): Promise<void> | void;
  get(
    sessionKey: string,
  ): Promise<SessionRecord<TData> | undefined> | SessionRecord<TData> | undefined;
  listByUserId?(
    userId: string,
  ): Promise<readonly SessionRecord<TData>[]> | readonly SessionRecord<TData>[];
  rotate?(oldSessionKey: string, nextRecord: SessionRecord<TData>): Promise<boolean> | boolean;
  set(record: SessionRecord<TData>): Promise<void> | void;
  touch?(sessionKey: string, updatedAtMs: number, expiresAtMs: number): Promise<void> | void;
}

export interface InMemorySessionStoreOptions {
  readonly cleanupIntervalMs?: number | undefined;
  readonly clock?: (() => number) | undefined;
  readonly maxSessions?: number | undefined;
}

/**
 * Development and testing in-memory {@link SessionStore}.
 *
 * WARNING: Not suitable for multi-worker or multi-instance production
 * deployments; sessions exist only in this Node.js process's memory and are
 * lost on restart. Use a durable shared store (Redis, PostgreSQL, etc.) in production.
 */
export class InMemorySessionStore<
  TData = Readonly<Record<string, unknown>>,
> implements SessionStore<TData> {
  readonly #sessions = new Map<string, SessionRecord<TData>>();
  readonly #sessionsByUser = new Map<string, Set<string>>();
  readonly #clock: () => number;
  readonly #maxSessions: number;
  readonly #cleanupTimer: NodeJS.Timeout | undefined;

  constructor(options: InMemorySessionStoreOptions = {}) {
    this.#clock = options.clock ?? Date.now;
    this.#maxSessions = Math.max(1, Math.trunc(options.maxSessions ?? 50_000));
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

  get(sessionKey: string): SessionRecord<TData> | undefined {
    const record = this.#sessions.get(sessionKey);
    if (record === undefined) {
      return undefined;
    }
    const now = this.#clock();
    if (
      now >= record.expiresAtMs ||
      (record.absoluteExpiresAtMs !== undefined && now >= record.absoluteExpiresAtMs)
    ) {
      this.delete(sessionKey);
      return undefined;
    }
    return record;
  }

  set(record: SessionRecord<TData>): void {
    if (this.#sessions.size >= this.#maxSessions && !this.#sessions.has(record.id)) {
      this.sweep();
      if (this.#sessions.size >= this.#maxSessions) {
        const oldestKey = this.#sessions.keys().next().value;
        if (oldestKey !== undefined) {
          this.delete(oldestKey);
        }
      }
    }

    const stored = Object.freeze({ ...record });
    this.#sessions.set(stored.id, stored);

    let userSessions = this.#sessionsByUser.get(stored.userId);
    if (userSessions === undefined) {
      userSessions = new Set();
      this.#sessionsByUser.set(stored.userId, userSessions);
    }
    userSessions.add(stored.id);
  }

  touch(sessionKey: string, updatedAtMs: number, expiresAtMs: number): void {
    const existing = this.#sessions.get(sessionKey);
    if (existing === undefined) {
      return;
    }
    this.#sessions.set(
      sessionKey,
      Object.freeze({
        ...existing,
        expiresAtMs,
        updatedAtMs,
      }),
    );
  }

  rotate(oldSessionKey: string, nextRecord: SessionRecord<TData>): boolean {
    if (!this.#sessions.has(oldSessionKey)) {
      return false;
    }
    this.delete(oldSessionKey);
    this.set(nextRecord);
    return true;
  }

  delete(sessionKey: string): void {
    const existing = this.#sessions.get(sessionKey);
    if (existing === undefined) {
      return;
    }
    this.#sessions.delete(sessionKey);
    const userSessions = this.#sessionsByUser.get(existing.userId);
    if (userSessions !== undefined) {
      userSessions.delete(sessionKey);
      if (userSessions.size === 0) {
        this.#sessionsByUser.delete(existing.userId);
      }
    }
  }

  deleteByUserId(userId: string): number {
    const userSessions = this.#sessionsByUser.get(userId);
    if (userSessions === undefined) {
      return 0;
    }
    const keys = [...userSessions];
    for (const key of keys) {
      this.#sessions.delete(key);
    }
    this.#sessionsByUser.delete(userId);
    return keys.length;
  }

  listByUserId(userId: string): readonly SessionRecord<TData>[] {
    const userSessions = this.#sessionsByUser.get(userId);
    if (userSessions === undefined) {
      return Object.freeze([]);
    }
    const now = this.#clock();
    const list: SessionRecord<TData>[] = [];
    for (const key of [...userSessions]) {
      const record = this.#sessions.get(key);
      if (record === undefined) {
        continue;
      }
      if (
        now >= record.expiresAtMs ||
        (record.absoluteExpiresAtMs !== undefined && now >= record.absoluteExpiresAtMs)
      ) {
        this.delete(key);
        continue;
      }
      list.push(record);
    }
    return Object.freeze(list);
  }

  sweep(): void {
    const now = this.#clock();
    for (const [key, record] of this.#sessions.entries()) {
      if (
        now >= record.expiresAtMs ||
        (record.absoluteExpiresAtMs !== undefined && now >= record.absoluteExpiresAtMs)
      ) {
        this.delete(key);
      }
    }
  }

  dispose(): void {
    if (this.#cleanupTimer !== undefined) {
      clearInterval(this.#cleanupTimer);
    }
    this.#sessions.clear();
    this.#sessionsByUser.clear();
  }
}
