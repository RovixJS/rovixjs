import { randomBytes, timingSafeEqual } from "node:crypto";

import { ForbiddenError, type HttpMiddleware, type HttpRequest } from "@rovixjs/http";

export interface CsrfCookieOptions {
  readonly domain?: string | undefined;
  readonly httpOnly?: boolean | undefined;
  readonly maxAge?: number | undefined;
  readonly name?: string | undefined;
  readonly path?: string | undefined;
  readonly sameSite?: "lax" | "none" | "strict" | undefined;
  readonly secure?: boolean | undefined;
}

export interface CsrfOptions {
  readonly cookie?: CsrfCookieOptions | undefined;
  readonly getToken?:
    ((context: unknown) => string | undefined | Promise<string | undefined>) | undefined;
  readonly ignoredMethods?: readonly string[] | undefined;
}

const defaultIgnoredMethods = Object.freeze(["GET", "HEAD", "OPTIONS"]);
const defaultCookieName = "rvx-csrf";

export function generateCsrfToken(): string {
  return randomBytes(32).toString("hex");
}

function safeCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.byteLength !== bufB.byteLength) {
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

const FORBIDDEN_COOKIE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function parseCookies(headerValue: unknown): Record<string, string> {
  const result: Record<string, string> = Object.create(null) as Record<string, string>;
  if (typeof headerValue !== "string" || headerValue.trim().length === 0) {
    return result;
  }

  const pairs = headerValue.split(";");
  for (const pair of pairs) {
    const idx = pair.indexOf("=");
    if (idx === -1) {
      continue;
    }
    const key = pair.slice(0, idx).trim();
    const value = pair.slice(idx + 1).trim();
    if (key.length > 0 && !FORBIDDEN_COOKIE_KEYS.has(key)) {
      try {
        result[key] = decodeURIComponent(value);
      } catch {
        // Ignore malformed percent-encoding in untrusted cookie values
      }
    }
  }
  return result;
}

function formatSetCookie(name: string, value: string, options: CsrfCookieOptions = {}): string {
  const parts = [`${encodeURIComponent(name)}=${encodeURIComponent(value)}`];
  parts.push(`Path=${options.path ?? "/"}`);
  if (options.domain !== undefined) {
    parts.push(`Domain=${options.domain}`);
  }
  if (options.maxAge !== undefined) {
    parts.push(`Max-Age=${String(options.maxAge)}`);
  }
  parts.push(`SameSite=${options.sameSite ?? "lax"}`);
  if (options.secure !== false) {
    parts.push("Secure");
  }
  if (options.httpOnly === true) {
    parts.push("HttpOnly");
  }
  return parts.join("; ");
}

function extractRequest(context: unknown): HttpRequest | undefined {
  if (typeof context === "object" && context !== null) {
    if ("request" in context && typeof context.request === "object") {
      return (context as { request: HttpRequest }).request;
    }
    if ("method" in context && "headers" in context && "url" in context) {
      return context as HttpRequest;
    }
  }
  return undefined;
}

export function csrf<TContext>(options: CsrfOptions = {}): HttpMiddleware<TContext> {
  const cookieOptions = options.cookie ?? {};
  const cookieName = cookieOptions.name ?? defaultCookieName;
  const ignoredMethods = new Set(
    (options.ignoredMethods ?? defaultIgnoredMethods).map((m) => m.toUpperCase()),
  );

  return async (context, next) => {
    const request = extractRequest(context);
    if (request === undefined) {
      return next();
    }

    const cookies = parseCookies(request.headers["cookie"]);
    let cookieToken = cookies[cookieName];
    let isNewToken = false;

    if (cookieToken === undefined || cookieToken.trim().length === 0) {
      cookieToken = generateCsrfToken();
      isNewToken = true;
    }

    const method = request.method.toUpperCase();
    if (!ignoredMethods.has(method)) {
      let submittedToken: string | undefined;

      if (options.getToken !== undefined) {
        submittedToken = await options.getToken(context);
      } else {
        const headerToken = request.headers["x-csrf-token"] ?? request.headers["x-xsrf-token"];
        if (typeof headerToken === "string") {
          submittedToken = headerToken.trim();
        }
      }

      if (submittedToken === undefined || submittedToken.length === 0) {
        throw new ForbiddenError("CSRF token missing.", {
          code: "ROVIX_CSRF_MISSING",
        });
      }

      if (!safeCompare(submittedToken, cookieToken)) {
        throw new ForbiddenError("Invalid CSRF token.", {
          code: "ROVIX_CSRF_INVALID",
        });
      }
    }

    const response = await next();

    if (isNewToken) {
      const setCookieValue = formatSetCookie(cookieName, cookieToken, cookieOptions);
      const existingSetCookie = response.headers?.["set-cookie"];
      let newSetCookie: readonly string[];

      if (Array.isArray(existingSetCookie)) {
        newSetCookie = [...(existingSetCookie as readonly string[]), setCookieValue];
      } else if (typeof existingSetCookie === "string") {
        newSetCookie = [existingSetCookie, setCookieValue];
      } else {
        newSetCookie = [setCookieValue];
      }

      return Object.freeze({
        ...response,
        headers: Object.freeze({
          ...(response.headers ?? {}),
          "set-cookie": Object.freeze(newSetCookie),
        }),
      });
    }

    return response;
  };
}
