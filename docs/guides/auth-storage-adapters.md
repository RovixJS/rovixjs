# Custom Storage Adapters

## 1. What It Does

RovixJS decouples authentication state from any specific database or ORM through explicit typed contracts:

- `RefreshTokenStore` (`@rovixjs/auth-jwt`) — refresh-token rotation & family tracking
- `SessionStore` (`@rovixjs/auth-session`) — server-side session storage
- `RevocationStore` (`@rovixjs/auth`) — JTI & user-wide revocation checks
- `SubjectAccessResolver` (`@rovixjs/auth`) — user-to-role and user-to-permission resolution

## 2. Production Atomicity Requirements

- **`RefreshTokenStore.consumeAndRotate` MUST be atomic**: Execute an atomic compare-and-swap (e.g., PostgreSQL `UPDATE refresh_tokens SET status = 'rotated', rotated_at = $2, replaced_by = $3 WHERE token_hash = $1 AND status = 'active' RETURNING *` in a transaction, or a Redis Lua script). Never use separate `get` + `set` calls in production, or concurrent refresh requests could issue two valid token families.
- **`SessionStore.rotate` MUST delete/invalidate the old session ID**: Ensure session regeneration atomically removes `oldSessionKey` and writes `nextRecord`.

## 3. Complete Custom Store Example

**File:** `src/custom-storage-adapter.ts`

```ts
import type { RevocationStore } from "@rovixjs/auth";
import {
  RefreshTokenService,
  type ConsumeAndRotateParams,
  type ConsumeAndRotateResult,
  type RefreshTokenRecord,
  type RefreshTokenStore,
} from "@rovixjs/auth-jwt";
import { SessionService, type SessionRecord, type SessionStore } from "@rovixjs/auth-session";

// Example database-backed adapter skeleton (replace Map with Drizzle/Prisma/Redis calls)
class CustomSqlRefreshStore implements RefreshTokenStore {
  readonly #rows = new Map<string, RefreshTokenRecord>();
  readonly #revokedFamilies = new Set<string>();

  async createToken(record: RefreshTokenRecord): Promise<void> {
    this.#rows.set(record.tokenHash, record);
  }

  async getTokenByHash(tokenHash: string): Promise<RefreshTokenRecord | undefined> {
    return this.#rows.get(tokenHash);
  }

  async consumeAndRotate(params: ConsumeAndRotateParams): Promise<ConsumeAndRotateResult> {
    const existing = this.#rows.get(params.currentTokenHash);
    if (existing === undefined) {
      return { status: "not_found" };
    }
    if (this.#revokedFamilies.has(existing.familyId) || existing.status === "revoked") {
      return { record: existing, status: "revoked" };
    }
    if (existing.status === "rotated") {
      await this.revokeFamily(existing.familyId, params.nowMs, "reuse_detected");
      return { familyRevoked: true, record: existing, status: "reuse_detected" };
    }
    if (params.nowMs >= existing.expiresAtMs) {
      return { record: existing, status: "expired" };
    }
    const previous: RefreshTokenRecord = {
      ...existing,
      replacedByTokenId: params.nextRecord.tokenId,
      rotatedAtMs: params.nowMs,
      status: "rotated",
    };
    this.#rows.set(existing.tokenHash, previous);
    this.#rows.set(params.nextRecord.tokenHash, params.nextRecord);
    return { current: params.nextRecord, previous, status: "rotated" };
  }

  async revokeTokenByHash(tokenHash: string, nowMs: number, reason = "revoked"): Promise<void> {
    const existing = this.#rows.get(tokenHash);
    if (existing !== undefined) {
      this.#rows.set(tokenHash, {
        ...existing,
        revokedAtMs: nowMs,
        revokedReason: reason,
        status: "revoked",
      });
    }
  }

  async revokeFamily(familyId: string, nowMs: number, reason = "family_revoked"): Promise<void> {
    this.#revokedFamilies.add(familyId);
    for (const [hash, rec] of this.#rows.entries()) {
      if (rec.familyId === familyId) {
        this.#rows.set(hash, {
          ...rec,
          revokedAtMs: nowMs,
          revokedReason: reason,
          status: "revoked",
        });
      }
    }
  }

  async revokeUser(userId: string, nowMs: number, reason = "user_revoked"): Promise<number> {
    const families = new Set<string>();
    for (const rec of this.#rows.values()) {
      if (rec.userId === userId) {
        families.add(rec.familyId);
      }
    }
    for (const fid of families) {
      await this.revokeFamily(fid, nowMs, reason);
    }
    return families.size;
  }
}

class CustomSessionStore implements SessionStore {
  readonly #records = new Map<string, SessionRecord>();
  get(key: string) {
    return this.#records.get(key);
  }
  set(record: SessionRecord) {
    this.#records.set(record.id, record);
  }
  delete(key: string) {
    this.#records.delete(key);
  }
}

const customRefresh = new RefreshTokenService({ store: new CustomSqlRefreshStore() });
const customSessions = new SessionService({
  cookie: { secure: false },
  store: new CustomSessionStore(),
});

const issued = await customRefresh.issue({ userId: "u-1" });
const rotated = await customRefresh.rotate(issued.refreshToken);
const session = await customSessions.createSession({ userId: "u-1" });
console.log(
  "Custom refresh gen:",
  rotated.record.generation,
  "Session user:",
  session.record.userId,
);

void (null as unknown as RevocationStore);
```
