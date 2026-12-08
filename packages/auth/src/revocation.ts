import type { RevocationStore } from "./contracts.js";

export interface InMemoryRevocationStoreOptions {
  readonly cleanupIntervalMs?: number | undefined;
  readonly clock?: (() => number) | undefined;
  readonly maxEntries?: number | undefined;
}

interface RevokedTokenRecord {
  readonly expiresAtMs: number | undefined;
  readonly reason: string | undefined;
}

interface RevokedUserRecord {
  readonly reason: string | undefined;
  readonly revokedBeforeMs: number;
}

/**
 * Development and testing in-memory {@link RevocationStore}.
 *
 * WARNING: Not suitable for distributed multi-worker or multi-instance production
 * deployments; state is isolated to a single Node.js process. Use a shared
 * database or Redis-backed {@link RevocationStore} in production.
 */
export class InMemoryRevocationStore implements RevocationStore {
  readonly #tokens = new Map<string, RevokedTokenRecord>();
  readonly #users = new Map<string, RevokedUserRecord>();
  readonly #clock: () => number;
  readonly #maxEntries: number;
  readonly #cleanupTimer: NodeJS.Timeout | undefined;

  constructor(options: InMemoryRevocationStoreOptions = {}) {
    this.#clock = options.clock ?? Date.now;
    this.#maxEntries = Math.max(1, Math.trunc(options.maxEntries ?? 50_000));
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

  revokeToken(tokenId: string, expiresAtMs?: number, reason?: string): void {
    if (this.#tokens.size >= this.#maxEntries && !this.#tokens.has(tokenId)) {
      this.sweep();
      if (this.#tokens.size >= this.#maxEntries) {
        const oldest = this.#tokens.keys().next().value;
        if (oldest !== undefined) {
          this.#tokens.delete(oldest);
        }
      }
    }
    this.#tokens.set(tokenId, { expiresAtMs, reason });
  }

  isTokenRevoked(tokenId: string): boolean {
    const entry = this.#tokens.get(tokenId);
    if (entry === undefined) {
      return false;
    }
    if (entry.expiresAtMs !== undefined && this.#clock() >= entry.expiresAtMs) {
      this.#tokens.delete(tokenId);
      return false;
    }
    return true;
  }

  revokeUser(userId: string, revokedBeforeMs?: number, reason?: string): void {
    const timestamp = revokedBeforeMs ?? this.#clock();
    const existing = this.#users.get(userId);
    const effectiveTimestamp =
      existing !== undefined ? Math.max(existing.revokedBeforeMs, timestamp) : timestamp;
    this.#users.set(userId, { reason, revokedBeforeMs: effectiveTimestamp });
  }

  getUserRevokedBefore(userId: string): number | undefined {
    return this.#users.get(userId)?.revokedBeforeMs;
  }

  isUserRevoked(userId: string, issuedAtMs?: number): boolean {
    const entry = this.#users.get(userId);
    if (entry === undefined) {
      return false;
    }
    if (issuedAtMs === undefined) {
      return true;
    }
    return issuedAtMs <= entry.revokedBeforeMs;
  }

  sweep(): void {
    const now = this.#clock();
    for (const [tokenId, record] of this.#tokens.entries()) {
      if (record.expiresAtMs !== undefined && now >= record.expiresAtMs) {
        this.#tokens.delete(tokenId);
      }
    }
  }

  dispose(): void {
    if (this.#cleanupTimer !== undefined) {
      clearInterval(this.#cleanupTimer);
    }
    this.#tokens.clear();
    this.#users.clear();
  }
}
