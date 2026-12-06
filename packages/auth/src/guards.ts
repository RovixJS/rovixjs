import { isToken, type ProviderToken } from "@rovixjs/core";
import { type HttpMiddleware } from "@rovixjs/http";

import { clearAuthPrincipal, setAuthPrincipal } from "./context.js";
import { AuthConfigurationError, AuthenticationError } from "./errors.js";
import { AUTH_SERVICE_TOKEN, AUTH_STRATEGY_TOKEN } from "./tokens.js";

import type { AuthPrincipal, AuthStrategy } from "./contracts.js";

export interface AuthenticateOptions<TPrincipal extends AuthPrincipal = AuthPrincipal> {
  readonly onAuthenticated?:
    ((target: unknown, principal: TPrincipal) => Promise<void> | void) | undefined;
  readonly optional?: boolean | undefined;
  readonly rejectInvalidCredentials?: boolean | undefined;
  readonly strategyNames?: readonly string[] | undefined;
}

export interface AuthServiceOptions {
  readonly strategies: readonly AuthStrategy[];
}

function isStrategyArray(value: unknown): value is readonly AuthStrategy[] {
  return Array.isArray(value);
}

/**
 * Class-based authentication coordinator compatible with RovixJS DI (`static readonly inject`).
 */
export class AuthService {
  static readonly inject = [AUTH_STRATEGY_TOKEN] as const;
  readonly #strategies: readonly AuthStrategy[];
  readonly #byName: ReadonlyMap<string, AuthStrategy>;

  constructor(strategyOrStrategies: AuthStrategy | readonly AuthStrategy[] | AuthServiceOptions) {
    let strategies: readonly AuthStrategy[];
    if (isStrategyArray(strategyOrStrategies)) {
      strategies = strategyOrStrategies;
    } else if ("strategies" in strategyOrStrategies) {
      strategies = strategyOrStrategies.strategies;
    } else {
      strategies = [strategyOrStrategies];
    }

    if (strategies.length === 0) {
      throw new AuthConfigurationError(
        "ROVIX_AUTH_NO_STRATEGIES",
        "AuthService requires at least one AuthStrategy.",
      );
    }

    const byName = new Map<string, AuthStrategy>();
    for (const strategy of strategies) {
      if (byName.has(strategy.name)) {
        throw new AuthConfigurationError(
          "ROVIX_AUTH_DUPLICATE_STRATEGY",
          `Duplicate authentication strategy name "${strategy.name}".`,
        );
      }
      byName.set(strategy.name, strategy);
    }

    this.#strategies = Object.freeze([...strategies]);
    this.#byName = byName;
  }

  get strategies(): readonly AuthStrategy[] {
    return this.#strategies;
  }

  async authenticateRequest<TPrincipal extends AuthPrincipal = AuthPrincipal>(
    target: unknown,
    options: AuthenticateOptions<TPrincipal> = {},
  ): Promise<TPrincipal | undefined> {
    const selected = this.#resolveStrategies(options.strategyNames);
    let lastInvalidFailure:
      { readonly code?: string | undefined; readonly reason?: string | undefined } | undefined;
    let lastMissingFailure:
      { readonly code?: string | undefined; readonly reason?: string | undefined } | undefined;

    for (const strategy of selected) {
      const result = await strategy.authenticate(target);
      if (result.authenticated) {
        const principal = result.principal as TPrincipal;
        if (options.onAuthenticated !== undefined) {
          await options.onAuthenticated(target, principal);
        }
        if (typeof target === "object" && target !== null) {
          setAuthPrincipal(target, principal, strategy.name);
        }
        return principal;
      }
      const isMissing =
        result.missing === true ||
        result.code === "ROVIX_AUTH_MISSING_TOKEN" ||
        result.code === "ROVIX_AUTH_SESSION_MISSING" ||
        result.code === "ROVIX_AUTH_MISSING_CREDENTIALS";
      if (isMissing) {
        lastMissingFailure = result;
      } else {
        lastInvalidFailure = result;
      }
    }

    if (options.optional === true) {
      const shouldRejectInvalid = options.rejectInvalidCredentials ?? true;
      if (lastInvalidFailure !== undefined && shouldRejectInvalid) {
        throw new AuthenticationError(
          lastInvalidFailure.reason ?? "Invalid authentication credentials.",
          {
            code: lastInvalidFailure.code ?? "ROVIX_AUTH_INVALID_CREDENTIALS",
          },
        );
      }
      if (typeof target === "object" && target !== null) {
        clearAuthPrincipal(target);
      }
      return undefined;
    }

    const effectiveFailure = lastInvalidFailure ?? lastMissingFailure;
    throw new AuthenticationError(effectiveFailure?.reason ?? "Authentication required.", {
      code: effectiveFailure?.code ?? "ROVIX_AUTH_UNAUTHENTICATED",
    });
  }

  #resolveStrategies(strategyNames?: readonly string[]): readonly AuthStrategy[] {
    if (strategyNames === undefined || strategyNames.length === 0) {
      return this.#strategies;
    }
    const resolved: AuthStrategy[] = [];
    for (const name of strategyNames) {
      const strategy = this.#byName.get(name);
      if (strategy === undefined) {
        throw new AuthConfigurationError(
          "ROVIX_AUTH_UNKNOWN_STRATEGY",
          `Authentication strategy "${name}" is not registered.`,
        );
      }
      resolved.push(strategy);
    }
    return resolved;
  }
}

export type AuthStrategySource<TPrincipal extends AuthPrincipal = AuthPrincipal> =
  | AuthService
  | AuthStrategy<TPrincipal>
  | readonly AuthStrategy<TPrincipal>[]
  | ProviderToken<AuthService>
  | ProviderToken<AuthStrategy<TPrincipal>>;

function isContainerLike(
  value: unknown,
): value is { get(token: ProviderToken): unknown; has(token: ProviderToken): boolean } {
  return (
    typeof value === "object" &&
    value !== null &&
    "has" in value &&
    typeof value.has === "function" &&
    "get" in value &&
    typeof value.get === "function"
  );
}

function isTokenLike(value: unknown): value is ProviderToken {
  return (
    isToken(value) ||
    typeof value === "symbol" ||
    typeof value === "string" ||
    typeof value === "function"
  );
}

function resolveAuthServiceFromTarget(
  target: unknown,
  source: AuthStrategySource | undefined,
): AuthService {
  if (source instanceof AuthService) {
    return source;
  }
  if (Array.isArray(source)) {
    return new AuthService(source);
  }
  if (typeof source === "object" && "authenticate" in source) {
    return new AuthService(source);
  }

  const container =
    typeof target === "object" && target !== null && "container" in target
      ? (target as { container?: unknown }).container
      : undefined;

  if (isContainerLike(container)) {
    if (source !== undefined && isTokenLike(source)) {
      if (!container.has(source)) {
        throw new AuthConfigurationError(
          "ROVIX_AUTH_PROVIDER_MISSING",
          "Requested authentication provider token is not registered in the container.",
        );
      }
      const resolved = container.get(source);
      if (resolved instanceof AuthService) {
        return resolved;
      }
      return new AuthService(resolved as AuthStrategy);
    }

    if (container.has(AUTH_SERVICE_TOKEN)) {
      return container.get(AUTH_SERVICE_TOKEN) as AuthService;
    }
    if (container.has(AUTH_STRATEGY_TOKEN)) {
      return new AuthService(container.get(AUTH_STRATEGY_TOKEN) as AuthStrategy);
    }
  }

  throw new AuthConfigurationError(
    "ROVIX_AUTH_SERVICE_UNAVAILABLE",
    "No AuthStrategy or AuthService was provided or registered in the DI container.",
  );
}

/**
 * Functional authentication guard middleware.
 * Authenticates the request using the supplied strategy, AuthService, or DI token
 * and attaches the typed principal to request context without global mutable state.
 */
export function authenticate<
  TContext extends object = object,
  TPrincipal extends AuthPrincipal = AuthPrincipal,
>(
  source?: AuthStrategySource<TPrincipal> | AuthenticateOptions<TPrincipal>,
  maybeOptions?: AuthenticateOptions<TPrincipal>,
): HttpMiddleware<TContext> {
  let resolvedSource: AuthStrategySource<TPrincipal> | undefined;
  let options: AuthenticateOptions<TPrincipal>;

  if (
    source !== undefined &&
    !Array.isArray(source) &&
    typeof source === "object" &&
    !("authenticate" in source) &&
    !("authenticateRequest" in source) &&
    !("id" in source) &&
    !("description" in source)
  ) {
    resolvedSource = undefined;
    options = source as AuthenticateOptions<TPrincipal>;
  } else {
    resolvedSource = source as AuthStrategySource<TPrincipal> | undefined;
    options = maybeOptions ?? {};
  }

  // Pre-compile AuthService once at middleware creation when given concrete strategies
  const precompiledService =
    resolvedSource instanceof AuthService
      ? resolvedSource
      : Array.isArray(resolvedSource) ||
          (typeof resolvedSource === "object" && "authenticate" in resolvedSource)
        ? new AuthService(resolvedSource as AuthStrategy | readonly AuthStrategy[])
        : undefined;

  return async (context, next) => {
    const service = precompiledService ?? resolveAuthServiceFromTarget(context, resolvedSource);
    await service.authenticateRequest(context, options);
    return next();
  };
}

/**
 * Convenience functional guard for optional authentication.
 * Proceeds when credentials are absent, while still rejecting malformed/invalid
 * credentials if supplied.
 */
export function optionalAuthenticate<
  TContext extends object = object,
  TPrincipal extends AuthPrincipal = AuthPrincipal,
>(
  source?: AuthStrategySource<TPrincipal>,
  options: Omit<AuthenticateOptions<TPrincipal>, "optional"> = {},
): HttpMiddleware<TContext> {
  if (source === undefined) {
    return authenticate<TContext, TPrincipal>({ ...options, optional: true });
  }
  return authenticate<TContext, TPrincipal>(source, { ...options, optional: true });
}

/**
 * Class-based authentication guard compatible with RovixJS DI (`static readonly inject`).
 */
export class AuthGuard<TContext extends object = object> {
  static readonly inject = [AUTH_SERVICE_TOKEN] as const;
  readonly #authService: AuthService;
  readonly #options: AuthenticateOptions;

  constructor(authService: AuthService, options: AuthenticateOptions = {}) {
    this.#authService = authService;
    this.#options = options;
  }

  readonly handle: HttpMiddleware<TContext> = async (context, next) => {
    await this.#authService.authenticateRequest(context, this.#options);
    return next();
  };

  middleware(options?: AuthenticateOptions): HttpMiddleware<TContext> {
    const merged = options === undefined ? this.#options : { ...this.#options, ...options };
    return async (context, next) => {
      await this.#authService.authenticateRequest(context, merged);
      return next();
    };
  }
}
