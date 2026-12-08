# Production Authentication Checklist

Use this checklist before deploying any **RovixJS** service with authentication and authorization enabled.

## 1. Cryptography & Key Management

- [ ] **Strong JWT Keys**: Use `>= 32` byte secrets for `HS256` (`>= 48` for `HS384`, `>= 64` for `HS512`) or `EdDSA` / `ES256` / `RS256` asymmetric keypairs.
- [ ] **Explicit Algorithm Allowlist**: Configure `algorithms: ["EdDSA"]` (or your exact chosen algorithm); never accept untrusted token header algorithms or `alg: "none"`.
- [ ] **Issuer & Audience Pinning**: Set explicit `issuer` and `audience` on `JwtAuthService`.
- [ ] **Key Rotation Ready**: Configure `kid` on `signingKey` and keep prior active public keys in `verificationKeys` until all outstanding tokens expire.
- [ ] **Argon2id Passwords**: Use `algorithm: "argon2id"` (OWASP memory `>= 19456` KiB) on Node `>= 24.7` or with `@node-rs/argon2`; never silently downgrade weak hashes.

## 2. Durable, Atomic Storage

- [ ] **No In-Memory Production Stores**: Replace `InMemoryRefreshTokenStore`, `InMemorySessionStore`, and `InMemoryRevocationStore` with PostgreSQL, Redis, or another durable shared store.
- [ ] **Atomic Refresh Rotation**: Ensure `RefreshTokenStore.consumeAndRotate` executes atomically in a DB transaction or Redis Lua script so concurrent requests cannot create multiple valid token descendants.
- [ ] **Hashed Tokens at Rest**: Store SHA-256 hashes of refresh tokens (`hashRefreshToken`) and session IDs (`hashSessionId`), never raw bearer secrets.

## 3. Cookies, Transport & CSRF

- [ ] **HTTPS Required**: Terminate TLS before production traffic and keep `Secure: true` on all auth cookies (`resolveAuthCookieOptions` enforces this in `NODE_ENV=production`).
- [ ] **CSRF Protection**: Pair cookie-based session or cookie-JWT endpoints with `@rovixjs/security`'s `csrf()` middleware on mutating methods; `SameSite=Lax` alone does not prevent every CSRF scenario.
- [ ] **CORS Credentials**: Never combine `origin: "*"` with `credentials: true` (rejected by `@rovixjs/security` `cors()`).

## 4. Abuse Protection, Logging & Infrastructure Boundaries

- [ ] **Rate Limiting**: Apply `@rovixjs/security` `rateLimit()` (with `RedisRateLimitStore` in multi-worker clusters) on `/register`, `/login`, `/refresh`, and password reset endpoints.
- [ ] **Anti-Enumeration**: Return identical `401` messages for unknown email vs wrong password on `/login`.
- [ ] **Redaction**: Configure `secretPaths` and `@rovixjs/logger-pino` redaction so `authorization`, `cookie`, `set-cookie`, `password`, and `refreshToken` never appear in logs or RFC 7807 error payloads.
- [ ] **Edge WAF & DDoS (`ADR-019`)**: Application-layer rate limiters protect worker resources only; pair with CDN/WAF/load-balancer DDoS protections at the network edge.

## 5. Startup Verification Snippet

**File:** `src/prod-auth-check.ts`

```ts
import { resolveAuthCookieOptions } from "@rovixjs/http";
import { createJwtAuth } from "@rovixjs/auth-jwt";

const prodCookie = resolveAuthCookieOptions({ environment: "production" });
const prodJwt = createJwtAuth({
  algorithms: ["HS256"],
  audience: "prod-api",
  clockTolerance: 5,
  expiresIn: "10m",
  issuer: "auth.example.com",
  secret: "production-secret-from-kms-minimum-32-bytes!",
});

console.log("Prod cookie secure:", prodCookie.secure, "JWT algs:", prodJwt.allowedAlgorithms);
```
