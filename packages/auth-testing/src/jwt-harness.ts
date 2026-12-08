import { generateKeyPairSync, type KeyObject } from "node:crypto";

import { InMemoryRevocationStore, type AuthClaims, type AuthStrategy } from "@rovixjs/auth";
import {
  InMemoryRefreshTokenStore,
  JwtAuthService,
  RefreshTokenService,
  createJwtStrategy,
  type JwtAlgorithm,
  type JwtAuthOptions,
  type JwtPrincipal,
  type SignAccessTokenInput,
} from "@rovixjs/auth-jwt";
import { createFakeClock, type FakeClock } from "@rovixjs/testing";

export const DEFAULT_TEST_JWT_SECRET = "rovixjs-test-jwt-secret-key-minimum-32-bytes-long!";

export interface TestKeyPair {
  readonly privateKey: KeyObject;
  readonly publicKey: KeyObject;
}

export function createTestRsaKeyPair(modulusLength = 2048): TestKeyPair {
  return generateKeyPairSync("rsa", { modulusLength });
}

export function createTestEcKeyPair(
  namedCurve: "P-256" | "P-384" | "P-521" = "P-256",
): TestKeyPair {
  return generateKeyPairSync("ec", { namedCurve });
}

export function createTestEd25519KeyPair(): TestKeyPair {
  return generateKeyPairSync("ed25519");
}

export interface TestJwtHarnessOptions {
  readonly algorithm?: JwtAlgorithm | undefined;
  readonly audience?: string | readonly string[] | undefined;
  readonly clock?: FakeClock | undefined;
  readonly clockTolerance?: number | undefined;
  readonly expiresIn?: string | number | undefined;
  readonly issuer?: string | undefined;
  readonly jwtOptions?: Partial<JwtAuthOptions> | undefined;
  readonly refreshTtlMs?: number | undefined;
  readonly secret?: string | undefined;
}

export interface TestJwtHarness {
  readonly clock: FakeClock;
  readonly jwt: JwtAuthService;
  readonly refresh: RefreshTokenService;
  readonly refreshStore: InMemoryRefreshTokenStore;
  readonly revocationStore: InMemoryRevocationStore;
  readonly strategy: AuthStrategy<JwtPrincipal>;
  advanceClockBy(ms: number): number;
  bearerHeader<TCustomClaims extends AuthClaims = AuthClaims>(
    input: SignAccessTokenInput<TCustomClaims>,
  ): Promise<Readonly<{ authorization: string }>>;
  dispose(): void;
  issueExpiredToken<TCustomClaims extends AuthClaims = AuthClaims>(
    input: Omit<SignAccessTokenInput<TCustomClaims>, "expiresIn">,
  ): Promise<string>;
  issueToken<TCustomClaims extends AuthClaims = AuthClaims>(
    input: SignAccessTokenInput<TCustomClaims>,
  ): Promise<string>;
  revokeToken(jti: string, expiresAtMs?: number): void;
  revokeUser(userId: string): void;
}

/**
 * Deterministic JWT + Refresh Token + Revocation test harness wired to a {@link FakeClock}.
 */
export function createTestJwtHarness(options: TestJwtHarnessOptions = {}): TestJwtHarness {
  const clock = options.clock ?? createFakeClock();
  const revocationStore = new InMemoryRevocationStore({
    cleanupIntervalMs: 0,
    clock: () => clock.now(),
  });
  const refreshStore = new InMemoryRefreshTokenStore({
    cleanupIntervalMs: 0,
    clock: () => clock.now(),
  });

  const jwtConfig: JwtAuthOptions = {
    algorithm: options.algorithm ?? "HS256",
    audience: options.audience ?? "rovixjs-test-api",
    clock: () => clock.now(),
    clockTolerance: options.clockTolerance ?? 0,
    expiresIn: options.expiresIn ?? "15m",
    issuer: options.issuer ?? "rovixjs-test-issuer",
    revocationStore,
    secret: options.secret ?? DEFAULT_TEST_JWT_SECRET,
    ...options.jwtOptions,
  };

  const jwt = new JwtAuthService(jwtConfig);
  const strategy = createJwtStrategy(jwt);
  const refresh = new RefreshTokenService({
    clock: () => clock.now(),
    store: refreshStore,
    ttlMs: options.refreshTtlMs ?? 7 * 24 * 60 * 60 * 1000,
  });

  return {
    clock,
    jwt,
    refresh,
    refreshStore,
    revocationStore,
    strategy,
    advanceClockBy(ms: number): number {
      return clock.advanceBy(ms);
    },
    async bearerHeader<TCustomClaims extends AuthClaims = AuthClaims>(
      input: SignAccessTokenInput<TCustomClaims>,
    ): Promise<Readonly<{ authorization: string }>> {
      const token = await jwt.signAccessToken(input);
      return Object.freeze({ authorization: `Bearer ${token}` });
    },
    dispose(): void {
      refreshStore.dispose();
      revocationStore.dispose();
    },
    async issueExpiredToken<TCustomClaims extends AuthClaims = AuthClaims>(
      input: Omit<SignAccessTokenInput<TCustomClaims>, "expiresIn">,
    ): Promise<string> {
      return jwt.signAccessToken({
        ...input,
        expiresIn: -60,
      });
    },
    async issueToken<TCustomClaims extends AuthClaims = AuthClaims>(
      input: SignAccessTokenInput<TCustomClaims>,
    ): Promise<string> {
      return jwt.signAccessToken(input);
    },
    revokeToken(jti: string, expiresAtMs?: number): void {
      revocationStore.revokeToken(jti, expiresAtMs);
    },
    revokeUser(userId: string): void {
      revocationStore.revokeUser(userId, clock.now());
    },
  };
}
