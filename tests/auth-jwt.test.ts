import {
  AuthConfigurationError,
  InMemoryRevocationStore,
  authenticate,
  getAuthPrincipal,
} from "@rovixjs/auth";
import {
  InMemoryRefreshTokenStore,
  JwtAuthService,
  JwtVerificationError,
  RefreshTokenError,
  RefreshTokenReuseError,
  RefreshTokenService,
  createJwtAuth,
  createJwtAuthFeature,
  createJwtStrategy,
  createRefreshTokenManager,
} from "@rovixjs/auth-jwt";
import {
  DEFAULT_TEST_JWT_SECRET,
  createTestEcKeyPair,
  createTestEd25519KeyPair,
  createTestJwtHarness,
  createTestRsaKeyPair,
} from "@rovixjs/auth-testing";
import { createApp } from "@rovixjs/node";
import { createFakeClock, withTestServer } from "@rovixjs/testing";
import { SignJWT } from "jose";
import { describe, expect, it } from "vitest";

describe("JWT Authentication & Refresh-Token Rotation (@rovixjs/auth-jwt)", () => {
  describe("JWT Signing, Verification & Security Defenses", () => {
    it("issues and verifies HS256 JWTs with typed custom claims, issuer, audience, and clock tolerance", async () => {
      const clock = createFakeClock(Date.UTC(2026, 5, 1, 12, 0, 0));
      const jwt = createJwtAuth({
        algorithm: "HS256",
        audience: "billing-api",
        clock: () => clock.now(),
        clockTolerance: 5,
        expiresIn: "5m",
        issuer: "auth.example.com",
        secret: DEFAULT_TEST_JWT_SECRET,
      });

      const issued = await jwt.issueAccessToken({
        claims: { email: "ada@example.com", tier: "pro" },
        permissions: ["invoices.read"],
        roles: ["member"],
        subject: "user-42",
        tenantId: "tenant-9",
      });

      expect(issued.jti).toBeDefined();
      const verified = await jwt.verifyAccessToken<{ email: string; tier: string }>(issued.token);

      expect(verified.principal.authMethod).toBe("jwt");
      expect(verified.principal.subject).toBe("user-42");
      expect(verified.principal.roles).toEqual(["member"]);
      expect(verified.principal.permissions).toEqual(["invoices.read"]);
      expect(verified.principal.tenantId).toBe("tenant-9");
      expect(verified.principal.claims?.email).toBe("ada@example.com");
      expect(verified.principal.claims?.tier).toBe("pro");

      // Advance within clockTolerance (5m + 3s) -> still valid
      clock.advanceBy(303_000);
      await expect(jwt.verifyAccessToken(issued.token)).resolves.toBeDefined();

      // Advance past clockTolerance (5m + 6s) -> expired
      clock.advanceBy(4_000);
      await expect(jwt.verifyAccessToken(issued.token)).rejects.toMatchObject({
        code: "ROVIX_AUTH_JWT_EXPIRED",
        statusCode: 401,
      });
    });

    it("validates not-before (nbf), issuer, audience, invalid signatures, and malformed tokens", async () => {
      const clock = createFakeClock(Date.UTC(2026, 5, 1, 12, 0, 0));
      const jwt = createJwtAuth({
        audience: "api-a",
        clock: () => clock.now(),
        clockTolerance: 0,
        expiresIn: "15m",
        issuer: "iss-a",
        secret: DEFAULT_TEST_JWT_SECRET,
      });

      const futureNbf = await jwt.signAccessToken({
        notBefore: 60,
        subject: "user-1",
      });
      await expect(jwt.verifyAccessToken(futureNbf)).rejects.toMatchObject({
        code: "ROVIX_AUTH_JWT_NOT_BEFORE",
      });

      clock.advanceBy(61_000);
      await expect(jwt.verifyAccessToken(futureNbf)).resolves.toBeDefined();

      const wrongIssuer = createJwtAuth({
        audience: "api-a",
        clock: () => clock.now(),
        issuer: "iss-other",
        secret: DEFAULT_TEST_JWT_SECRET,
      });
      const tokWrongIss = await wrongIssuer.signAccessToken({ subject: "u1" });
      await expect(jwt.verifyAccessToken(tokWrongIss)).rejects.toMatchObject({
        code: "ROVIX_AUTH_JWT_INVALID_ISSUER",
      });

      const wrongAud = createJwtAuth({
        audience: "api-other",
        clock: () => clock.now(),
        issuer: "iss-a",
        secret: DEFAULT_TEST_JWT_SECRET,
      });
      const tokWrongAud = await wrongAud.signAccessToken({ subject: "u1" });
      await expect(jwt.verifyAccessToken(tokWrongAud)).rejects.toMatchObject({
        code: "ROVIX_AUTH_JWT_INVALID_AUDIENCE",
      });

      const otherSecretJwt = createJwtAuth({
        audience: "api-a",
        clock: () => clock.now(),
        issuer: "iss-a",
        secret: "completely-different-32-byte-secret-key!",
      });
      const badSigToken = await otherSecretJwt.signAccessToken({ subject: "u1" });
      await expect(jwt.verifyAccessToken(badSigToken)).rejects.toMatchObject({
        code: "ROVIX_AUTH_JWT_INVALID_SIGNATURE",
      });

      await expect(jwt.verifyAccessToken("not.a.valid.jwt")).rejects.toThrow(JwtVerificationError);
      await expect(jwt.verifyAccessToken("")).rejects.toMatchObject({
        code: "ROVIX_AUTH_JWT_MALFORMED",
      });
    });

    it("rejects alg=none, algorithm confusion (HMAC with RSA public key), and embedded JWK headers", async () => {
      const rsa = createTestRsaKeyPair();
      const rsaJwt = new JwtAuthService({
        algorithm: "RS256",
        algorithms: ["RS256"],
        privateKey: rsa.privateKey,
        publicKey: rsa.publicKey,
      });

      // Reject alg: none token
      const headerNone = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString(
        "base64url",
      );
      const payload = Buffer.from(JSON.stringify({ exp: 9_999_999_999, sub: "attacker" })).toString(
        "base64url",
      );
      await expect(rsaJwt.verifyAccessToken(`${headerNone}.${payload}.`)).rejects.toMatchObject({
        code: "ROVIX_AUTH_JWT_INVALID_ALGORITHM",
      });

      // Reject HS256 token signed with public key PEM (algorithm confusion attack)
      const pubPemBytes = rsa.publicKey.export({ format: "pem", type: "spki" });
      const forgedHs256 = await new SignJWT({ sub: "admin" })
        .setProtectedHeader({ alg: "HS256", typ: "JWT" })
        .setExpirationTime("10m")
        .sign(typeof pubPemBytes === "string" ? Buffer.from(pubPemBytes) : pubPemBytes);
      await expect(rsaJwt.verifyAccessToken(forgedHs256)).rejects.toMatchObject({
        code: "ROVIX_AUTH_JWT_INVALID_ALGORITHM",
      });

      // Reject embedded jwk header injection
      const withEmbeddedJwk = await new SignJWT({ sub: "admin" })
        .setProtectedHeader({
          alg: "RS256",
          jwk: { kty: "RSA", n: "abc", e: "AQAB" },
          typ: "JWT",
        })
        .setExpirationTime("10m")
        .sign(rsa.privateKey);
      await expect(rsaJwt.verifyAccessToken(withEmbeddedJwk)).rejects.toMatchObject({
        code: "ROVIX_AUTH_JWT_UNTRUSTED_HEADER",
      });

      // Reject weak symmetric secret or mismatched key/algorithm at startup
      expect(
        () =>
          new JwtAuthService({
            algorithm: "HS256",
            secret: "too-short",
          }),
      ).toThrow(AuthConfigurationError);

      expect(
        () =>
          new JwtAuthService({
            algorithm: "RS256",
            secret: DEFAULT_TEST_JWT_SECRET,
          }),
      ).toThrow(AuthConfigurationError);

      expect(
        () =>
          new JwtAuthService({
            algorithm: "HS256",
            publicKey: rsa.publicKey,
          }),
      ).toThrow(AuthConfigurationError);
    });

    it("supports asymmetric EdDSA/ES256 and seamless kid key rotation", async () => {
      const edOld = createTestEd25519KeyPair();
      const edNew = createTestEd25519KeyPair();
      const ec = createTestEcKeyPair("P-256");

      const oldSigner = createJwtAuth({
        signingKey: { algorithm: "EdDSA", key: edOld.privateKey, kid: "key-2026-01" },
        verificationKeys: { "key-2026-01": edOld.publicKey },
      });
      const oldToken = await oldSigner.signAccessToken({ subject: "u-1" });

      // Rotated service signs with key-2026-02 while verifying both key-2026-01 and key-2026-02
      const rotatedVerifier = createJwtAuth({
        algorithms: ["EdDSA", "ES256"],
        signingKey: { algorithm: "EdDSA", key: edNew.privateKey, kid: "key-2026-02" },
        verificationKeys: {
          "key-2026-01": { algorithms: ["EdDSA"], key: edOld.publicKey },
          "key-2026-02": { algorithms: ["EdDSA"], key: edNew.publicKey },
          "ec-key-1": { algorithms: ["ES256"], key: ec.publicKey },
        },
      });

      const newToken = await rotatedVerifier.signAccessToken({ subject: "u-2" });
      expect((await rotatedVerifier.verifyAccessToken(oldToken)).principal.subject).toBe("u-1");
      expect((await rotatedVerifier.verifyAccessToken(newToken)).principal.subject).toBe("u-2");

      // Unknown kid rejected cleanly
      const unknownKid = await new SignJWT({ sub: "u-3" })
        .setProtectedHeader({ alg: "EdDSA", kid: "unknown-kid", typ: "JWT" })
        .setExpirationTime("10m")
        .sign(edNew.privateKey);
      await expect(rotatedVerifier.verifyAccessToken(unknownKid)).rejects.toMatchObject({
        code: "ROVIX_AUTH_JWT_KEY_NOT_FOUND",
      });
    });

    it("checks token and user revocation during JWT verification and HTTP route guards", async () => {
      const harness = createTestJwtHarness();
      try {
        const app = createApp({
          features: [
            createJwtAuthFeature({
              jwt: harness.jwt,
            }),
          ],
          observability: false,
          rateLimit: false,
        });

        app.get("/me", { middleware: [authenticate()] }, (ctx) => {
          const p = getAuthPrincipal(ctx);
          return ctx.json({ subject: p.subject, tokenId: p.tokenId });
        });

        await withTestServer(app, async ({ client }) => {
          const issued = await harness.jwt.issueAccessToken({ subject: "user-9" });
          const res1 = await client.get("/me", {
            headers: { authorization: `Bearer ${issued.token}` },
          });
          expect(res1.statusCode).toBe(200);

          // Revoke specific jti
          if (issued.jti !== undefined) {
            harness.revokeToken(issued.jti);
          }
          const res2 = await client.get("/me", {
            headers: { authorization: `Bearer ${issued.token}` },
          });
          expect(res2.statusCode).toBe(401);

          // Issue new token, then user-wide revoke
          harness.advanceClockBy(2000);
          const issued2 = await harness.jwt.issueAccessToken({ subject: "user-9" });
          harness.advanceClockBy(1000);
          harness.revokeUser("user-9");

          const res3 = await client.get("/me", {
            headers: { authorization: `Bearer ${issued2.token}` },
          });
          expect(res3.statusCode).toBe(401);
        });
      } finally {
        harness.dispose();
      }
    });
  });

  describe("Refresh Token Rotation, Reuse Detection & Concurrency", () => {
    it("issues, rotates, tracks generation/family, and revokes entire family on reuse/replay", async () => {
      const clock = createFakeClock(Date.UTC(2026, 5, 1, 0, 0, 0));
      const store = new InMemoryRefreshTokenStore({
        cleanupIntervalMs: 0,
        clock: () => clock.now(),
      });
      const refresh = createRefreshTokenManager({
        clock: () => clock.now(),
        familyTtlMs: 24 * 60 * 60 * 1000,
        store,
        ttlMs: 60 * 60 * 1000,
      });

      const gen1 = await refresh.issue({
        deviceId: "iphone-16",
        sessionId: "sess-1",
        userId: "user-1",
      });
      expect(gen1.record.generation).toBe(1);
      expect(store.getTokenByHash(gen1.record.tokenHash)?.tokenHash).toBe(gen1.record.tokenHash);
      expect(gen1.record.tokenHash).not.toBe(gen1.refreshToken);

      // Valid verify
      const verified = await refresh.verify(gen1.refreshToken);
      expect(verified.userId).toBe("user-1");

      // Rotate gen1 -> gen2
      const gen2 = await refresh.rotate(gen1.refreshToken);
      expect(gen2.record.generation).toBe(2);
      expect(gen2.record.familyId).toBe(gen1.record.familyId);
      expect(gen2.record.parentTokenId).toBe(gen1.record.tokenId);
      expect(gen2.refreshToken).not.toBe(gen1.refreshToken);

      // Replay gen1 -> detects reuse & revokes entire family (including gen2!)
      await expect(refresh.rotate(gen1.refreshToken)).rejects.toThrow(RefreshTokenReuseError);
      expect(store.getFamily(gen1.record.familyId)?.revoked).toBe(true);

      // gen2 is now also unusable!
      await expect(refresh.rotate(gen2.refreshToken)).rejects.toMatchObject({
        code: "ROVIX_AUTH_REFRESH_REVOKED",
      });

      store.dispose();
    });

    it("prevents concurrent refresh requests from creating multiple valid descendants", async () => {
      const store = new InMemoryRefreshTokenStore({ cleanupIntervalMs: 0 });
      const refresh = new RefreshTokenService({ store });

      const initial = await refresh.issue({ userId: "concurrent-user" });

      const results = await Promise.allSettled([
        refresh.rotate(initial.refreshToken),
        refresh.rotate(initial.refreshToken),
        refresh.rotate(initial.refreshToken),
      ]);

      const fulfilled = results.filter((r) => r.status === "fulfilled");
      const rejected = results.filter((r) => r.status === "rejected");

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(2);
      // Because reuse was detected on the concurrent replay, the family is revoked for safety
      expect(store.getFamily(initial.record.familyId)?.revoked).toBe(true);

      store.dispose();
    });

    it("enforces refresh expiration, family lifetime cap, and user-wide revocation", async () => {
      const clock = createFakeClock(Date.UTC(2026, 5, 1, 0, 0, 0));
      const store = new InMemoryRefreshTokenStore({
        cleanupIntervalMs: 0,
        clock: () => clock.now(),
      });
      const refresh = new RefreshTokenService({
        clock: () => clock.now(),
        familyTtlMs: 5_000,
        store,
        ttlMs: 3_000,
      });

      const tokA = await refresh.issue({ userId: "u-exp" });
      clock.advanceBy(2_500);
      const tokA2 = await refresh.rotate(tokA.refreshToken);
      // Clamped to familyTtlMs (remaining 2_500ms)
      clock.advanceBy(2_600);
      await expect(refresh.rotate(tokA2.refreshToken)).rejects.toThrow(RefreshTokenError);

      const tokB = await refresh.issue({ userId: "u-revoke" });
      const tokC = await refresh.issue({ userId: "u-revoke" });
      expect(await refresh.revokeAllForUser("u-revoke")).toBe(2);
      await expect(refresh.verify(tokB.refreshToken)).rejects.toMatchObject({
        code: "ROVIX_AUTH_REFRESH_REVOKED",
      });
      await expect(refresh.verify(tokC.refreshToken)).rejects.toMatchObject({
        code: "ROVIX_AUTH_REFRESH_REVOKED",
      });

      store.dispose();
    });

    it("integrates JWT strategy and revocation store with InMemoryRevocationStore cleanup", async () => {
      const revStore = new InMemoryRevocationStore({ cleanupIntervalMs: 0 });
      const jwt = createJwtAuth({
        revocationStore: revStore,
        secret: DEFAULT_TEST_JWT_SECRET,
      });
      const strategy = createJwtStrategy(jwt);
      const res = await strategy.authenticate({});
      expect(res.authenticated).toBe(false);
      revStore.dispose();
    });
  });
});
