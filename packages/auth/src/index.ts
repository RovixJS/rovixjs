export {
  AuthorizationGuard,
  AuthorizationService,
  RbacPolicy,
  authorize,
  createAuthorizationService,
  createRbacPolicy,
  requireAuth,
  requirePermission,
  requirePermissions,
  requirePolicy,
  requireRole,
  requireRoles,
  type AuthorizationCheckOptions,
  type AuthorizationPolicy,
  type AuthorizationServiceOptions,
  type AuthorizePolicyOptions,
  type PolicyMode,
  type RbacPolicyOptions,
  type ResolvedSubjectAccess,
  type RoleHierarchyMap,
  type RolePermissionsMap,
} from "./authorization.js";

export {
  clearAuthPrincipal,
  createRequestAuthContext,
  getAuthPrincipal,
  getAuthStrategyName,
  getOptionalAuthPrincipal,
  isAuthenticated,
  setAuthPrincipal,
} from "./context.js";

export type {
  AuthClaims,
  AuthPrincipal,
  AuthStrategy,
  AuthenticationResult,
  CredentialExtractor,
  MutableAuthContext,
  RevocationStore,
  SubjectAccess,
  SubjectAccessResolver,
} from "./contracts.js";

export { AuthConfigurationError, AuthenticationError, AuthorizationError } from "./errors.js";

export {
  composeExtractors,
  extractBearerToken,
  extractCookieToken,
  extractHeaderToken,
  type BearerExtractorOptions,
  type CookieExtractorOptions,
  type HeaderExtractorOptions,
} from "./extractors.js";

export { createAuthFeature, type AuthFeatureOptions } from "./feature.js";

export {
  AuthGuard,
  AuthService,
  authenticate,
  optionalAuthenticate,
  type AuthServiceOptions,
  type AuthStrategySource,
  type AuthenticateOptions,
} from "./guards.js";

export {
  DEFAULT_ARGON2_PARAMS,
  DEFAULT_SCRYPT_PARAMS,
  PasswordHasherService,
  createPasswordHasher,
  hashPassword,
  isNativeArgon2Supported,
  needsPasswordRehash,
  parsePhcHash,
  verifyPassword,
  type Argon2Driver,
  type Argon2Params,
  type ParsedPhcHash,
  type PasswordHashAlgorithm,
  type PasswordHasher,
  type PasswordHasherOptions,
  type ScryptParams,
} from "./password.js";

export { InMemoryRevocationStore, type InMemoryRevocationStoreOptions } from "./revocation.js";

export {
  AUTH_CONTEXT_TOKEN,
  AUTH_SERVICE_TOKEN,
  AUTH_STRATEGY_TOKEN,
  AUTHORIZATION_SERVICE_TOKEN,
  PASSWORD_HASHER_TOKEN,
  RBAC_POLICY_TOKEN,
  REVOCATION_STORE_TOKEN,
  SUBJECT_ACCESS_RESOLVER_TOKEN,
} from "./tokens.js";
