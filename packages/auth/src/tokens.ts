import { createToken } from "@rovixjs/core";

import type { AuthorizationService, RbacPolicy } from "./authorization.js";
import type {
  AuthStrategy,
  MutableAuthContext,
  RevocationStore,
  SubjectAccessResolver,
} from "./contracts.js";
import type { AuthService } from "./guards.js";
import type { PasswordHasher } from "./password.js";

export const AUTH_STRATEGY_TOKEN = createToken<AuthStrategy>("AuthStrategy");
export const AUTH_SERVICE_TOKEN = createToken<AuthService>("AuthService");
export const AUTH_CONTEXT_TOKEN = createToken<MutableAuthContext>("AuthContext");
export const PASSWORD_HASHER_TOKEN = createToken<PasswordHasher>("PasswordHasher");
export const AUTHORIZATION_SERVICE_TOKEN =
  createToken<AuthorizationService>("AuthorizationService");
export const RBAC_POLICY_TOKEN = createToken<RbacPolicy>("RbacPolicy");
export const SUBJECT_ACCESS_RESOLVER_TOKEN =
  createToken<SubjectAccessResolver>("SubjectAccessResolver");
export const REVOCATION_STORE_TOKEN = createToken<RevocationStore>("RevocationStore");
