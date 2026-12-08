# JWT Authentication

## 1. What It Does

`@rovixjs/auth-jwt` provides standards-compliant JWT access-token issuance and verification built on `jose`, enforcing explicit algorithm allowlisting, key-type validation, `kid` key rotation, claim checks (`iss`, `aud`, `exp`, `nbf`, `sub`, `jti`), and revocation hooks.

## 2. When to Use It

Use JWT access tokens for stateless API authorization, short-lived bearer credentials (`5m`–`15m`), and multi-service verification with asymmetric keys (`EdDSA`, `ES256`, `RS256`).

## 3. Installation

```bash
pnpm add @rovixjs/auth @rovixjs/auth-jwt
```

## 4. Required File Structure

```text
my-api/
└── src/
    ├── auth/jwt.ts
    └── app.ts
```

## 5. Configuration & Key Management

- **Recommended Algorithms**: `EdDSA` (Ed25519) or `ES256` (P-256) for asymmetric verification across services; `HS256` (`>= 32` byte secret) for single-service symmetric tokens.
- **No Algorithm Fallback**: `alg: "none"` and mismatched key/algorithm combinations (e.g., signing `HS256` with an RSA public key) are rejected.
- **Untrusted Headers Rejected**: Tokens embedding `jwk`, `jku`, or `x5u` headers are rejected before verification.

## 6. Complete Functional & Class Examples

**File:** `src/jwt-example.ts`

```ts
import { generateKeyPairSync } from "node:crypto";

import { authenticate, getAuthPrincipal } from "@rovixjs/auth";
import {
  JWT_AUTH_TOKEN,
  JwtAuthService,
  createJwtAuth,
  createJwtAuthFeature,
  createJwtStrategy,
  type JwtPrincipal,
} from "@rovixjs/auth-jwt";
import { createApp } from "@rovixjs/node";
import { withTestServer } from "@rovixjs/testing";

const keyV1 = generateKeyPairSync("ed25519");
const keyV2 = generateKeyPairSync("ed25519");

// Functional API with key rotation (signs with k2, verifies k1 and k2)
const jwtFunctional = createJwtAuth({
  algorithms: ["EdDSA"],
  audience: "orders-api",
  clockTolerance: 5,
  expiresIn: "15m",
  issuer: "auth.rovixjs.dev",
  signingKey: { algorithm: "EdDSA", key: keyV2.privateKey, kid: "k2" },
  verificationKeys: {
    k1: keyV1.publicKey,
    k2: keyV2.publicKey,
  },
});

const legacySigner = createJwtAuth({
  signingKey: { algorithm: "EdDSA", key: keyV1.privateKey, kid: "k1" },
  verificationKeys: { k1: keyV1.publicKey },
});

// Class-based DI service via createJwtAuthFeature
class TokenInspector {
  static readonly inject = [JWT_AUTH_TOKEN] as const;
  readonly #jwt: JwtAuthService;

  constructor(jwt: JwtAuthService) {
    this.#jwt = jwt;
  }

  async inspect(token: string) {
    return this.#jwt.verifyAccessToken<{ tier?: string }>(token);
  }
}

const app = createApp({
  features: [createJwtAuthFeature({ jwt: jwtFunctional })],
  observability: false,
  providers: [TokenInspector],
  rateLimit: false,
});

app.get("/orders", { middleware: [authenticate(createJwtStrategy(jwtFunctional))] }, (ctx) => {
  const principal = getAuthPrincipal<JwtPrincipal<{ readonly tier?: string }>>(ctx);
  return ctx.json({ subject: principal.subject, tier: principal.claims?.tier });
});

await withTestServer(app, async ({ client }) => {
  const oldToken = await legacySigner.signAccessToken({
    claims: { tier: "pro" },
    issuer: "auth.rovixjs.dev",
    audience: "orders-api",
    subject: "user-1",
  });
  const inspector = app.container?.get(TokenInspector);
  const inspected = await inspector?.inspect(oldToken);
  const res = await client.get("/orders", { headers: { authorization: `Bearer ${oldToken}` } });
  console.log("Verified rotated kid:", inspected?.header["kid"], res.statusCode, res.json());
});
```

## 7. Error Handling & Testing Example

- Verification failures throw `JwtVerificationError` (`401`) with codes `ROVIX_AUTH_JWT_EXPIRED`, `ROVIX_AUTH_JWT_INVALID_SIGNATURE`, `ROVIX_AUTH_JWT_INVALID_ALGORITHM`, `ROVIX_AUTH_JWT_INVALID_ISSUER`, `ROVIX_AUTH_JWT_INVALID_AUDIENCE`, `ROVIX_AUTH_JWT_KEY_NOT_FOUND`, and `ROVIX_AUTH_JWT_REVOKED`.
- Never log `Authorization` headers or raw JWTs; use `@rovixjs/logger-pino` redaction defaults.

## 8. Production Considerations

- Store signing keys in a secrets manager or KMS and rotate via `kid` before retiring old `verificationKeys`.
- Keep access token `expiresIn` short (`5m`–`15m`) and pair with refresh-token rotation or a `RevocationStore` when immediate logout is required.
