import { parseRequestCookies, type HttpRequest } from "@rovixjs/http";

import { AuthenticationError } from "./errors.js";

import type { CredentialExtractor } from "./contracts.js";

// eslint-disable-next-line no-control-regex
const CONTROL_CHAR_REGEX = /[\u0000-\u001F\u007F]/;

function extractHttpRequest(target: unknown): HttpRequest | undefined {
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

function getHeaderRaw(
  request: HttpRequest,
  headerName: string,
): string | readonly string[] | undefined {
  const lower = headerName.toLowerCase();
  const direct = request.headers[lower];
  if (direct !== undefined) {
    return direct;
  }
  for (const key of Object.keys(request.headers)) {
    if (key.toLowerCase() === lower) {
      return request.headers[key];
    }
  }
  return undefined;
}

export interface BearerExtractorOptions {
  readonly headerName?: string | undefined;
  readonly maxLength?: number | undefined;
  readonly scheme?: string | undefined;
  readonly strictScheme?: boolean | undefined;
}

/**
 * Extract a Bearer token from the `Authorization` header (or configured header).
 * Rejects duplicate headers, malformed schemes, internal whitespace, and empty tokens.
 */
export function extractBearerToken(options: BearerExtractorOptions = {}): CredentialExtractor {
  const headerName = (options.headerName ?? "authorization").toLowerCase();
  const scheme = options.scheme ?? "Bearer";
  const schemeLower = scheme.toLowerCase();
  const strictScheme = options.strictScheme ?? true;
  const maxLength = options.maxLength ?? 16_384;

  return (target: unknown): string | undefined => {
    const request = extractHttpRequest(target);
    if (request === undefined) {
      return undefined;
    }

    const raw = getHeaderRaw(request, headerName);
    if (raw === undefined) {
      return undefined;
    }
    if (Array.isArray(raw)) {
      throw new AuthenticationError("Malformed authorization header.", {
        code: "ROVIX_AUTH_MALFORMED_CREDENTIALS",
      });
    }
    if (typeof raw !== "string" || CONTROL_CHAR_REGEX.test(raw)) {
      throw new AuthenticationError("Malformed authorization header.", {
        code: "ROVIX_AUTH_MALFORMED_CREDENTIALS",
      });
    }

    const trimmed = raw.trim();
    if (trimmed.length === 0) {
      throw new AuthenticationError("Authorization header must not be empty.", {
        code: "ROVIX_AUTH_MALFORMED_CREDENTIALS",
      });
    }
    if (trimmed.length > maxLength) {
      throw new AuthenticationError("Authorization header exceeds maximum allowed length.", {
        code: "ROVIX_AUTH_MALFORMED_CREDENTIALS",
      });
    }

    const spaceIdx = trimmed.indexOf(" ");
    if (spaceIdx <= 0) {
      if (!strictScheme) {
        return undefined;
      }
      throw new AuthenticationError("Invalid authorization header format.", {
        code: "ROVIX_AUTH_MALFORMED_CREDENTIALS",
      });
    }

    const actualScheme = trimmed.slice(0, spaceIdx).toLowerCase();
    if (actualScheme !== schemeLower) {
      if (!strictScheme) {
        return undefined;
      }
      throw new AuthenticationError(`Authorization scheme must be ${scheme}.`, {
        code: "ROVIX_AUTH_INVALID_SCHEME",
      });
    }

    const token = trimmed.slice(spaceIdx + 1).trim();
    if (token.length === 0 || /\s/.test(token)) {
      throw new AuthenticationError("Malformed Bearer token.", {
        code: "ROVIX_AUTH_MALFORMED_CREDENTIALS",
      });
    }

    return token;
  };
}

export interface CookieExtractorOptions {
  readonly maxLength?: number | undefined;
}

/**
 * Extract an authentication credential from a named request cookie.
 */
export function extractCookieToken(
  cookieName: string,
  options: CookieExtractorOptions = {},
): CredentialExtractor {
  if (typeof cookieName !== "string" || cookieName.trim().length === 0) {
    throw new TypeError("Cookie name for token extraction must be a non-empty string.");
  }
  const maxLength = options.maxLength ?? 16_384;

  return (target: unknown): string | undefined => {
    const cookies = parseRequestCookies(target);
    const token = cookies[cookieName];
    if (token === undefined) {
      return undefined;
    }
    if (token.length === 0 || CONTROL_CHAR_REGEX.test(token) || token.length > maxLength) {
      throw new AuthenticationError("Malformed authentication cookie.", {
        code: "ROVIX_AUTH_MALFORMED_CREDENTIALS",
      });
    }
    return token;
  };
}

export interface HeaderExtractorOptions {
  readonly allowWhitespace?: boolean | undefined;
  readonly maxLength?: number | undefined;
}

/**
 * Extract an authentication token from a custom header (e.g. `x-api-key`).
 */
export function extractHeaderToken(
  headerName: string,
  options: HeaderExtractorOptions = {},
): CredentialExtractor {
  if (typeof headerName !== "string" || headerName.trim().length === 0) {
    throw new TypeError("Header name for token extraction must be a non-empty string.");
  }
  const normalizedName = headerName.trim().toLowerCase();
  const maxLength = options.maxLength ?? 16_384;
  const allowWhitespace = options.allowWhitespace ?? false;

  return (target: unknown): string | undefined => {
    const request = extractHttpRequest(target);
    if (request === undefined) {
      return undefined;
    }

    const raw = getHeaderRaw(request, normalizedName);
    if (raw === undefined) {
      return undefined;
    }
    if (Array.isArray(raw) || typeof raw !== "string" || CONTROL_CHAR_REGEX.test(raw)) {
      throw new AuthenticationError("Malformed credential header.", {
        code: "ROVIX_AUTH_MALFORMED_CREDENTIALS",
      });
    }

    const trimmed = raw.trim();
    if (
      trimmed.length === 0 ||
      trimmed.length > maxLength ||
      (!allowWhitespace && /\s/.test(trimmed))
    ) {
      throw new AuthenticationError("Malformed credential header.", {
        code: "ROVIX_AUTH_MALFORMED_CREDENTIALS",
      });
    }

    return trimmed;
  };
}

/**
 * Compose multiple credential extractors in priority order, returning the
 * first non-undefined token.
 */
export function composeExtractors(
  ...extractors: readonly CredentialExtractor[]
): CredentialExtractor {
  return async (target: unknown): Promise<string | undefined> => {
    for (const extractor of extractors) {
      const value = await extractor(target);
      if (value !== undefined) {
        return value;
      }
    }
    return undefined;
  };
}
