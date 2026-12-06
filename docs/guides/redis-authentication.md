# Redis Authentication Adapters

## 1. What It Does

`@rovixjs/storage-redis` implements all three Phase 14 authentication storage contracts over Redis:

- `RedisRefreshTokenStore` (`RefreshTokenStore`) with atomic Lua `consumeAndRotate` and automatic family revocation on reuse detection.
- `RedisSessionStore` (`SessionStore`) with TTL expiration, user-session indexing, atomic fixation-safe `rotate`, and `deleteByUserId`.
- `RedisRevocationStore` (`RevocationStore`) with TTL-bound JTI revocation and monotonic Lua `MAX` user revocation.

## 2. When to Use It

Use Redis authentication adapters when deploying horizontally scaled APIs with `@rovixjs/auth`, `@rovixjs/auth-jwt`, or `@rovixjs/auth-session`.

## 3. Installation

```bash
pnpm add @rovixjs/auth @rovixjs/auth-jwt @rovixjs/auth-session @rovixjs/storage-redis ioredis
```

## 4. Configuration & Working Example

**File:** `src/redis-auth-example.ts`

```ts
import { createAuthFeature } from "@rovixjs/auth";
import { JwtAuthService, RefreshTokenService, createJwtStrategy } from "@rovixjs/auth-jwt";
import { SessionService, createSessionStrategy } from "@rovixjs/auth-session";
import { createApp } from "@rovixjs/node";
import {
  RedisRefreshTokenStore,
  RedisRevocationStore,
  RedisSessionStore,
  createInMemoryRedisServer,
  createRedisClient,
} from "@rovixjs/storage-redis";
import { withTestServer } from "@rovixjs/testing";

const redisServer = createInMemoryRedisServer();
const redisA = createRedisClient({ client: redisServer.createClient(), keyPrefix: "auth:" });
const redisB = createRedisClient({ client: redisServer.createClient(), keyPrefix: "auth:" });

const revStoreA = new RedisRevocationStore({ manager: redisA });
const revStoreB = new RedisRevocationStore({ manager: redisB });
const rtStoreA = new RedisRefreshTokenStore({ manager: redisA });
const rtStoreB = new RedisRefreshTokenStore({ manager: redisB });
const sessStoreA = new RedisSessionStore({ manager: redisA });

const jwtA = new JwtAuthService({
  algorithm: "HS256",
  revocationStore: revStoreA,
  secret: "replace-with-32-byte-minimum-secret-key!",
});
const jwtB = new JwtAuthService({
  algorithm: "HS256",
  revocationStore: revStoreB,
  secret: "replace-with-32-byte-minimum-secret-key!",
});

const refreshA = new RefreshTokenService({ store: rtStoreA });
const refreshB = new RefreshTokenService({ store: rtStoreB });
const sessionsA = new SessionService({
  cookie: { allowInsecureInProduction: true, secure: false },
  revocationStore: revStoreA,
  store: sessStoreA,
});

const appB = createApp({
  features: [
    createAuthFeature({
      passwordHasher: { algorithm: "scrypt" },
      revocationStore: revStoreB,
      strategies: [createJwtStrategy(jwtB), createSessionStrategy(sessionsA)],
    }),
  ],
  observability: false,
  rateLimit: false,
});

await withTestServer(appB, async () => {
  const issued = await refreshA.issue({ userId: "user-1" });
  const rotatedOnB = await refreshB.rotate(issued.refreshToken);
  const token = await jwtA.signAccessToken({ subject: "user-1" });
  const verifiedOnB = await jwtB.verifyAccessToken(token);
  console.log(
    "Rotated generation:",
    rotatedOnB.record.generation,
    "Verified sub:",
    verifiedOnB.principal.subject,
  );
});

await redisA.close();
await redisB.close();
```

## 5. Failure, Security & Performance Notes

- **Fail closed**: If Redis disconnects, token verification/rotation/session lookup fail closed—never silently admitting expired or revoked credentials.
- **Security**: Only SHA-256 digests (`tokenHash` and hashed `sessionId`) are persisted in Redis; raw refresh tokens and session IDs are never stored.
- **Performance**: `consumeAndRotate`, `revokeFamily`, `SessionStore.rotate`, and `revokeUser` execute in single atomic Lua round-trips.
- **Production**: Enable Redis AOF persistence or pair with PostgreSQL if refresh-token families must survive volatile cache restarts.
