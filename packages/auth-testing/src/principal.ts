import {
  extractBearerToken,
  setAuthPrincipal,
  type AuthClaims,
  type AuthPrincipal,
  type AuthStrategy,
  type AuthenticationResult,
  type CredentialExtractor,
} from "@rovixjs/auth";
import { createTestRequest, type TestRequestOptions } from "@rovixjs/testing";

export interface TestPrincipalOptions<TClaims extends AuthClaims = AuthClaims> {
  readonly authMethod?: string | undefined;
  readonly claims?: TClaims | undefined;
  readonly expiresAt?: number | undefined;
  readonly issuedAt?: number | undefined;
  readonly permissions?: readonly string[] | undefined;
  readonly roles?: readonly string[] | undefined;
  readonly sessionId?: string | undefined;
  readonly subject?: string | undefined;
  readonly tenantId?: string | undefined;
  readonly tokenId?: string | undefined;
}

export function createTestPrincipal<TClaims extends AuthClaims = AuthClaims>(
  options: TestPrincipalOptions<TClaims> = {},
): AuthPrincipal<TClaims> {
  return Object.freeze({
    authMethod: options.authMethod ?? "test",
    ...(options.claims !== undefined ? { claims: Object.freeze({ ...options.claims }) } : {}),
    ...(options.expiresAt !== undefined ? { expiresAt: options.expiresAt } : {}),
    ...(options.issuedAt !== undefined ? { issuedAt: options.issuedAt } : {}),
    ...(options.permissions !== undefined
      ? { permissions: Object.freeze([...options.permissions]) }
      : {}),
    ...(options.roles !== undefined ? { roles: Object.freeze([...options.roles]) } : {}),
    ...(options.sessionId !== undefined ? { sessionId: options.sessionId } : {}),
    subject: options.subject ?? "test-user-1",
    ...(options.tenantId !== undefined ? { tenantId: options.tenantId } : {}),
    ...(options.tokenId !== undefined ? { tokenId: options.tokenId } : {}),
  });
}

export interface FakeAuthStrategyOptions<TPrincipal extends AuthPrincipal = AuthPrincipal> {
  readonly extractor?: CredentialExtractor | undefined;
  readonly name?: string | undefined;
  readonly principal?: TPrincipal | undefined;
  readonly tokens?: Readonly<Record<string, TPrincipal>> | undefined;
}

/**
 * Deterministic {@link AuthStrategy} for testing routes and authorization policies
 * without performing real cryptographic signing or database lookups.
 */
export function createFakeAuthStrategy<TPrincipal extends AuthPrincipal = AuthPrincipal>(
  options: FakeAuthStrategyOptions<TPrincipal> = {},
): AuthStrategy<TPrincipal> {
  const name = options.name ?? "fake";
  const extractor = options.extractor ?? extractBearerToken();

  return Object.freeze({
    name,
    async authenticate(target: unknown): Promise<AuthenticationResult<TPrincipal>> {
      if (options.principal !== undefined && options.tokens === undefined) {
        return { authenticated: true, principal: options.principal };
      }

      let token: string | undefined;
      try {
        token = await extractor(target);
      } catch (cause) {
        return {
          authenticated: false,
          code:
            cause instanceof Error && "code" in cause
              ? String((cause as { code: unknown }).code)
              : "ROVIX_AUTH_MALFORMED_CREDENTIALS",
          reason: cause instanceof Error ? cause.message : "Malformed credentials.",
        };
      }

      if (token === undefined) {
        return {
          authenticated: false,
          code: "ROVIX_AUTH_MISSING_TOKEN",
          missing: true,
          reason: "Missing authentication credentials.",
        };
      }

      if (options.tokens !== undefined) {
        const matched = Object.hasOwn(options.tokens, token) ? options.tokens[token] : undefined;
        if (matched !== undefined) {
          return { authenticated: true, principal: matched };
        }
      }

      return {
        authenticated: false,
        code: "ROVIX_AUTH_INVALID_CREDENTIALS",
        reason: "Invalid test authentication credentials.",
      };
    },
  });
}

export interface TestAuthContextOptions extends TestRequestOptions {
  readonly container?: unknown;
}

/**
 * Create a lightweight request/context object with an attached authenticated
 * principal for unit testing handlers and authorization guards.
 */
export function createTestAuthContext(
  principal?: AuthPrincipal,
  options: TestAuthContextOptions = {},
): { readonly container?: unknown; readonly request: ReturnType<typeof createTestRequest> } {
  const request = createTestRequest(options);
  const context = {
    ...(options.container !== undefined ? { container: options.container } : {}),
    request,
  };
  if (principal !== undefined) {
    setAuthPrincipal(context, principal);
  }
  return context;
}
