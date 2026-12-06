export { JwtVerificationError, RefreshTokenError, RefreshTokenReuseError } from "./errors.js";

export { createJwtAuthFeature, type JwtAuthFeatureOptions } from "./feature.js";

export {
  ALLOWED_JWT_ALGORITHMS,
  JwtAuthService,
  createJwtAuth,
  type IssuedAccessToken,
  type JwtAlgorithm,
  type JwtAuthOptions,
  type JwtKeyInput,
  type JwtKeyResolver,
  type JwtPrincipal,
  type JwtSigningKeyConfig,
  type JwtVerificationKeyEntry,
  type SignAccessTokenInput,
  type VerifiedJwtResult,
} from "./jwt.js";

export {
  InMemoryRefreshTokenStore,
  RefreshTokenService,
  createRefreshTokenManager,
  hashRefreshToken,
  type ConsumeAndRotateParams,
  type ConsumeAndRotateResult,
  type InMemoryRefreshTokenStoreOptions,
  type IssueRefreshTokenInput,
  type IssuedRefreshToken,
  type RefreshTokenFamily,
  type RefreshTokenRecord,
  type RefreshTokenServiceOptions,
  type RefreshTokenStatus,
  type RefreshTokenStore,
  type RotateRefreshTokenOptions,
  type RotatedRefreshTokenResult,
} from "./refresh.js";

export { createJwtStrategy, type JwtStrategyOptions } from "./strategy.js";

export {
  JWT_AUTH_TOKEN,
  REFRESH_TOKEN_SERVICE_TOKEN,
  REFRESH_TOKEN_STORE_TOKEN,
} from "./tokens.js";
