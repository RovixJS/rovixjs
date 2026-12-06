import {
  AUTH_CONTEXT_TOKEN,
  AUTH_SERVICE_TOKEN,
  AuthConfigurationError,
  AuthGuard,
  type AuthService,
  AuthenticationError,
  AuthorizationError,
  AuthorizationGuard,
  InMemoryRevocationStore,
  PASSWORD_HASHER_TOKEN,
  type PasswordHasherService,
  RbacPolicy,
  authenticate,
  authorize,
  composeExtractors,
  createAuthFeature,
  createPasswordHasher,
  createRbacPolicy,
  extractBearerToken,
  extractCookieToken,
  extractHeaderToken,
  getAuthPrincipal,
  getOptionalAuthPrincipal,
  hashPassword,
  isAuthenticated,
  isNativeArgon2Supported,
  needsPasswordRehash,
  optionalAuthenticate,
  parsePhcHash,
  requireAuth,
  requirePermission,
  requirePermissions,
  requirePolicy,
  requireRole,
  requireRoles,
  setAuthPrincipal,
  verifyPassword,
  type Argon2Driver,
  type AuthPrincipal,
  type AuthStrategy,
} from "@rovixjs/auth";
import {
  createFakeAuthStrategy,
  createTestAuthContext,
  createTestPrincipal,
} from "@rovixjs/auth-testing";
import { type TypedHttpResponse } from "@rovixjs/http";
import { createApp, defineFeature } from "@rovixjs/node";
import { withTestServer } from "@rovixjs/testing";
import { describe, expect, it } from "vitest";

describe("Core Auth, Password Hashing, Guards & Authorization (@rovixjs/auth)", () => {
  describe("Password Hashing", () => {
    it("hashes and verifies passwords with scrypt and detects outdated cost factors", async () => {
      const fastHasher = createPasswordHasher({
        algorithm: "scrypt",
        scrypt: { blockSize: 8, cost: 16_384, keyLength: 32, parallelism: 1 },
      });

      const hash1 = await fastHasher.hash("SuperSecretPassword!99");
      const hash2 = await fastHasher.hash("SuperSecretPassword!99");

      expect(hash1).toMatch(/^\$scrypt\$ln=14,r=8,p=1\$/);
      expect(hash1).not.toBe(hash2);
      expect(hash1).not.toContain("SuperSecretPassword");
      expect(await fastHasher.verify("SuperSecretPassword!99", hash1)).toBe(true);
      expect(await fastHasher.verify("WrongPassword!99", hash1)).toBe(false);
      expect(fastHasher.needsRehash(hash1)).toBe(false);

      // Higher cost policy triggers rehash detection
      const strongerHasher = createPasswordHasher({
        algorithm: "scrypt",
        scrypt: { blockSize: 8, cost: 32_768, keyLength: 64, parallelism: 1 },
      });
      expect(strongerHasher.needsRehash(hash1)).toBe(true);
      expect(await strongerHasher.verify("SuperSecretPassword!99", hash1)).toBe(true);
    });

    it("hashes and verifies with Argon2id (native or driver) and never silently downgrades", async () => {
      if (isNativeArgon2Supported()) {
        const argonHasher = createPasswordHasher({
          algorithm: "argon2id",
          argon2: { hashLength: 32, memoryCost: 19_456, parallelism: 1, timeCost: 2 },
        });
        const hash = await argonHasher.hash("Argon2idSecret#2026");
        expect(hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
        expect(await argonHasher.verify("Argon2idSecret#2026", hash)).toBe(true);
        expect(await argonHasher.verify("WrongSecret", hash)).toBe(false);
        expect(argonHasher.needsRehash(hash)).toBe(false);

        const stronger = createPasswordHasher({
          algorithm: "argon2id",
          argon2: { memoryCost: 32_768, timeCost: 3 },
        });
        expect(stronger.needsRehash(hash)).toBe(true);

        // Migration check: scrypt hash verified when allowed, flagged for rehash to argon2id
        const scryptHash = await hashPassword("MigrateMe!2026", {
          algorithm: "scrypt",
          scrypt: { cost: 16_384, keyLength: 32 },
        });
        const migratory = createPasswordHasher({
          algorithm: "argon2id",
          allowedVerificationAlgorithms: ["argon2id", "scrypt"],
        });
        expect(await migratory.verify("MigrateMe!2026", scryptHash)).toBe(true);
        expect(migratory.needsRehash(scryptHash)).toBe(true);

        // Strict mode rejects weaker verification algorithms
        expect(await argonHasher.verify("MigrateMe!2026", scryptHash)).toBe(false);
      }

      // Custom Argon2Driver integration works deterministically across any Node version
      const mockDriver: Argon2Driver = {
        hash(pw, opts) {
          return Promise.resolve(
            `$argon2id$v=19$m=${String(opts.memoryCost)},t=${String(opts.timeCost)},p=${String(opts.parallelism)}$c2FsdHNhbHRzYWx0c2FsdA$${Buffer.from(pw).toString("base64url")}`,
          );
        },
        verify(stored, pw) {
          return Promise.resolve(stored.endsWith(`$${Buffer.from(pw).toString("base64url")}`));
        },
      };
      const customArgon = createPasswordHasher({ algorithm: "argon2id", argon2Driver: mockDriver });
      const customHash = await customArgon.hash("DriverSecret");
      expect(await customArgon.verify("DriverSecret", customHash)).toBe(true);
      expect(await customArgon.verify("Other", customHash)).toBe(false);
    });

    it("rejects invalid hash configuration and malformed/legacy hashes safely", async () => {
      expect(() => createPasswordHasher({ algorithm: "scrypt", scrypt: { cost: 16_385 } })).toThrow(
        AuthConfigurationError,
      );
      expect(() =>
        createPasswordHasher({ algorithm: "argon2", argon2: {} } as unknown as {
          algorithm: "argon2id";
        }),
      ).toThrow(AuthConfigurationError);

      await expect(hashPassword("", { algorithm: "scrypt" })).rejects.toThrow(
        AuthConfigurationError,
      );

      expect(await verifyPassword("secret", "$2b$10$legacybcrypt", { algorithm: "scrypt" })).toBe(
        false,
      );
      expect(
        await verifyPassword("", "$scrypt$ln=14,r=8,p=1$abc$def", { algorithm: "scrypt" }),
      ).toBe(false);
      expect(parsePhcHash("not-a-phc-string")).toBeUndefined();
      expect(needsPasswordRehash("not-a-phc-string", { algorithm: "scrypt" })).toBe(true);
    });
  });

  describe("Credential Extractors", () => {
    it("extracts Bearer tokens and rejects malformed authorization headers", async () => {
      const extractor = extractBearerToken();

      const validCtx = createTestAuthContext(undefined, {
        headers: { authorization: "Bearer token-123" },
      });
      expect(await extractor(validCtx)).toBe("token-123");

      const lowerBearer = createTestAuthContext(undefined, {
        headers: { authorization: "bearer token-456" },
      });
      expect(await extractor(lowerBearer)).toBe("token-456");

      const missing = createTestAuthContext(undefined, {});
      expect(await extractor(missing)).toBeUndefined();

      const wrongScheme = createTestAuthContext(undefined, {
        headers: { authorization: "Basic dXNlcjpwYXNz" },
      });
      expect(() => extractor(wrongScheme)).toThrow(AuthenticationError);

      const spaceInToken = createTestAuthContext(undefined, {
        headers: { authorization: "Bearer part1 part2" },
      });
      expect(() => extractor(spaceInToken)).toThrow(AuthenticationError);

      const arrayHeader = createTestAuthContext(undefined, {
        headers: { authorization: ["Bearer a", "Bearer b"] },
      });
      expect(() => extractor(arrayHeader)).toThrow(AuthenticationError);
    });

    it("extracts cookies, custom headers, and composes extractors in order", async () => {
      const composed = composeExtractors(
        extractBearerToken({ strictScheme: false }),
        extractHeaderToken("x-api-key"),
        extractCookieToken("auth_token"),
      );

      expect(
        await composed(createTestAuthContext(undefined, { headers: { "x-api-key": "key-1" } })),
      ).toBe("key-1");
      expect(
        await composed(
          createTestAuthContext(undefined, { headers: { cookie: "auth_token=cookie-val" } }),
        ),
      ).toBe("cookie-val");
    });
  });

  describe("Authentication Guards & Principal Context Isolation", () => {
    it("authenticates requests via authenticate() and optionalAuthenticate() without global state", async () => {
      const alice = createTestPrincipal({
        roles: ["editor"],
        subject: "alice",
      });
      const strategy = createFakeAuthStrategy({
        tokens: { "alice-token": alice },
      });

      const app = createApp({ observability: false, rateLimit: false });
      app.get("/protected", { middleware: [authenticate(strategy)] }, (ctx) => {
        const principal = getAuthPrincipal(ctx);
        return ctx.json({ authenticated: isAuthenticated(ctx), subject: principal.subject });
      });
      app.get("/optional", { middleware: [optionalAuthenticate(strategy)] }, (ctx) => {
        const principal = getOptionalAuthPrincipal(ctx);
        return ctx.json({ subject: principal?.subject ?? null });
      });

      await withTestServer(app, async ({ client }) => {
        const unauth = await client.get("/protected");
        expect(unauth.statusCode).toBe(401);

        const bad = await client.get("/protected", {
          headers: { authorization: "Bearer invalid-secret-token" },
        });
        expect(bad.statusCode).toBe(401);
        expect(bad.text()).not.toContain("invalid-secret-token");

        const ok = await client.get("/protected", {
          headers: { authorization: "Bearer alice-token" },
        });
        expect(ok.statusCode).toBe(200);
        expect(ok.json()).toEqual({ authenticated: true, subject: "alice" });

        // Optional without credentials -> 200 with null
        const optAnon = await client.get("/optional");
        expect(optAnon.statusCode).toBe(200);
        expect(optAnon.json()).toEqual({ subject: null });

        // Optional with invalid credentials -> still rejected (401)
        const optInvalid = await client.get("/optional", {
          headers: { authorization: "Bearer wrong-token" },
        });
        expect(optInvalid.statusCode).toBe(401);
      });
    });

    it("supports class-based AuthGuard + AuthorizationGuard + request-scoped AUTH_CONTEXT_TOKEN", async () => {
      const strategy: AuthStrategy = createFakeAuthStrategy({
        tokens: {
          "admin-tok": createTestPrincipal({ roles: ["admin"], subject: "admin-1" }),
          "user-tok": createTestPrincipal({ roles: ["member"], subject: "user-1" }),
        },
      });

      class AccountController {
        static readonly inject = [AUTH_SERVICE_TOKEN, PASSWORD_HASHER_TOKEN] as const;
        readonly #authService: AuthService;
        readonly #hasher: PasswordHasherService;

        constructor(authService: AuthService, hasher: PasswordHasherService) {
          this.#authService = authService;
          this.#hasher = hasher;
        }

        profile(ctx: { container?: unknown; json: (d: unknown) => TypedHttpResponse }) {
          const principal = getAuthPrincipal(ctx);
          const reqAuth = (
            ctx.container as { get(t: typeof AUTH_CONTEXT_TOKEN): { principal?: AuthPrincipal } }
          ).get(AUTH_CONTEXT_TOKEN);
          return ctx.json({
            alg: this.#hasher.algorithm,
            diSubject: reqAuth.principal?.subject,
            hasService: this.#authService.strategies.length === 1,
            subject: principal.subject,
          });
        }
      }

      const rbac = createRbacPolicy({
        hierarchy: { admin: ["member"] },
        roles: {
          admin: ["users.manage", "reports.export"],
          member: ["reports.read"],
        },
      });

      const app = createApp({
        features: [
          createAuthFeature({
            passwordHasher: { algorithm: "scrypt", scrypt: { cost: 16_384, keyLength: 32 } },
            rbac,
            strategy,
          }),
          defineFeature({
            name: "account",
            providers: [AccountController],
            routes(routes, container) {
              const guard = container.get(AuthGuard);
              const authzGuard = container.get(AuthorizationGuard);
              const ctrl = container.get(AccountController);

              routes.get("/account/profile", { middleware: [guard.handle] }, (ctx) =>
                ctrl.profile(ctx),
              );
              routes.get(
                "/account/admin-reports",
                {
                  middleware: [
                    guard.handle,
                    authzGuard.requirePermissions(["reports.read", "reports.export"], {
                      mode: "all",
                    }),
                  ],
                },
                (ctx) => ctx.json({ allowed: true }),
              );
            },
          }),
        ],
        observability: false,
        rateLimit: false,
      });

      await withTestServer(app, async ({ client }) => {
        const res = await client.get("/account/profile", {
          headers: { authorization: "Bearer user-tok" },
        });
        expect(res.statusCode).toBe(200);
        expect(res.json()).toEqual({
          alg: "scrypt",
          diSubject: "user-1",
          hasService: true,
          subject: "user-1",
        });

        // Authenticated member lacking reports.export -> 403 Forbidden (not 401!)
        const denied = await client.get("/account/admin-reports", {
          headers: { authorization: "Bearer user-tok" },
        });
        expect(denied.statusCode).toBe(403);

        // Admin inherits reports.read from member + has reports.export -> 200 OK
        const allowed = await client.get("/account/admin-reports", {
          headers: { authorization: "Bearer admin-tok" },
        });
        expect(allowed.statusCode).toBe(200);
      });
    });
  });

  describe("RBAC, Permissions, Custom Policies & Revocation Store", () => {
    it("detects role hierarchy cycles and prototype-pollution keys at construction", () => {
      expect(
        () =>
          new RbacPolicy({
            hierarchy: { a: ["b"], b: ["a"] },
            roles: { a: ["x"], b: ["y"] },
          }),
      ).toThrow(AuthConfigurationError);

      expect(
        () =>
          new RbacPolicy({
            roles: Object.defineProperty({}, "__proto__", {
              enumerable: true,
              value: ["all"],
            }),
          }),
      ).toThrow(AuthConfigurationError);
    });

    it("enforces 401 vs 403 across requireAuth, requireRole, requireRoles, requirePermission, requirePermissions, requirePolicy, and authorize", async () => {
      const rbac = createRbacPolicy({
        roles: {
          auditor: ["reports.read"],
          exporter: ["reports.export"],
        },
        wildcard: true,
      });

      const app = createApp({
        features: [
          createAuthFeature({
            passwordHasher: { algorithm: "scrypt", scrypt: { cost: 16_384, keyLength: 32 } },
            rbac,
            strategy: createFakeAuthStrategy({
              tokens: {
                auditor: createTestPrincipal({
                  permissions: ["billing.*"],
                  roles: ["auditor"],
                  subject: "u-auditor",
                }),
                dual: createTestPrincipal({
                  roles: ["auditor", "exporter"],
                  subject: "u-dual",
                }),
              },
            }),
            subjectAccessResolver: (principal) => ({
              permissions:
                principal.subject === "u-auditor"
                  ? [...(principal.permissions ?? []), "audit.extra"]
                  : principal.permissions,
              roles: principal.roles,
            }),
            wildcardPermissions: true,
          }),
        ],
        observability: false,
        rateLimit: false,
      });

      // Unauthenticated -> 401 on authorization guard
      app.get("/auth-only", { middleware: [requireAuth()] }, (ctx) => ctx.json({ ok: true }));

      app.group("/secured", { middleware: [authenticate()] }, (secured) => {
        secured.get("/role-any", { middleware: [requireRoles(["auditor", "admin"])] }, (ctx) =>
          ctx.json({ ok: true }),
        );
        secured.get(
          "/role-all",
          { middleware: [requireRoles(["auditor", "exporter"], { mode: "all" })] },
          (ctx) => ctx.json({ ok: true }),
        );
        secured.get(
          "/perm-single",
          { middleware: [requirePermission("billing.invoices.read")] },
          (ctx) => ctx.json({ ok: true }),
        );
        secured.get("/perm-resolver", { middleware: [requirePermission("audit.extra")] }, (ctx) =>
          ctx.json({ ok: true }),
        );
        secured.get(
          "/perm-any",
          { middleware: [requirePermissions(["reports.export", "reports.read"], { mode: "any" })] },
          (ctx) => ctx.json({ ok: true }),
        );
        secured.get(
          "/policy/:ownerId",
          {
            middleware: [
              requirePolicy((ctx, principal) => {
                const ownerId = (ctx as { getParam(k: string): string | undefined }).getParam(
                  "ownerId",
                );
                return principal.subject === ownerId;
              }),
            ],
          },
          (ctx) => ctx.json({ ok: true }),
        );
        secured.get(
          "/combined",
          {
            middleware: [
              authorize({
                permissions: ["reports.read"],
                roles: ["auditor"],
              }),
            ],
          },
          (ctx) => ctx.json({ ok: true }),
        );
      });

      await withTestServer(app, async ({ client }) => {
        expect((await client.get("/auth-only")).statusCode).toBe(401);
        expect((await client.get("/secured/role-any")).statusCode).toBe(401);

        const auditorHdr = { authorization: "Bearer auditor" };
        const dualHdr = { authorization: "Bearer dual" };

        expect((await client.get("/secured/role-any", { headers: auditorHdr })).statusCode).toBe(
          200,
        );
        expect((await client.get("/secured/role-all", { headers: auditorHdr })).statusCode).toBe(
          403,
        );
        expect((await client.get("/secured/role-all", { headers: dualHdr })).statusCode).toBe(200);

        expect((await client.get("/secured/perm-single", { headers: auditorHdr })).statusCode).toBe(
          200,
        );
        expect(
          (await client.get("/secured/perm-resolver", { headers: auditorHdr })).statusCode,
        ).toBe(200);
        expect((await client.get("/secured/perm-any", { headers: auditorHdr })).statusCode).toBe(
          200,
        );

        expect(
          (await client.get("/secured/policy/u-auditor", { headers: auditorHdr })).statusCode,
        ).toBe(200);
        expect(
          (await client.get("/secured/policy/u-dual", { headers: auditorHdr })).statusCode,
        ).toBe(403);

        expect((await client.get("/secured/combined", { headers: auditorHdr })).statusCode).toBe(
          200,
        );
        expect((await client.get("/secured/combined", { headers: dualHdr })).statusCode).toBe(200);
      });
    });

    it("supports token and user-wide revocation in InMemoryRevocationStore", () => {
      let now = 1_000_000;
      const store = new InMemoryRevocationStore({ cleanupIntervalMs: 0, clock: () => now });

      store.revokeToken("jti-1", now + 5_000);
      expect(store.isTokenRevoked("jti-1")).toBe(true);
      now += 6_000;
      expect(store.isTokenRevoked("jti-1")).toBe(false);

      store.revokeUser("u-1", now);
      expect(store.isUserRevoked("u-1", now - 100)).toBe(true);
      expect(store.isUserRevoked("u-1", now + 100)).toBe(false);

      store.dispose();
    });

    it("rejects empty role/permission guards and throws AuthorizationError cleanly", () => {
      expect(() => requireRole("")).toThrow(AuthConfigurationError);
      expect(() => requireRoles([])).toThrow(AuthConfigurationError);
      expect(() => requirePermission(" ")).toThrow(AuthConfigurationError);
      expect(() => requirePermissions([])).toThrow(AuthConfigurationError);

      const err = new AuthorizationError("Denied");
      expect(err.statusCode).toBe(403);

      const ctx = createTestAuthContext();
      setAuthPrincipal(ctx, createTestPrincipal({ subject: "s1" }));
      expect(getAuthPrincipal(ctx).subject).toBe("s1");
    });
  });
});
