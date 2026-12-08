import {
  HttpResponseError,
  type HttpRequest,
  type HttpResponse,
  type HttpResponseHeaderValue,
} from "./index.js";

export type CookieSameSite = "lax" | "none" | "strict";

export interface CookieSerializeOptions {
  readonly domain?: string | undefined;
  readonly encode?: ((value: string) => string) | undefined;
  readonly expires?: Date | undefined;
  readonly httpOnly?: boolean | undefined;
  readonly maxAge?: number | undefined;
  readonly partitioned?: boolean | undefined;
  readonly path?: string | undefined;
  readonly sameSite?: CookieSameSite | undefined;
  readonly secure?: boolean | undefined;
}

export interface AuthCookieOptions extends CookieSerializeOptions {
  readonly allowInsecureInProduction?: boolean | undefined;
  readonly environment?: "development" | "production" | "test" | undefined;
}

export interface CookieParseOptions {
  readonly decode?: ((value: string) => string) | undefined;
}

// RFC 6265 §4.1.1 cookie-name token: US-ASCII excluding CTLs and separators
const VALID_COOKIE_NAME_REGEX = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
// eslint-disable-next-line no-control-regex
const CONTROL_OR_NEWLINE_REGEX = /[\u0000-\u001F\u007F]/;
const FORBIDDEN_RECORD_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const EPOCH_DATE = new Date(0);

function assertValidCookieName(name: string): void {
  if (typeof name !== "string" || name.length === 0) {
    throw new HttpResponseError("Cookie name must be a non-empty string.");
  }
  if (!VALID_COOKIE_NAME_REGEX.test(name)) {
    throw new HttpResponseError(
      `Cookie name "${name}" contains invalid characters (RFC 6265 token required).`,
    );
  }
  if (FORBIDDEN_RECORD_KEYS.has(name)) {
    throw new HttpResponseError(`Cookie name "${name}" is forbidden.`);
  }
}

function assertSafeAttributeValue(label: string, value: string): void {
  if (CONTROL_OR_NEWLINE_REGEX.test(value) || value.includes(";")) {
    throw new HttpResponseError(
      `Cookie ${label} must not contain control characters, CR/LF, or ';'.`,
    );
  }
}

function formatSameSite(sameSite: CookieSameSite): string {
  if (sameSite === "strict") {
    return "Strict";
  }
  if (sameSite === "lax") {
    return "Lax";
  }
  return "None";
}

function validateCookieOptions(name: string, options: CookieSerializeOptions): void {
  if (options.domain !== undefined) {
    if (options.domain.length === 0) {
      throw new HttpResponseError("Cookie domain must not be empty.");
    }
    assertSafeAttributeValue("domain", options.domain);
    if (/\s/.test(options.domain)) {
      throw new HttpResponseError("Cookie domain must not contain whitespace.");
    }
  }

  if (options.path !== undefined) {
    if (options.path.length === 0) {
      throw new HttpResponseError("Cookie path must not be empty.");
    }
    assertSafeAttributeValue("path", options.path);
  }

  if (options.maxAge !== undefined) {
    if (!Number.isFinite(options.maxAge) || !Number.isInteger(options.maxAge)) {
      throw new HttpResponseError("Cookie Max-Age must be a finite integer.");
    }
    if (options.maxAge < 0) {
      throw new HttpResponseError("Cookie Max-Age must be non-negative.");
    }
  }

  if (options.expires !== undefined) {
    if (!(options.expires instanceof Date) || Number.isNaN(options.expires.getTime())) {
      throw new HttpResponseError("Cookie Expires must be a valid Date.");
    }
  }

  if (options.sameSite === "none" && options.secure !== true) {
    throw new HttpResponseError('Cookie with SameSite="none" must also set secure: true.');
  }

  if (options.partitioned === true && options.secure !== true) {
    throw new HttpResponseError("Partitioned cookies must set secure: true.");
  }

  if (name.startsWith("__Secure-") && options.secure !== true) {
    throw new HttpResponseError(
      `Cookie "${name}" uses "__Secure-" prefix and requires secure: true.`,
    );
  }

  if (name.startsWith("__Host-")) {
    if (options.secure !== true) {
      throw new HttpResponseError(
        `Cookie "${name}" uses "__Host-" prefix and requires secure: true.`,
      );
    }
    if (options.path !== "/") {
      throw new HttpResponseError(`Cookie "${name}" uses "__Host-" prefix and requires path: "/".`);
    }
    if (options.domain !== undefined) {
      throw new HttpResponseError(
        `Cookie "${name}" uses "__Host-" prefix and must not specify a domain.`,
      );
    }
  }
}

/**
 * Resolve secure defaults for authentication-related cookies.
 * Never silently sets `secure: false` in production.
 */
export function resolveAuthCookieOptions(options: AuthCookieOptions = {}): CookieSerializeOptions {
  const isProduction =
    options.environment === "production" ||
    (options.environment === undefined &&
      typeof process !== "undefined" &&
      process.env["NODE_ENV"] === "production");

  const secure = options.secure ?? true;

  if (isProduction && !secure && options.allowInsecureInProduction !== true) {
    throw new HttpResponseError(
      "Authentication cookies cannot disable the Secure flag in production without explicit allowInsecureInProduction: true.",
    );
  }

  return Object.freeze({
    ...(options.domain !== undefined ? { domain: options.domain } : {}),
    ...(options.encode !== undefined ? { encode: options.encode } : {}),
    ...(options.expires !== undefined ? { expires: options.expires } : {}),
    httpOnly: options.httpOnly ?? true,
    ...(options.maxAge !== undefined ? { maxAge: options.maxAge } : {}),
    ...(options.partitioned !== undefined ? { partitioned: options.partitioned } : {}),
    path: options.path ?? "/",
    sameSite: options.sameSite ?? "lax",
    secure,
  });
}

/**
 * Serialize a cookie into an RFC 6265 `Set-Cookie` header value with strict
 * validation against cookie/header injection.
 */
export function serializeCookie(
  name: string,
  value: string,
  options: CookieSerializeOptions = {},
): string {
  assertValidCookieName(name);

  if (typeof value !== "string") {
    throw new HttpResponseError("Cookie value must be a string.");
  }
  if (CONTROL_OR_NEWLINE_REGEX.test(value)) {
    throw new HttpResponseError("Cookie value must not contain control characters or CR/LF.");
  }

  const encoder = options.encode ?? encodeURIComponent;
  const encodedValue = encoder(value);
  if (CONTROL_OR_NEWLINE_REGEX.test(encodedValue) || encodedValue.includes(";")) {
    throw new HttpResponseError(
      "Encoded cookie value must not contain control characters, CR/LF, or ';'.",
    );
  }

  validateCookieOptions(name, options);

  const parts = [`${name}=${encodedValue}`];

  if (options.maxAge !== undefined) {
    parts.push(`Max-Age=${String(options.maxAge)}`);
  }
  if (options.domain !== undefined) {
    parts.push(`Domain=${options.domain}`);
  }
  if (options.path !== undefined) {
    parts.push(`Path=${options.path}`);
  }
  if (options.expires !== undefined) {
    parts.push(`Expires=${options.expires.toUTCString()}`);
  }
  if (options.httpOnly === true) {
    parts.push("HttpOnly");
  }
  if (options.secure === true) {
    parts.push("Secure");
  }
  if (options.partitioned === true) {
    parts.push("Partitioned");
  }
  if (options.sameSite !== undefined) {
    parts.push(`SameSite=${formatSameSite(options.sameSite)}`);
  }

  return parts.join("; ");
}

/**
 * Serialize an expired `Set-Cookie` header value to delete a cookie on the client.
 */
export function serializeDeletedCookie(name: string, options: CookieSerializeOptions = {}): string {
  return serializeCookie(name, "", {
    ...options,
    expires: EPOCH_DATE,
    maxAge: 0,
  });
}

const emptyCookies: Readonly<Record<string, string>> = Object.freeze(
  Object.create(null) as Record<string, string>,
);

function defaultDecodeCookieValue(raw: string): string {
  if (!raw.includes("%")) {
    return raw;
  }
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/**
 * Parse a `Cookie` header string into a frozen null-prototype dictionary.
 * Rejects prototype-pollution keys and unsafe control characters.
 */
export function parseCookies(
  headerValue: string | readonly string[] | undefined,
  options: CookieParseOptions = {},
): Readonly<Record<string, string>> {
  if (headerValue === undefined) {
    return emptyCookies;
  }

  const combined = Array.isArray(headerValue)
    ? headerValue.join("; ")
    : typeof headerValue === "string"
      ? headerValue
      : "";

  if (combined.trim().length === 0) {
    return emptyCookies;
  }

  const decode = options.decode ?? defaultDecodeCookieValue;
  const result = Object.create(null) as Record<string, string>;
  const pairs = combined.split(";");

  for (const pair of pairs) {
    const eqIndex = pair.indexOf("=");
    if (eqIndex <= 0) {
      continue;
    }

    const rawKey = pair.slice(0, eqIndex).trim();
    if (
      rawKey.length === 0 ||
      FORBIDDEN_RECORD_KEYS.has(rawKey) ||
      !VALID_COOKIE_NAME_REGEX.test(rawKey)
    ) {
      continue;
    }

    if (Object.hasOwn(result, rawKey)) {
      // RFC 6265: first matching cookie takes precedence
      continue;
    }

    let rawVal = pair.slice(eqIndex + 1).trim();
    if (rawVal.length >= 2 && rawVal.startsWith('"') && rawVal.endsWith('"')) {
      rawVal = rawVal.slice(1, -1);
    }

    if (CONTROL_OR_NEWLINE_REGEX.test(rawVal)) {
      continue;
    }

    const decoded = decode(rawVal);
    if (CONTROL_OR_NEWLINE_REGEX.test(decoded)) {
      continue;
    }

    result[rawKey] = decoded;
  }

  return Object.freeze(result);
}

function extractRequestFromTarget(target: unknown): HttpRequest | undefined {
  if (typeof target !== "object" || target === null) {
    return undefined;
  }
  if ("request" in target && typeof target.request === "object" && target.request !== null) {
    return target.request as HttpRequest;
  }
  if ("headers" in target && typeof target.headers === "object" && target.headers !== null) {
    return target as HttpRequest;
  }
  return undefined;
}

/**
 * Parse cookies directly from an `HttpRequest` or `RouteContext`.
 */
export function parseRequestCookies(
  target: unknown,
  options?: CookieParseOptions,
): Readonly<Record<string, string>> {
  const request = extractRequestFromTarget(target);
  if (request === undefined) {
    return emptyCookies;
  }
  return parseCookies(request.headers["cookie"], options);
}

/**
 * Append a `Set-Cookie` header string to an immutable `HttpResponse` without
 * overwriting existing `Set-Cookie` headers.
 */
export function appendSetCookie(response: HttpResponse, setCookieValue: string): HttpResponse {
  if (CONTROL_OR_NEWLINE_REGEX.test(setCookieValue)) {
    throw new HttpResponseError(
      "Set-Cookie header value must not contain control characters or CR/LF.",
    );
  }

  const existing = response.headers?.["set-cookie"];
  let nextSetCookie: HttpResponseHeaderValue;

  if (Array.isArray(existing)) {
    nextSetCookie = Object.freeze([...(existing as readonly string[]), setCookieValue]);
  } else if (typeof existing === "string") {
    nextSetCookie = Object.freeze([existing, setCookieValue]);
  } else {
    nextSetCookie = Object.freeze([setCookieValue]);
  }

  return Object.freeze({
    ...response,
    headers: Object.freeze({
      ...(response.headers ?? {}),
      "set-cookie": nextSetCookie,
    }),
  });
}

/**
 * Set a cookie on an `HttpResponse` and return the updated frozen response.
 */
export function withCookie(
  response: HttpResponse,
  name: string,
  value: string,
  options?: CookieSerializeOptions,
): HttpResponse {
  return appendSetCookie(response, serializeCookie(name, value, options));
}

/**
 * Delete a cookie on an `HttpResponse` and return the updated frozen response.
 */
export function withoutCookie(
  response: HttpResponse,
  name: string,
  options?: CookieSerializeOptions,
): HttpResponse {
  return appendSetCookie(response, serializeDeletedCookie(name, options));
}
