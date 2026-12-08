import { type HttpMiddleware } from "@rovixjs/http";

import { getOptionalAuthPrincipal } from "./context.js";
import { AuthConfigurationError, AuthenticationError, AuthorizationError } from "./errors.js";
import {
  AUTHORIZATION_SERVICE_TOKEN,
  RBAC_POLICY_TOKEN,
  SUBJECT_ACCESS_RESOLVER_TOKEN,
} from "./tokens.js";

import type { AuthPrincipal, SubjectAccess, SubjectAccessResolver } from "./contracts.js";

export type PolicyMode = "all" | "any";

export type RolePermissionsMap = Readonly<Record<string, readonly string[]>>;
export type RoleHierarchyMap = Readonly<Record<string, readonly string[]>>;

export interface RbacPolicyOptions {
  readonly hierarchy?: RoleHierarchyMap | undefined;
  readonly roles: RolePermissionsMap;
  readonly wildcard?: boolean | undefined;
}

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function matchesPermissionPattern(granted: string, required: string, wildcard: boolean): boolean {
  if (granted === required) {
    return true;
  }
  if (!wildcard) {
    return false;
  }
  if (granted === "*") {
    return true;
  }
  if (granted.endsWith(".*")) {
    const prefix = granted.slice(0, -1); // keeps trailing '.'
    return required.startsWith(prefix);
  }
  if (granted.endsWith(":*")) {
    const prefix = granted.slice(0, -1); // keeps trailing ':'
    return required.startsWith(prefix);
  }
  return false;
}

/**
 * Precompiled, cycle-checked Role-Based Access Control (RBAC) policy.
 */
export class RbacPolicy {
  readonly #permissionsByRole: ReadonlyMap<string, ReadonlySet<string>>;
  readonly #wildcard: boolean;

  constructor(options: RbacPolicyOptions) {
    if (
      typeof options !== "object" ||
      (options as unknown) === null ||
      typeof options.roles !== "object"
    ) {
      throw new AuthConfigurationError(
        "ROVIX_AUTH_INVALID_RBAC_CONFIG",
        "RbacPolicy requires a roles permission map.",
      );
    }

    this.#wildcard = options.wildcard ?? false;
    const hierarchy = options.hierarchy ?? {};
    const compiled = new Map<string, ReadonlySet<string>>();
    const allRoleNames = new Set<string>([
      ...Object.keys(options.roles),
      ...Object.keys(hierarchy),
    ]);

    for (const role of allRoleNames) {
      if (FORBIDDEN_KEYS.has(role)) {
        throw new AuthConfigurationError(
          "ROVIX_AUTH_INVALID_RBAC_CONFIG",
          `Role name "${role}" is forbidden.`,
        );
      }
    }

    const visit = (role: string, stack: Set<string>): ReadonlySet<string> => {
      const cached = compiled.get(role);
      if (cached !== undefined) {
        return cached;
      }
      if (stack.has(role)) {
        throw new AuthConfigurationError(
          "ROVIX_AUTH_RBAC_CYCLE",
          `Role hierarchy cycle detected involving "${role}".`,
        );
      }

      stack.add(role);
      const perms = new Set<string>(options.roles[role] ?? []);
      const inherited = hierarchy[role] ?? [];
      for (const parentRole of inherited) {
        if (FORBIDDEN_KEYS.has(parentRole)) {
          throw new AuthConfigurationError(
            "ROVIX_AUTH_INVALID_RBAC_CONFIG",
            `Inherited role name "${parentRole}" is forbidden.`,
          );
        }
        const parentPerms = visit(parentRole, stack);
        for (const p of parentPerms) {
          perms.add(p);
        }
      }
      stack.delete(role);

      compiled.set(role, perms);
      return perms;
    };

    for (const role of allRoleNames) {
      visit(role, new Set());
    }

    this.#permissionsByRole = compiled;
  }

  get wildcard(): boolean {
    return this.#wildcard;
  }

  getPermissionsForRole(role: string): ReadonlySet<string> {
    return this.#permissionsByRole.get(role) ?? new Set();
  }

  getPermissionsForRoles(
    roles: readonly string[],
    directPermissions: readonly string[] = [],
  ): ReadonlySet<string> {
    const combined = new Set<string>(directPermissions);
    for (const role of roles) {
      const rolePerms = this.#permissionsByRole.get(role);
      if (rolePerms !== undefined) {
        for (const p of rolePerms) {
          combined.add(p);
        }
      }
    }
    return combined;
  }

  hasPermission(
    roles: readonly string[],
    requiredPermission: string,
    directPermissions: readonly string[] = [],
  ): boolean {
    const granted = this.getPermissionsForRoles(roles, directPermissions);
    if (granted.has(requiredPermission)) {
      return true;
    }
    if (!this.#wildcard) {
      return false;
    }
    for (const candidate of granted) {
      if (matchesPermissionPattern(candidate, requiredPermission, true)) {
        return true;
      }
    }
    return false;
  }
}

export function createRbacPolicy(options: RbacPolicyOptions): RbacPolicy {
  return new RbacPolicy(options);
}

export interface AuthorizationServiceOptions<TPrincipal extends AuthPrincipal = AuthPrincipal> {
  readonly rbac?: RbacPolicy | undefined;
  readonly resolver?: SubjectAccessResolver<TPrincipal> | undefined;
  readonly wildcard?: boolean | undefined;
}

export type AuthorizationPolicy<
  TContext extends object = object,
  TPrincipal extends AuthPrincipal = AuthPrincipal,
> = (
  context: TContext,
  principal: TPrincipal,
  access: ResolvedSubjectAccess,
) => boolean | Promise<boolean>;

export interface ResolvedSubjectAccess {
  readonly permissions: ReadonlySet<string>;
  readonly roles: ReadonlySet<string>;
}

const defaultSubjectAccessResolver: SubjectAccessResolver = (principal): SubjectAccess => ({
  permissions: principal.permissions,
  roles: principal.roles,
});

export interface AuthorizationCheckOptions<TPrincipal extends AuthPrincipal = AuthPrincipal> {
  readonly message?: string | undefined;
  readonly mode?: PolicyMode | undefined;
  readonly rbac?: RbacPolicy | undefined;
  readonly resolver?: SubjectAccessResolver<TPrincipal> | undefined;
  readonly service?: AuthorizationService<TPrincipal> | undefined;
}

/**
 * Class-based authorization engine supporting RBAC, direct permissions,
 * extensible subject-access resolvers, and custom authorization policies.
 */
export class AuthorizationService<TPrincipal extends AuthPrincipal = AuthPrincipal> {
  readonly #rbac: RbacPolicy | undefined;
  readonly #resolver: SubjectAccessResolver<TPrincipal>;
  readonly #wildcard: boolean;

  constructor(options: AuthorizationServiceOptions<TPrincipal> = {}) {
    this.#rbac = options.rbac;
    this.#resolver = options.resolver ?? defaultSubjectAccessResolver;
    this.#wildcard = options.wildcard ?? options.rbac?.wildcard ?? false;
  }

  async resolveAccess(principal: TPrincipal, target: unknown): Promise<ResolvedSubjectAccess> {
    const resolved = await this.#resolver(principal, target);
    const roles = new Set<string>(resolved.roles ?? principal.roles ?? []);
    const directPermissions = resolved.permissions ?? principal.permissions ?? [];
    const permissions =
      this.#rbac !== undefined
        ? this.#rbac.getPermissionsForRoles([...roles], directPermissions)
        : new Set<string>(directPermissions);

    return { permissions, roles };
  }

  hasRole(
    access: ResolvedSubjectAccess,
    requiredRoles: readonly string[],
    mode: PolicyMode,
  ): boolean {
    if (requiredRoles.length === 0) {
      return true;
    }
    if (mode === "all") {
      return requiredRoles.every((role) => access.roles.has(role));
    }
    return requiredRoles.some((role) => access.roles.has(role));
  }

  hasPermission(
    access: ResolvedSubjectAccess,
    requiredPermissions: readonly string[],
    mode: PolicyMode,
  ): boolean {
    if (requiredPermissions.length === 0) {
      return true;
    }

    const checkSingle = (required: string): boolean => {
      if (access.permissions.has(required)) {
        return true;
      }
      if (!this.#wildcard) {
        return false;
      }
      for (const candidate of access.permissions) {
        if (matchesPermissionPattern(candidate, required, true)) {
          return true;
        }
      }
      return false;
    };

    if (mode === "all") {
      return requiredPermissions.every(checkSingle);
    }
    return requiredPermissions.some(checkSingle);
  }

  async assertRoles(
    target: object,
    requiredRoles: readonly string[],
    mode: PolicyMode = "any",
    message?: string,
  ): Promise<TPrincipal> {
    const principal = requireAuthenticatedPrincipal(target) as TPrincipal;
    const access = await this.resolveAccess(principal, target);
    if (!this.hasRole(access, requiredRoles, mode)) {
      throw new AuthorizationError(message ?? "Insufficient role privileges.", {
        code: "ROVIX_AUTH_FORBIDDEN_ROLE",
      });
    }
    return principal;
  }

  async assertPermissions(
    target: object,
    requiredPermissions: readonly string[],
    mode: PolicyMode = "all",
    message?: string,
  ): Promise<TPrincipal> {
    const principal = requireAuthenticatedPrincipal(target) as TPrincipal;
    const access = await this.resolveAccess(principal, target);
    if (!this.hasPermission(access, requiredPermissions, mode)) {
      throw new AuthorizationError(message ?? "Insufficient permissions.", {
        code: "ROVIX_AUTH_FORBIDDEN_PERMISSION",
      });
    }
    return principal;
  }

  async assertPolicy<TContext extends object>(
    context: TContext,
    policy: AuthorizationPolicy<TContext, TPrincipal>,
    message?: string,
  ): Promise<TPrincipal> {
    const principal = requireAuthenticatedPrincipal(context) as TPrincipal;
    const access = await this.resolveAccess(principal, context);
    const allowed = await policy(context, principal, access);
    if (!allowed) {
      throw new AuthorizationError(message ?? "Access denied by authorization policy.", {
        code: "ROVIX_AUTH_FORBIDDEN_POLICY",
      });
    }
    return principal;
  }
}

export function createAuthorizationService<TPrincipal extends AuthPrincipal = AuthPrincipal>(
  options?: AuthorizationServiceOptions<TPrincipal>,
): AuthorizationService<TPrincipal> {
  return new AuthorizationService(options);
}

function requireAuthenticatedPrincipal(target: object): AuthPrincipal {
  const principal = getOptionalAuthPrincipal(target);
  if (principal === undefined) {
    throw new AuthenticationError("Authentication required.", {
      code: "ROVIX_AUTH_UNAUTHENTICATED",
    });
  }
  return principal;
}

interface ContainerLike {
  get(token: unknown): unknown;
  has(token: unknown): boolean;
}

function getContainerFromTarget(target: unknown): ContainerLike | undefined {
  if (typeof target !== "object" || target === null || !("container" in target)) {
    return undefined;
  }
  const candidate = (target as { container?: unknown }).container;
  if (
    typeof candidate === "object" &&
    candidate !== null &&
    "has" in candidate &&
    typeof candidate.has === "function" &&
    "get" in candidate &&
    typeof candidate.get === "function"
  ) {
    return candidate as ContainerLike;
  }
  return undefined;
}

function resolveAuthorizationService<TPrincipal extends AuthPrincipal>(
  target: unknown,
  options: AuthorizationCheckOptions<TPrincipal>,
): AuthorizationService<TPrincipal> {
  if (options.service !== undefined) {
    return options.service;
  }

  if (options.rbac !== undefined || options.resolver !== undefined) {
    return new AuthorizationService<TPrincipal>({
      ...(options.rbac !== undefined ? { rbac: options.rbac } : {}),
      ...(options.resolver !== undefined ? { resolver: options.resolver } : {}),
    });
  }

  const container = getContainerFromTarget(target);
  if (container !== undefined) {
    if (container.has(AUTHORIZATION_SERVICE_TOKEN)) {
      return container.get(AUTHORIZATION_SERVICE_TOKEN) as AuthorizationService<TPrincipal>;
    }
    const rbac = container.has(RBAC_POLICY_TOKEN)
      ? (container.get(RBAC_POLICY_TOKEN) as RbacPolicy)
      : undefined;
    const resolver = container.has(SUBJECT_ACCESS_RESOLVER_TOKEN)
      ? (container.get(SUBJECT_ACCESS_RESOLVER_TOKEN) as SubjectAccessResolver<TPrincipal>)
      : undefined;
    if (rbac !== undefined || resolver !== undefined) {
      return new AuthorizationService<TPrincipal>({ rbac, resolver });
    }
  }

  return defaultAuthorizationService as unknown as AuthorizationService<TPrincipal>;
}

const defaultAuthorizationService = new AuthorizationService();

/**
 * Middleware requiring an authenticated principal (throws 401 if unauthenticated).
 */
export function requireAuth<TContext extends object = object>(
  message?: string,
): HttpMiddleware<TContext> {
  return async (context, next) => {
    const principal = getOptionalAuthPrincipal(context);
    if (principal === undefined) {
      throw new AuthenticationError(message ?? "Authentication required.", {
        code: "ROVIX_AUTH_UNAUTHENTICATED",
      });
    }
    return next();
  };
}

/**
 * Middleware requiring a single role (throws 401 if unauthenticated, 403 if missing role).
 */
export function requireRole<
  TContext extends object = object,
  TPrincipal extends AuthPrincipal = AuthPrincipal,
>(
  role: string,
  options: Omit<AuthorizationCheckOptions<TPrincipal>, "mode"> = {},
): HttpMiddleware<TContext> {
  if (typeof role !== "string" || role.trim().length === 0) {
    throw new AuthConfigurationError(
      "ROVIX_AUTH_INVALID_ROLE",
      "Required role must be a non-empty string.",
    );
  }
  return requireRoles<TContext, TPrincipal>([role], { ...options, mode: "any" });
}

/**
 * Middleware requiring one or more roles (`mode: "any" | "all"`, defaults to `"any"`).
 */
export function requireRoles<
  TContext extends object = object,
  TPrincipal extends AuthPrincipal = AuthPrincipal,
>(
  roles: readonly string[],
  options: AuthorizationCheckOptions<TPrincipal> = {},
): HttpMiddleware<TContext> {
  if (roles.length === 0) {
    throw new AuthConfigurationError(
      "ROVIX_AUTH_INVALID_ROLE",
      "requireRoles requires at least one role.",
    );
  }
  const normalizedRoles: readonly string[] = Object.freeze([...roles]);
  const mode: PolicyMode = options.mode ?? "any";

  return async (context, next) => {
    const service = resolveAuthorizationService(context, options);
    await service.assertRoles(context, normalizedRoles, mode, options.message);
    return next();
  };
}

/**
 * Middleware requiring a single permission (throws 401 if unauthenticated, 403 if denied).
 */
export function requirePermission<
  TContext extends object = object,
  TPrincipal extends AuthPrincipal = AuthPrincipal,
>(
  permission: string,
  options: Omit<AuthorizationCheckOptions<TPrincipal>, "mode"> = {},
): HttpMiddleware<TContext> {
  if (typeof permission !== "string" || permission.trim().length === 0) {
    throw new AuthConfigurationError(
      "ROVIX_AUTH_INVALID_PERMISSION",
      "Required permission must be a non-empty string.",
    );
  }
  return requirePermissions<TContext, TPrincipal>([permission], { ...options, mode: "all" });
}

/**
 * Middleware requiring one or more permissions (`mode: "all" | "any"`, defaults to `"all"`).
 */
export function requirePermissions<
  TContext extends object = object,
  TPrincipal extends AuthPrincipal = AuthPrincipal,
>(
  permissions: readonly string[],
  options: AuthorizationCheckOptions<TPrincipal> = {},
): HttpMiddleware<TContext> {
  if (permissions.length === 0) {
    throw new AuthConfigurationError(
      "ROVIX_AUTH_INVALID_PERMISSION",
      "requirePermissions requires at least one permission.",
    );
  }
  const normalizedPermissions: readonly string[] = Object.freeze([...permissions]);
  const mode: PolicyMode = options.mode ?? "all";

  return async (context, next) => {
    const service = resolveAuthorizationService(context, options);
    await service.assertPermissions(context, normalizedPermissions, mode, options.message);
    return next();
  };
}

/**
 * Middleware enforcing a custom synchronous or asynchronous authorization policy.
 */
export function requirePolicy<
  TContext extends object = object,
  TPrincipal extends AuthPrincipal = AuthPrincipal,
>(
  policy: AuthorizationPolicy<TContext, TPrincipal>,
  options: Omit<AuthorizationCheckOptions<TPrincipal>, "mode"> = {},
): HttpMiddleware<TContext> {
  if (typeof policy !== "function") {
    throw new AuthConfigurationError(
      "ROVIX_AUTH_INVALID_POLICY",
      "Authorization policy must be a function.",
    );
  }

  return async (context, next) => {
    const service = resolveAuthorizationService(context, options);
    await service.assertPolicy(context, policy, options.message);
    return next();
  };
}

export interface AuthorizePolicyOptions<
  TContext extends object = object,
  TPrincipal extends AuthPrincipal = AuthPrincipal,
> extends Omit<AuthorizationCheckOptions<TPrincipal>, "mode"> {
  readonly permissionMode?: PolicyMode | undefined;
  readonly permissions?: readonly string[] | undefined;
  readonly policy?: AuthorizationPolicy<TContext, TPrincipal> | undefined;
  readonly roleMode?: PolicyMode | undefined;
  readonly roles?: readonly string[] | undefined;
}

/**
 * Combined declarative authorization guard checking roles, permissions, and/or
 * custom policies on an authenticated request.
 */
export function authorize<
  TContext extends object = object,
  TPrincipal extends AuthPrincipal = AuthPrincipal,
>(options: AuthorizePolicyOptions<TContext, TPrincipal> = {}): HttpMiddleware<TContext> {
  const roleMode = options.roleMode ?? "any";
  const permissionMode = options.permissionMode ?? "all";
  const roles = options.roles === undefined ? undefined : Object.freeze([...options.roles]);
  const permissions =
    options.permissions === undefined ? undefined : Object.freeze([...options.permissions]);

  return async (context, next) => {
    const service = resolveAuthorizationService(context, options);
    const principal = requireAuthenticatedPrincipal(context) as TPrincipal;
    const access = await service.resolveAccess(principal, context);

    if (roles !== undefined && !service.hasRole(access, roles, roleMode)) {
      throw new AuthorizationError(options.message ?? "Insufficient role privileges.", {
        code: "ROVIX_AUTH_FORBIDDEN_ROLE",
      });
    }

    if (permissions !== undefined && !service.hasPermission(access, permissions, permissionMode)) {
      throw new AuthorizationError(options.message ?? "Insufficient permissions.", {
        code: "ROVIX_AUTH_FORBIDDEN_PERMISSION",
      });
    }

    if (options.policy !== undefined) {
      const allowed = await options.policy(context, principal, access);
      if (!allowed) {
        throw new AuthorizationError(options.message ?? "Access denied by authorization policy.", {
          code: "ROVIX_AUTH_FORBIDDEN_POLICY",
        });
      }
    }

    return next();
  };
}

/**
 * Class-based authorization guard compatible with RovixJS DI (`static readonly inject`).
 */
export class AuthorizationGuard<
  TContext extends object = object,
  TPrincipal extends AuthPrincipal = AuthPrincipal,
> {
  static readonly inject = [AUTHORIZATION_SERVICE_TOKEN] as const;
  readonly #service: AuthorizationService<TPrincipal>;

  constructor(service: AuthorizationService<TPrincipal>) {
    this.#service = service;
  }

  requireAuth(message?: string): HttpMiddleware<TContext> {
    return requireAuth<TContext>(message);
  }

  requireRole(role: string, message?: string): HttpMiddleware<TContext> {
    return requireRole<TContext, TPrincipal>(role, { message, service: this.#service });
  }

  requireRoles(
    roles: readonly string[],
    options?: { readonly message?: string | undefined; readonly mode?: PolicyMode | undefined },
  ): HttpMiddleware<TContext> {
    return requireRoles<TContext, TPrincipal>(roles, { ...options, service: this.#service });
  }

  requirePermission(permission: string, message?: string): HttpMiddleware<TContext> {
    return requirePermission<TContext, TPrincipal>(permission, { message, service: this.#service });
  }

  requirePermissions(
    permissions: readonly string[],
    options?: { readonly message?: string | undefined; readonly mode?: PolicyMode | undefined },
  ): HttpMiddleware<TContext> {
    return requirePermissions<TContext, TPrincipal>(permissions, {
      ...options,
      service: this.#service,
    });
  }

  requirePolicy(
    policy: AuthorizationPolicy<TContext, TPrincipal>,
    message?: string,
  ): HttpMiddleware<TContext> {
    return requirePolicy<TContext, TPrincipal>(policy, { message, service: this.#service });
  }

  authorize(
    options: Omit<AuthorizePolicyOptions<TContext, TPrincipal>, "service" | "rbac" | "resolver">,
  ): HttpMiddleware<TContext> {
    return authorize<TContext, TPrincipal>({ ...options, service: this.#service });
  }
}
