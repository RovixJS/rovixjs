# Phase 14 Delivery Report: Authentication & Authorization Ecosystem

- **Date**: 2026-12-06
- **ADR**: `ADR-041`
- **Branch**: `dev`

## Scope Delivered

1. **Secure Cookie Utilities (`@rovixjs/http`, re-exported by `@rovixjs/node`)**:
   - `serializeCookie`, `serializeDeletedCookie`, `parseCookies`, `parseRequestCookies`, `resolveAuthCookieOptions`, `appendSetCookie`, `withCookie`, `withoutCookie`.
   - RFC 6265 token validation, CR/LF/control-character injection protection, `__Host-` / `__Secure-` / `SameSite=None` enforcement, prototype-pollution-safe null-prototype parsing, and production `Secure: true` enforcement.
2. **Core Authentication & Authorization (`@rovixjs/auth`)**:
   - Contracts (`AuthPrincipal`, `AuthStrategy`, `AuthenticationResult`, `SubjectAccessResolver`, `RevocationStore`).
   - Non-destructive `WeakMap` principal attachment + request-scoped DI `AUTH_CONTEXT_TOKEN`.
   - Hardened credential extractors (`extractBearerToken`, `extractCookieToken`, `extractHeaderToken`, `composeExtractors`).
   - Password hashing (`PasswordHasherService`, `createPasswordHasher`, `hashPassword`, `verifyPassword`, `needsPasswordRehash`) supporting Argon2id (native `node:crypto.argon2` on Node `>= 24.7` or optional `@node-rs/argon2`/`argon2` peer) and `scrypt`, with strict no-silent-downgrade guarantees.
   - Guards & RBAC/Permission policies (`authenticate`, `optionalAuthenticate`, `AuthService`, `AuthGuard`, `RbacPolicy`, `AuthorizationService`, `AuthorizationGuard`, `requireAuth`, `requireRole`, `requireRoles`, `requirePermission`, `requirePermissions`, `requirePolicy`, `authorize`).
   - `InMemoryRevocationStore` (dev/testing) and `createAuthFeature`.
3. **JWT & Refresh-Token Rotation (`@rovixjs/auth-jwt`)**:
   - `JwtAuthService` / `createJwtAuth` backed by `jose`, supporting HS256/384/512, RS*/PS*/ES*/EdDSA, explicit algorithm allowlisting, algorithm-confusion defense, `jwk`/`jku`/`x5u` rejection, `kid` key rotation, deterministic clock support, and revocation integration.
   - `RefreshTokenService` / `createRefreshTokenManager` with SHA-256 hashed opaque tokens, atomic `consumeAndRotate` contract, family/generation tracking, reuse/replay detection with automatic family revocation, and `InMemoryRefreshTokenStore` (dev/testing).
4. **Session Authentication (`@rovixjs/auth-session`)**:
   - `SessionService` / `createSessionManager`, `SessionStore`, `InMemorySessionStore` (dev/testing), 256-bit session IDs stored as SHA-256 hashes, idle + absolute timeouts, sliding renewal, fixation-safe `regenerateSession`, `destroyAllUserSessions`, `createSessionStrategy`, `sessionMiddleware`, and `createSessionAuthFeature`.
5. **Authentication Testing (`@rovixjs/auth-testing`)**:
   - `createTestJwtHarness`, `createTestSessionHarness`, `createFakeAuthStrategy`, `createTestPrincipal`, `createTestAuthContext`, `createTestRsaKeyPair`, `createTestEcKeyPair`, `createTestEd25519KeyPair`, `extractSetCookies`, and `buildCookieHeader`.
6. **Real-World Integration Fixture & Guides**:
   - Isolated fixture in `tests/fixtures/phase14-auth-integration/` and comprehensive test suite in `tests/phase14-auth-integration.test.ts` plus unit/security suites (`tests/auth-cookies.test.ts`, `tests/auth-core.test.ts`, `tests/auth-jwt.test.ts`, `tests/auth-session.test.ts`).
   - 15 developer guides in `docs/guides/` and package READMEs for all four new packages plus `@rovixjs/http`.
