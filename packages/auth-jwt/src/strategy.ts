import {
  extractBearerToken,
  type AuthClaims,
  type AuthStrategy,
  type AuthenticationResult,
  type CredentialExtractor,
} from "@rovixjs/auth";

import { JwtVerificationError } from "./errors.js";

import type { JwtAuthService, JwtPrincipal } from "./jwt.js";

export interface JwtStrategyOptions {
  readonly extractor?: CredentialExtractor | undefined;
  readonly name?: string | undefined;
}

/**
 * Create an {@link AuthStrategy} backed by {@link JwtAuthService}.
 * Extracts credentials (default: `Authorization: Bearer <token>`) and verifies
 * the JWT with strict algorithm and claim validation.
 */
export function createJwtStrategy<TCustomClaims extends AuthClaims = AuthClaims>(
  jwtAuth: JwtAuthService,
  options: JwtStrategyOptions = {},
): AuthStrategy<JwtPrincipal<TCustomClaims>> {
  const extractor = options.extractor ?? extractBearerToken();
  const name = options.name ?? "jwt";

  return Object.freeze({
    name,
    async authenticate(
      target: unknown,
    ): Promise<AuthenticationResult<JwtPrincipal<TCustomClaims>>> {
      let token: string | undefined;
      try {
        token = await extractor(target);
      } catch (cause) {
        if (cause instanceof Error && "code" in cause) {
          return {
            authenticated: false,
            code: String((cause as { code: unknown }).code),
            reason: cause.message,
          };
        }
        return {
          authenticated: false,
          code: "ROVIX_AUTH_MALFORMED_CREDENTIALS",
          reason: "Malformed authentication credentials.",
        };
      }

      if (token === undefined) {
        return {
          authenticated: false,
          code: "ROVIX_AUTH_MISSING_TOKEN",
          missing: true,
          reason: "Missing authentication token.",
        };
      }

      try {
        const verified = await jwtAuth.verifyAccessToken<TCustomClaims>(token);
        return {
          authenticated: true,
          principal: verified.principal,
        };
      } catch (cause) {
        if (cause instanceof JwtVerificationError) {
          return {
            authenticated: false,
            code: cause.code,
            reason: cause.message,
          };
        }
        return {
          authenticated: false,
          code: "ROVIX_AUTH_JWT_INVALID",
          reason: "Authentication token verification failed.",
        };
      }
    },
  });
}
