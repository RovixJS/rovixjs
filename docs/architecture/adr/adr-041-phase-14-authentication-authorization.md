# ADR-041: Phase 14 Authentication and Authorization Ecosystem

- **Status**: Accepted
- **Date**: 2026-12-06
- **Related Requirements**: `PKG-010`, `PKG-015`, `PKG-016`, `VISION-001`–`VISION-010`, `ARCH-001`–`ARCH-010`, `OPEN-007`

## Context

RovixJS requires a modular, database-independent, production-oriented authentication and authorization ecosystem covering JWT access tokens, atomic refresh-token rotation, stateful sessions, password hashing, request guards, RBAC, permissions, secure cookies, revocation, and deterministic testing harnesses without coupling `@rovixjs/core` to authentication or vendor libraries.

## Decision

1. **Modular Package Boundaries**:
   - Extend `@rovixjs/http` (and re-export from `@rovixjs/node`) with zero-dependency RFC 6265 secure cookie utilities (`serializeCookie`, `serializeDeletedCookie`, `parseCookies`, `resolveAuthCookieOptions`, `withCookie`, `withoutCookie`).
   - Add `@rovixjs/auth` (zero third-party runtime dependencies; optional `@node-rs/argon2` / `argon2` peer for Node `< 24.7`) providing core contracts, Argon2id/scrypt password hashing, credential extractors, `authenticate` / `optionalAuthenticate` / `AuthGuard`, RBAC & permission guards (`RbacPolicy`, `AuthorizationService`, `AuthorizationGuard`, `requireRole`, `requirePermission`, `requirePermissions`, `requirePolicy`, `authorize`), WeakMap principal context (`getAuthPrincipal`), and `RevocationStore`.
   - Add `@rovixjs/auth-jwt` using `jose` (`6.3.0`, zero transitive dependencies) for JWT signing/verification with strict algorithm allowlisting, algorithm-confusion rejection, `kid` key rotation, and atomic `RefreshTokenStore` / `RefreshTokenService` rotation with reuse/replay detection.
   - Add `@rovixjs/auth-session` (zero third-party runtime dependencies) providing `SessionStore`, `SessionService` (256-bit IDs, SHA-256 storage keys, idle + absolute expiration, fixation-safe `regenerateSession`, logout-all-devices), `createSessionStrategy`, and `sessionMiddleware`.
   - Add `@rovixjs/auth-testing` providing fake-clock JWT and session harnesses, fake strategies, test principals, and `Set-Cookie` test helpers.
2. **Database Independence & Functional/Class Parity**:
   - All storage contracts (`RefreshTokenStore`, `SessionStore`, `RevocationStore`, `SubjectAccessResolver`) are ORM-agnostic. In-memory implementations are explicitly labeled for development/testing only.
   - Both functional factories/middleware and class-based DI services (`static readonly inject`) achieve full feature parity without decorators or `reflect-metadata`.
3. **No Silent Cryptographic Downgrades**:
   - Password hashing defaults to `"argon2id"` (native `node:crypto.argon2` on Node `>= 24.7.0`, or optional peer driver) and throws `AuthConfigurationError` if unavailable rather than silently downgrading to `scrypt`.
   - Production authentication cookies throw if `secure: false` is configured without explicit `allowInsecureInProduction: true`.

## Consequences

- `@rovixjs/core` retains zero dependencies and zero awareness of authentication or HTTP.
- Applications select only the auth packages they need (JWT, sessions, or custom strategies) and plug in Drizzle, Prisma, Mongoose, PostgreSQL, or Redis via explicit storage interfaces.
- Documentation, package validation, and isolated Phase 14 consumer fixtures verify public exports and strict NodeNext ESM behavior.
