import type { RedactionOptions } from "./contracts.js";

export const DEFAULT_CENSOR = "[REDACTED]";

export const DEFAULT_REDACT_PATHS: readonly string[] = Object.freeze([
  // Headers
  "req.headers.authorization",
  "req.headers.cookie",
  'req.headers["set-cookie"]',
  "headers.authorization",
  "headers.cookie",
  'headers["set-cookie"]',
  "authorization",
  "cookie",
  '["set-cookie"]',

  // Secrets & passwords
  "password",
  "*.password",
  "*.*.password",
  "passwd",
  "*.passwd",
  "*.*.passwd",
  "secret",
  "*.secret",
  "*.*.secret",
  "client_secret",
  "*.client_secret",
  "*.*.client_secret",

  // Tokens & Keys
  "token",
  "*.token",
  "*.*.token",
  "accessToken",
  "*.accessToken",
  "*.*.accessToken",
  "refreshToken",
  "*.refreshToken",
  "*.*.refreshToken",
  "access_token",
  "*.access_token",
  "*.*.access_token",
  "refresh_token",
  "*.refresh_token",
  "*.*.refresh_token",
  "apiKey",
  "*.apiKey",
  "*.*.apiKey",
  "api_key",
  "*.api_key",
  "*.*.api_key",
  "credential",
  "*.credential",
  "*.*.credential",
  "credentials",
  "*.credentials",
  "*.*.credentials",

  // Database & Redis credentials & URLs
  "databaseUrl",
  "*.databaseUrl",
  "*.*.databaseUrl",
  "database_url",
  "*.database_url",
  "*.*.database_url",
  "datasourceUrl",
  "*.datasourceUrl",
  "*.*.datasourceUrl",
  "connectionString",
  "*.connectionString",
  "*.*.connectionString",
  "connection_string",
  "*.connection_string",
  "*.*.connection_string",
  "redisUrl",
  "*.redisUrl",
  "*.*.redisUrl",
  "redis_url",
  "*.redis_url",
  "*.*.redis_url",
  "sessionId",
  "*.sessionId",
  "*.*.sessionId",
  "session_id",
  "*.session_id",
  "*.*.session_id",
]);

export interface ResolvedRedaction {
  readonly censor: string | ((value: unknown, path: readonly string[]) => unknown);
  readonly paths: readonly string[];
  readonly remove: boolean;
}

export function resolveRedaction(redact?: readonly string[] | RedactionOptions): ResolvedRedaction {
  const mergedPaths = new Set<string>(DEFAULT_REDACT_PATHS);
  let censor: string | ((value: unknown, path: readonly string[]) => unknown) = DEFAULT_CENSOR;
  let remove = false;

  if (Array.isArray(redact)) {
    for (const path of redact) {
      if (typeof path === "string" && path.trim().length > 0) {
        mergedPaths.add(path.trim());
      }
    }
  } else if (redact !== undefined && typeof redact === "object" && !Array.isArray(redact)) {
    const options = redact as RedactionOptions;
    if (Array.isArray(options.paths)) {
      for (const path of options.paths) {
        if (typeof path === "string" && path.trim().length > 0) {
          mergedPaths.add(path.trim());
        }
      }
    }
    if (options.censor !== undefined) {
      censor = options.censor;
    }
    if (options.remove === true) {
      remove = true;
    }
  }

  return Object.freeze({
    censor,
    paths: Object.freeze([...mergedPaths]),
    remove,
  });
}

const uriCredentialPattern =
  /([a-zA-Z0-9+.-]+:\/\/[^:/\s]+):(.*?)@([^/@\s]+(?::\d+)?)(?=\/|\?|#|\s|$)/g;
const querySecretPattern =
  /([?&](?:password|pwd|passwd|secret|token|accessToken|refreshToken|access_token|refresh_token|apiKey|api_key|auth|authorization|credential|client_secret|code|auth_code|session|sessionid|sid)=)([^&#\s]+)/gi;
const quotedKeyValueSecretPattern =
  /(["'](?:password|pwd|passwd|secret|token|access_token|accessToken|refresh_token|refreshToken|api_key|apiKey|x-api-key|x-auth-token|authorization|credential|client_secret|private_key|privateKey|connectionString|connection_string|databaseUrl|database_url)["']\s*:\s*["'])([^"']*)(["'])/gi;
const keyValueSecretPattern =
  /(\b(?:password|pwd|passwd|secret|token|access_token|accessToken|refresh_token|refreshToken|api_key|apiKey|x-api-key|x-auth-token|auth|credential|client_secret|private_key|privateKey|code|auth_code)\s*[:=]\s*)(?:(["'])([^"']*)\2|([^;,&\s"'`]+))/gi;
const authHeaderPattern = /(\b(?:Bearer|Basic|Token)\s+)[A-Za-z0-9._~+/-]+=*/gi;
const jwtPattern = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\b/g;
const cookiePattern = /(\b(?:cookie|set-cookie)\s*[:=]\s*)[^\r\n;]+/gi;

const SENSITIVE_KEY_NAMES = new Set([
  "password",
  "passwd",
  "pwd",
  "secret",
  "clientsecret",
  "token",
  "accesstoken",
  "refreshtoken",
  "apikey",
  "authorization",
  "cookie",
  "setcookie",
  "xapikey",
  "xauthtoken",
  "credential",
  "credentials",
  "databaseurl",
  "datasourceurl",
  "connectionstring",
  "privatekey",
]);

function normalizeKeyForRedaction(key: string): string {
  return key.toLowerCase().replace(/[-_]/g, "");
}

export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY_NAMES.has(normalizeKeyForRedaction(key));
}

export function redactSecrets(text: string): string {
  if (typeof text !== "string" || text.length === 0) {
    return "";
  }

  return text
    .replace(uriCredentialPattern, "$1:***@$3")
    .replace(querySecretPattern, "$1***")
    .replace(quotedKeyValueSecretPattern, "$1***$3")
    .replace(keyValueSecretPattern, (_match, prefix: string, quote: string | undefined) =>
      quote !== undefined ? `${prefix}${quote}***${quote}` : `${prefix}***`,
    )
    .replace(authHeaderPattern, "$1***")
    .replace(jwtPattern, "***")
    .replace(cookiePattern, "$1***");
}

function getMaskForRedaction(redaction?: ResolvedRedaction): string {
  if (redaction !== undefined && typeof redaction.censor === "string") {
    return redaction.censor;
  }
  return DEFAULT_CENSOR;
}

/**
 * Recursively sanitizes structured metadata values before emitting to Pino, ensuring deep
 * nested secret fields, query parameters/bindings, embedded Errors, and string secrets
 * are masked safely with cycle and depth guards.
 */
export function sanitizeLogValue(
  value: unknown,
  redaction?: ResolvedRedaction,
  seen: WeakSet<object> = new WeakSet(),
  depth = 0,
): unknown {
  if (value === null || value === undefined) {
    return value;
  }
  if (typeof value === "string") {
    return redactSecrets(value);
  }
  if (typeof value !== "object") {
    return value;
  }

  if (depth >= 8) {
    return "[Truncated]";
  }

  if (seen.has(value)) {
    return "[Circular]";
  }
  seen.add(value);

  try {
    if (value instanceof Error) {
      return sanitizeErrorForLog(value, redaction, seen, depth + 1);
    }

    if (Array.isArray(value)) {
      return value.map((item) => sanitizeLogValue(item, redaction, seen, depth + 1));
    }

    if (value instanceof Date) {
      return value.toISOString();
    }

    const record = value as Record<string, unknown>;
    const hasSqlContext =
      typeof record["sql"] === "string" ||
      typeof record["query"] === "string" ||
      typeof record["statement"] === "string";
    const remove = redaction?.remove === true;
    const mask = getMaskForRedaction(redaction);
    const out: Record<string, unknown> = {};

    for (const [key, propVal] of Object.entries(record)) {
      if (key === "req" || key === "res" || key === "err") {
        // Preserve req/res objects on key "req"/"res", and allow errSerializer for top-level "err"
        if (depth === 0 && key === "err") {
          out[key] = sanitizeLogValue(propVal, redaction, seen, depth + 1);
          continue;
        }
        if (depth === 0 && (key === "req" || key === "res")) {
          out[key] = propVal;
          continue;
        }
      }

      const normalized = normalizeKeyForRedaction(key);
      const isSqlBindKey =
        hasSqlContext &&
        (normalized === "parameters" || normalized === "params" || normalized === "bindings");

      if (isSensitiveKey(key) || isSqlBindKey) {
        if (!remove) {
          out[key] = mask;
        }
        continue;
      }

      out[key] = sanitizeLogValue(propVal, redaction, seen, depth + 1);
    }

    return out;
  } finally {
    seen.delete(value);
  }
}

export function sanitizeErrorForLog(
  err: Error,
  redaction?: ResolvedRedaction,
  seen: WeakSet<object> = new WeakSet(),
  depth = 0,
): Record<string, unknown> {
  if (depth >= 8) {
    return { message: "[Truncated]", type: err.name || "Error" };
  }

  const out: Record<string, unknown> = {
    message: redactSecrets(err.message),
    type: err.name || "Error",
  };

  if (err.stack !== undefined) {
    out["stack"] = redactSecrets(err.stack);
  }

  const errRecord = err as unknown as Record<string, unknown>;
  const passthroughStringKeys = ["code", "title", "category", "connectionName", "severity"];
  for (const key of passthroughStringKeys) {
    const val = errRecord[key];
    if (typeof val === "string") {
      out[key] = redactSecrets(val);
    }
  }

  if (typeof errRecord["statusCode"] === "number") {
    out["statusCode"] = errRecord["statusCode"];
  }

  if (Array.isArray(errRecord["issues"])) {
    out["issues"] = sanitizeLogValue(errRecord["issues"], redaction, seen, depth + 1);
  }

  if (typeof errRecord["toDiagnostic"] === "function") {
    try {
      const diag = (errRecord["toDiagnostic"] as () => unknown)();
      out["diagnostic"] = sanitizeLogValue(diag, redaction, seen, depth + 1);
    } catch {
      // Ignore diagnostic errors
    }
  }

  const nestedKeys = ["context", "meta", "details", "driverError", "originalError", "keyValue"];
  for (const key of nestedKeys) {
    const val = errRecord[key];
    if (val !== undefined && val !== null) {
      out[key] = sanitizeLogValue(val, redaction, seen, depth + 1);
    }
  }

  if ("errors" in err && Array.isArray(errRecord["errors"])) {
    out["errors"] = errRecord["errors"].map((inner) =>
      inner instanceof Error
        ? sanitizeLogValue(inner, redaction, seen, depth + 1)
        : sanitizeLogValue(inner, redaction, seen, depth + 1),
    );
  }

  if (err.cause !== undefined && err.cause !== null) {
    if (typeof err.cause === "object" && seen.has(err.cause)) {
      out["cause"] = "[Circular]";
    } else if (err.cause instanceof Error) {
      seen.add(err.cause);
      try {
        out["cause"] = sanitizeErrorForLog(err.cause, redaction, seen, depth + 1);
      } finally {
        seen.delete(err.cause);
      }
    } else {
      out["cause"] = sanitizeLogValue(err.cause, redaction, seen, depth + 1);
    }
  }

  return out;
}
