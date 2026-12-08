import {
  clearAuthPrincipal,
  extractCookieToken,
  setAuthPrincipal,
  type AuthPrincipal,
  type AuthStrategy,
  type AuthenticationResult,
  type CredentialExtractor,
} from "@rovixjs/auth";
import { appendSetCookie, type HttpMiddleware } from "@rovixjs/http";

import type { ActiveSession, SessionService } from "./session.js";

export interface SessionPrincipal<TData = Readonly<Record<string, unknown>>> extends AuthPrincipal {
  readonly authMethod: "session";
  readonly sessionData?: TData | undefined;
}

const sessionByTarget = new WeakMap<object, ActiveSession<unknown>>();

function getRequestObject(target: unknown): object | undefined {
  if (typeof target !== "object" || target === null) {
    return undefined;
  }
  if ("request" in target && typeof target.request === "object" && target.request !== null) {
    return target.request;
  }
  return undefined;
}

export function setSessionContext<TData>(target: object, session: ActiveSession<TData>): void {
  sessionByTarget.set(target, session);
  const req = getRequestObject(target);
  if (req !== undefined) {
    sessionByTarget.set(req, session);
  }
}

export function getSessionContext<TData = Readonly<Record<string, unknown>>>(
  target: object,
): ActiveSession<TData> | undefined {
  const direct = sessionByTarget.get(target);
  if (direct !== undefined) {
    return direct as ActiveSession<TData>;
  }
  const req = getRequestObject(target);
  if (req !== undefined) {
    return sessionByTarget.get(req) as ActiveSession<TData> | undefined;
  }
  return undefined;
}

export function clearSessionContext(target: object): void {
  sessionByTarget.delete(target);
  const req = getRequestObject(target);
  if (req !== undefined) {
    sessionByTarget.delete(req);
  }
}

function toSessionPrincipal<TData>(session: ActiveSession<TData>): SessionPrincipal<TData> {
  const { record } = session;
  return Object.freeze({
    authMethod: "session" as const,
    expiresAt: record.expiresAtMs,
    issuedAt: record.createdAtMs,
    ...(record.permissions !== undefined ? { permissions: record.permissions } : {}),
    ...(record.roles !== undefined ? { roles: record.roles } : {}),
    ...(record.data !== undefined ? { sessionData: record.data } : {}),
    sessionId: record.id,
    subject: record.userId,
  });
}

export interface SessionStrategyOptions {
  readonly extractor?: CredentialExtractor | undefined;
  readonly name?: string | undefined;
}

/**
 * Create an {@link AuthStrategy} backed by {@link SessionService}.
 * Plugs directly into `authenticate()` and `AuthGuard`.
 */
export function createSessionStrategy<TData = Readonly<Record<string, unknown>>>(
  sessionService: SessionService<TData>,
  options: SessionStrategyOptions = {},
): AuthStrategy<SessionPrincipal<TData>> {
  const extractor = options.extractor ?? extractCookieToken(sessionService.cookieName);
  const name = options.name ?? "session";

  return Object.freeze({
    name,
    async authenticate(target: unknown): Promise<AuthenticationResult<SessionPrincipal<TData>>> {
      let sessionId: string | undefined;
      try {
        sessionId = await extractor(target);
      } catch (cause) {
        return {
          authenticated: false,
          code:
            cause instanceof Error && "code" in cause
              ? String((cause as { code: unknown }).code)
              : "ROVIX_AUTH_MALFORMED_CREDENTIALS",
          reason: cause instanceof Error ? cause.message : "Malformed session cookie.",
        };
      }

      if (sessionId === undefined) {
        return {
          authenticated: false,
          code: "ROVIX_AUTH_SESSION_MISSING",
          missing: true,
          reason: "Missing session cookie.",
        };
      }

      const loaded = await sessionService.getSession(sessionId);
      if (loaded === undefined) {
        return {
          authenticated: false,
          code: "ROVIX_AUTH_SESSION_INVALID",
          reason: "Invalid or expired session.",
        };
      }

      if (typeof target === "object" && target !== null) {
        setSessionContext(target, loaded.session);
      }

      return {
        authenticated: true,
        principal: toSessionPrincipal(loaded.session),
      };
    },
  });
}

export interface SessionMiddlewareOptions {
  readonly clearInvalidCookie?: boolean | undefined;
  readonly extractor?: CredentialExtractor | undefined;
  readonly required?: boolean | undefined;
}

/**
 * Middleware that loads an active session from the request cookie, attaches
 * both the session (`getSessionContext`) and principal (`getAuthPrincipal`),
 * handles sliding cookie refresh headers, and optionally clears stale cookies.
 */
export function sessionMiddleware<
  TContext extends object = object,
  TData = Readonly<Record<string, unknown>>,
>(
  sessionService: SessionService<TData>,
  options: SessionMiddlewareOptions = {},
): HttpMiddleware<TContext> {
  const extractor = options.extractor ?? extractCookieToken(sessionService.cookieName);
  const clearInvalidCookie = options.clearInvalidCookie ?? true;

  return async (context, next) => {
    let sessionId: string | undefined;
    let invalidCookiePresent = false;

    try {
      sessionId = await extractor(context);
    } catch {
      invalidCookiePresent = true;
    }

    let refreshedCookieHeader: string | undefined;

    if (sessionId !== undefined) {
      const loaded = await sessionService.getSession(sessionId);
      if (loaded !== undefined) {
        setSessionContext(context, loaded.session);
        setAuthPrincipal(context, toSessionPrincipal(loaded.session), "session");
        if (loaded.refreshed) {
          refreshedCookieHeader = loaded.session.setCookieHeader;
        }
      } else {
        invalidCookiePresent = true;
        clearSessionContext(context);
        clearAuthPrincipal(context);
      }
    }

    const response = await next();

    if (refreshedCookieHeader !== undefined) {
      return appendSetCookie(response, refreshedCookieHeader);
    }

    if (invalidCookiePresent && clearInvalidCookie) {
      return appendSetCookie(response, sessionService.serializeLogoutCookie());
    }

    return response;
  };
}
