export const DEFAULT_REDACT_HEADERS = Object.freeze([
  "authorization",
  "cookie",
  "set-cookie",
  "proxy-authorization",
  "x-api-key",
  "api-key",
  "session-token",
  "x-auth-token",
]);

export const DEFAULT_REDACT_QUERY_KEYS = Object.freeze([
  "password",
  "pass",
  "pwd",
  "token",
  "access_token",
  "refresh_token",
  "secret",
  "key",
  "apikey",
  "api_key",
  "auth",
  "authorization",
  "credit_card",
  "cvv",
  "session",
  "sessionid",
  "sid",
]);

const MASK = "[REDACTED]";

/**
 * Sanitizes and redacts sensitive query parameters from a URL query string.
 */
export function sanitizeQueryString(
  queryString: string,
  redactKeys: readonly string[] = DEFAULT_REDACT_QUERY_KEYS,
): string {
  if (queryString.length === 0) {
    return "";
  }

  const clean = queryString.startsWith("?") ? queryString.slice(1) : queryString;
  if (clean.length === 0) {
    return "";
  }

  const redactSet = new Set(redactKeys.map((k) => k.toLowerCase()));
  const params = new URLSearchParams(clean);
  let changed = false;

  for (const [key] of params) {
    if (redactSet.has(key.toLowerCase())) {
      params.set(key, MASK);
      changed = true;
    }
  }

  return changed ? params.toString() : clean;
}

/**
 * Sanitizes a URL path and query, redacting basic auth and sensitive query parameters.
 */
export function sanitizeUrl(
  url: string,
  redactKeys: readonly string[] = DEFAULT_REDACT_QUERY_KEYS,
): string {
  if (!url.includes("?") && !url.includes("@")) {
    return url;
  }

  try {
    const dummyBase = "http://localhost";
    const parsed = new URL(url, dummyBase);

    // Strip basic auth if present
    parsed.username = "";
    parsed.password = "";

    if (parsed.search.length > 1) {
      parsed.search = sanitizeQueryString(parsed.search, redactKeys);
    }

    if (url.startsWith("http://") || url.startsWith("https://")) {
      return parsed.toString();
    }

    return `${parsed.pathname}${parsed.search}`;
  } catch {
    // If URL parsing fails, perform simple query param redaction
    const qIndex = url.indexOf("?");
    if (qIndex === -1) {
      return url;
    }
    const path = url.slice(0, qIndex);
    const query = url.slice(qIndex + 1);
    return `${path}?${sanitizeQueryString(query, redactKeys)}`;
  }
}

/**
 * Redacts sensitive headers from a header record.
 */
export function sanitizeHeaders(
  headers: Readonly<Record<string, unknown>>,
  redactHeaderNames: readonly string[] = DEFAULT_REDACT_HEADERS,
): Record<string, string> {
  const redactSet = new Set(redactHeaderNames.map((h) => h.toLowerCase()));
  const result: Record<string, string> = Object.create(null) as Record<string, string>;

  for (const [key, value] of Object.entries(headers)) {
    if (value === undefined) {
      continue;
    }
    const lowerKey = key.toLowerCase();
    if (redactSet.has(lowerKey)) {
      result[lowerKey] = MASK;
    } else if (typeof value === "string") {
      result[lowerKey] = value;
    } else if (Array.isArray(value)) {
      result[lowerKey] = value.join(", ");
    } else if (typeof value === "number" || typeof value === "boolean") {
      result[lowerKey] = String(value);
    } else {
      result[lowerKey] = JSON.stringify(value);
    }
  }

  return result;
}

/**
 * Redacts database URLs, bearer tokens, JWTs, query secrets, cookies, and secret key/value pairs in strings.
 */
export function redactSecretsInString(text: string): string {
  // Bearer / Basic / Token headers
  let result = text.replace(/\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/-]+=*/gi, "$1 [REDACTED]");
  // Connection strings with credentials: scheme://user:pass@host
  result = result.replace(
    /([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)([^:@\s]+):([^@\s]+)@/g,
    "$1[REDACTED]:[REDACTED]@",
  );
  // Query parameter secrets
  result = result.replace(
    /([?&](?:password|pwd|passwd|secret|token|accessToken|refreshToken|access_token|refresh_token|apiKey|api_key|auth|authorization|credential|client_secret)=)([^&#\s]+)/gi,
    "$1[REDACTED]",
  );
  // Quoted and unquoted key/value secret pairs
  result = result.replace(
    /(["'](?:password|pwd|passwd|secret|token|access_token|accessToken|refresh_token|refreshToken|api_key|apiKey|x-api-key|x-auth-token|authorization|credential|client_secret|private_key|connectionString|databaseUrl)["']\s*:\s*["'])([^"']*)(["'])/gi,
    "$1[REDACTED]$3",
  );
  // JWT tokens
  result = result.replace(
    /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\b/g,
    "[REDACTED]",
  );
  return result;
}
