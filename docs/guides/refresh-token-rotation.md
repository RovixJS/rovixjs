# Refresh-Token Rotation

## 1. What It Does

`RefreshTokenService` (`createRefreshTokenManager`) issues high-entropy opaque refresh tokens, stores only SHA-256 hashes (`hashRefreshToken`), tracks token families and generations, detects token reuse/replay, and revokes compromised token families.

## 2. When to Use It

Use refresh-token rotation alongside short-lived JWT access tokens so clients stay signed in without extending access-token lifetimes or losing revocation control.

## 3. Installation

```bash
pnpm add @rovixjs/auth @rovixjs/auth-jwt
```

## 4. Required File Structure

```text
my-api/
└── src/
    ├── auth/refresh-store.ts   # Production DB/Redis RefreshTokenStore
    └── auth/auth.feature.ts
```

## 5. Configuration & Atomicity Contract

Production implementations of `RefreshTokenStore` **must** execute `consumeAndRotate` atomically (e.g., PostgreSQL `UPDATE ... WHERE token_hash = $1 AND status = 'active' RETURNING *` inside a transaction, or an atomic Redis Lua script) so concurrent refresh requests can never produce two active descendants.

## 6. Complete Functional & Class Examples

**File:** `src/refresh-rotation-example.ts`

```ts
import {
  InMemoryRefreshTokenStore,
  RefreshTokenReuseError,
  RefreshTokenService,
  createRefreshTokenManager,
} from "@rovixjs/auth-jwt";
import { createFakeClock } from "@rovixjs/testing";

const clock = createFakeClock();
const store = new InMemoryRefreshTokenStore({ cleanupIntervalMs: 0, clock: () => clock.now() });

// Functional factory
const manager = createRefreshTokenManager({
  clock: () => clock.now(),
  familyTtlMs: 7 * 24 * 60 * 60 * 1000,
  store,
  ttlMs: 24 * 60 * 60 * 1000,
});

// Class-based equivalent
const service = new RefreshTokenService({ clock: () => clock.now(), store });

const gen1 = await manager.issue({ deviceId: "web-chrome", userId: "user-9" });
const gen2 = await service.rotate(gen1.refreshToken);
console.log("Rotated generation:", gen1.record.generation, "->", gen2.record.generation);

// Replaying gen1 triggers automatic family revocation
try {
  await manager.rotate(gen1.refreshToken);
} catch (err) {
  console.log(
    "Reuse caught:",
    err instanceof RefreshTokenReuseError,
    store.getFamily(gen1.record.familyId)?.revoked,
  );
}

store.dispose();
```

## 7. Security Notes & Production Considerations

- `InMemoryRefreshTokenStore` is strictly for local development and testing; it does not persist across restarts or synchronize across multiple Node.js processes.
- Raw refresh tokens are returned once at issuance/rotation and never stored; only SHA-256 hashes are persisted.
- Always expose a logout endpoint that calls `refresh.revoke(token)` and a logout-all endpoint calling `refresh.revokeAllForUser(userId)`.
