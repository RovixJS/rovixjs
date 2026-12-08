import { AuthenticationError } from "./errors.js";
import { AUTH_CONTEXT_TOKEN } from "./tokens.js";

import type { AuthPrincipal, MutableAuthContext } from "./contracts.js";

const principalByTarget = new WeakMap<object, AuthPrincipal>();
const strategyByTarget = new WeakMap<object, string>();

function isObject(value: unknown): value is object {
  return typeof value === "object" && value !== null;
}

function getTargetRequest(target: unknown): object | undefined {
  if (isObject(target) && "request" in target && isObject(target.request)) {
    return target.request;
  }
  return undefined;
}

interface ContainerLike {
  get(token: unknown): unknown;
  has(token: unknown): boolean;
}

function getRequestContainer(target: unknown): ContainerLike | undefined {
  if (!isObject(target) || !("container" in target)) {
    return undefined;
  }
  const container = (target as { container?: unknown }).container;
  if (
    isObject(container) &&
    "has" in container &&
    typeof container.has === "function" &&
    "get" in container &&
    typeof container.get === "function"
  ) {
    return container as ContainerLike;
  }
  return undefined;
}

export function createRequestAuthContext<
  TPrincipal extends AuthPrincipal = AuthPrincipal,
>(): MutableAuthContext<TPrincipal> {
  return {
    get authenticated(): boolean {
      return this.principal !== undefined;
    },
    principal: undefined,
    strategyName: undefined,
  };
}

/**
 * Attach an authenticated principal to the request context non-destructively
 * (WeakMap keyed on both request and context objects, plus request-scoped DI
 * `AUTH_CONTEXT_TOKEN` when registered).
 */
export function setAuthPrincipal(
  target: object,
  principal: AuthPrincipal,
  strategyName?: string,
): void {
  const frozenPrincipal = Object.freeze({ ...principal });
  principalByTarget.set(target, frozenPrincipal);
  if (strategyName !== undefined) {
    strategyByTarget.set(target, strategyName);
  }

  const req = getTargetRequest(target);
  if (req !== undefined) {
    principalByTarget.set(req, frozenPrincipal);
    if (strategyName !== undefined) {
      strategyByTarget.set(req, strategyName);
    }
  }

  const container = getRequestContainer(target);
  if (container !== undefined && container.has(AUTH_CONTEXT_TOKEN)) {
    const authCtx = container.get(AUTH_CONTEXT_TOKEN) as MutableAuthContext;
    authCtx.principal = frozenPrincipal;
    authCtx.strategyName = strategyName ?? frozenPrincipal.authMethod;
  }
}

/**
 * Remove any authenticated principal bound to the given context or request.
 */
export function clearAuthPrincipal(target: object): void {
  principalByTarget.delete(target);
  strategyByTarget.delete(target);

  const req = getTargetRequest(target);
  if (req !== undefined) {
    principalByTarget.delete(req);
    strategyByTarget.delete(req);
  }

  const container = getRequestContainer(target);
  if (container !== undefined && container.has(AUTH_CONTEXT_TOKEN)) {
    const authCtx = container.get(AUTH_CONTEXT_TOKEN) as MutableAuthContext;
    authCtx.principal = undefined;
    authCtx.strategyName = undefined;
  }
}

/**
 * Retrieve the authenticated principal from a `RouteContext`, `HttpRequest`,
 * or request-scoped DI `AUTH_CONTEXT_TOKEN`, returning `undefined` if unauthenticated.
 */
// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
export function getOptionalAuthPrincipal<TPrincipal extends AuthPrincipal = AuthPrincipal>(
  target: object,
): TPrincipal | undefined {
  const direct = principalByTarget.get(target);
  if (direct !== undefined) {
    return direct as TPrincipal;
  }

  const req = getTargetRequest(target);
  if (req !== undefined) {
    const fromReq = principalByTarget.get(req);
    if (fromReq !== undefined) {
      return fromReq as TPrincipal;
    }
  }

  const container = getRequestContainer(target);
  if (container !== undefined && container.has(AUTH_CONTEXT_TOKEN)) {
    return (container.get(AUTH_CONTEXT_TOKEN) as MutableAuthContext<TPrincipal>).principal;
  }

  return undefined;
}

/**
 * Retrieve the authenticated principal or throw `AuthenticationError` (401).
 */
// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
export function getAuthPrincipal<TPrincipal extends AuthPrincipal = AuthPrincipal>(
  target: object,
): TPrincipal {
  const principal = getOptionalAuthPrincipal<TPrincipal>(target);
  if (principal === undefined) {
    throw new AuthenticationError("Authentication required.", {
      code: "ROVIX_AUTH_UNAUTHENTICATED",
    });
  }
  return principal;
}

export function isAuthenticated(target: object): boolean {
  return getOptionalAuthPrincipal(target) !== undefined;
}

export function getAuthStrategyName(target: object): string | undefined {
  const direct = strategyByTarget.get(target);
  if (direct !== undefined) {
    return direct;
  }
  const req = getTargetRequest(target);
  if (req !== undefined) {
    return strategyByTarget.get(req);
  }
  return undefined;
}
