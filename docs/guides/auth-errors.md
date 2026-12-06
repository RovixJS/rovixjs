# Common Authentication Errors

RovixJS distinguishes **configuration/startup errors** (`AuthConfigurationError`), **authentication errors** (`401`, `AuthenticationError` / `JwtVerificationError` / `RefreshTokenError` / `SessionError`), and **authorization errors** (`403`, `AuthorizationError`).

## 1. Error Reference Table

| Code                                          | HTTP Status | Error Class              | Common Cause & Fix                                                                                   |
| :-------------------------------------------- | :---------- | :----------------------- | :--------------------------------------------------------------------------------------------------- |
| `ROVIX_AUTH_UNAUTHENTICATED`                  | `401`       | `AuthenticationError`    | Missing or invalid credentials; check `Authorization: Bearer ...` or session cookie.                 |
| `ROVIX_AUTH_INVALID_SCHEME`                   | `401`       | `AuthenticationError`    | Caller sent `Basic` or non-`Bearer` scheme to a Bearer extractor.                                    |
| `ROVIX_AUTH_MALFORMED_CREDENTIALS`            | `401`       | `AuthenticationError`    | Duplicate headers, internal whitespace, or control characters in token.                              |
| `ROVIX_AUTH_JWT_EXPIRED`                      | `401`       | `JwtVerificationError`   | Access token `exp` passed; rotate using refresh token.                                               |
| `ROVIX_AUTH_JWT_INVALID_SIGNATURE`            | `401`       | `JwtVerificationError`   | Token tampered or signed with wrong key.                                                             |
| `ROVIX_AUTH_JWT_INVALID_ALGORITHM`            | `401`       | `JwtVerificationError`   | `alg=none`, algorithm confusion, or `alg` not in `algorithms` allowlist.                             |
| `ROVIX_AUTH_JWT_INVALID_ISSUER` / `_AUDIENCE` | `401`       | `JwtVerificationError`   | `iss` or `aud` claim mismatch.                                                                       |
| `ROVIX_AUTH_JWT_KEY_NOT_FOUND`                | `401`       | `JwtVerificationError`   | Unknown `kid` header in `verificationKeys`.                                                          |
| `ROVIX_AUTH_JWT_REVOKED`                      | `401`       | `JwtVerificationError`   | `jti` or user revoked in `RevocationStore`.                                                          |
| `ROVIX_AUTH_REFRESH_REUSE_DETECTED`           | `401`       | `RefreshTokenReuseError` | Previously rotated refresh token replayed; entire family revoked.                                    |
| `ROVIX_AUTH_SESSION_INVALID`                  | `401`       | `SessionError`           | Missing, expired, or logged-out session ID.                                                          |
| `ROVIX_AUTH_FORBIDDEN_ROLE`                   | `403`       | `AuthorizationError`     | Authenticated user lacks required role.                                                              |
| `ROVIX_AUTH_FORBIDDEN_PERMISSION`             | `403`       | `AuthorizationError`     | Authenticated user lacks required permission.                                                        |
| `ROVIX_AUTH_FORBIDDEN_POLICY`                 | `403`       | `AuthorizationError`     | Custom `requirePolicy` predicate returned `false`.                                                   |
| `ROVIX_AUTH_ARGON2_UNAVAILABLE`               | Startup     | `AuthConfigurationError` | Node `< 24.7` without `@node-rs/argon2` / `argon2` peer; install peer or pass `algorithm: "scrypt"`. |
| `ROVIX_AUTH_JWT_WEAK_SECRET`                  | Startup     | `AuthConfigurationError` | Symmetric HMAC secret shorter than algorithm minimum (`32`/`48`/`64` bytes).                         |
| `ROVIX_AUTH_SESSION_INSECURE_COOKIE`          | Startup     | `AuthConfigurationError` | `cookie.secure: false` passed in production without `allowInsecureInProduction: true`.               |

## 2. Diagnostic Inspection Example

**File:** `src/auth-errors-example.ts`

```ts
import { AuthConfigurationError, AuthenticationError, AuthorizationError } from "@rovixjs/auth";
import { createJwtAuth } from "@rovixjs/auth-jwt";
import { createHttpErrorHandler, type HttpRequest } from "@rovixjs/http";

try {
  createJwtAuth({ secret: "too-short" });
} catch (err) {
  if (err instanceof AuthConfigurationError) {
    console.log("Startup config error:", err.code);
  }
}

const handler = createHttpErrorHandler({ environment: "production" });
const req: HttpRequest = {
  body: (async function* () {})(),
  headers: {},
  method: "GET",
  signal: new AbortController().signal,
  url: "/admin",
};

const unauthRes = await handler(new AuthenticationError(), req);
const forbidRes = await handler(new AuthorizationError(), req);
console.log("401 Problem Details:", unauthRes.statusCode, JSON.parse(String(unauthRes.body)).code);
console.log("403 Problem Details:", forbidRes.statusCode, JSON.parse(String(forbidRes.body)).code);
```
