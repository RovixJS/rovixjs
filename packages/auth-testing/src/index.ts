export { buildCookieHeader, extractSetCookies, type ParsedSetCookie } from "./cookies.js";

export {
  DEFAULT_TEST_JWT_SECRET,
  createTestEcKeyPair,
  createTestEd25519KeyPair,
  createTestJwtHarness,
  createTestRsaKeyPair,
  type TestJwtHarness,
  type TestJwtHarnessOptions,
  type TestKeyPair,
} from "./jwt-harness.js";

export {
  createFakeAuthStrategy,
  createTestAuthContext,
  createTestPrincipal,
  type FakeAuthStrategyOptions,
  type TestAuthContextOptions,
  type TestPrincipalOptions,
} from "./principal.js";

export {
  createTestSessionHarness,
  type TestSessionHarness,
  type TestSessionHarnessOptions,
} from "./session-harness.js";
