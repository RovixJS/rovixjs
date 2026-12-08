import { redactSecrets } from "@rovixjs/http";

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const SENSITIVE_FIELD_KEYS = new Set([
  "authorization",
  "cookie",
  "set-cookie",
  "password",
  "passwd",
  "secret",
  "token",
  "access_token",
  "accesstoken",
  "refresh_token",
  "refreshtoken",
  "apikey",
  "api_key",
  "secretkey",
  "secret_key",
  "privatekey",
  "private_key",
  "credential",
  "credentials",
]);

/**
 * Strips prototype-pollution keys and redacts sensitive fields from WebSocket payloads
 * or metadata before logging or broadcasting.
 */
export function sanitizeWebSocketData<T>(value: T, extraRedactKeys: readonly string[] = []): T {
  const customKeys =
    extraRedactKeys.length > 0 ? new Set(extraRedactKeys.map((k) => k.toLowerCase())) : undefined;

  const visit = (current: unknown): unknown => {
    if (current === null || current === undefined) {
      return current;
    }
    if (typeof current === "string") {
      return redactSecrets(current);
    }
    if (typeof current !== "object") {
      return current;
    }
    if (current instanceof Uint8Array) {
      return current;
    }
    if (Array.isArray(current)) {
      return current.map((item) => visit(item));
    }

    const clean = Object.create(null) as Record<string, unknown>;
    for (const [key, val] of Object.entries(current as Record<string, unknown>)) {
      if (FORBIDDEN_KEYS.has(key)) {
        continue;
      }
      const lower = key.toLowerCase();
      if (SENSITIVE_FIELD_KEYS.has(lower) || customKeys?.has(lower) === true) {
        clean[key] = "[REDACTED]";
      } else {
        clean[key] = visit(val);
      }
    }
    return clean;
  };

  return visit(value) as T;
}

/**
 * Parses a JSON string safely into null-prototype objects without prototype-pollution keys.
 */
export function safeWebSocketJsonParse(raw: string): unknown {
  const parsed: unknown = JSON.parse(raw);
  const stripProto = (val: unknown): unknown => {
    if (val === null || typeof val !== "object") {
      return val;
    }
    if (Array.isArray(val)) {
      return val.map((item) => stripProto(item));
    }
    const clean = Object.create(null) as Record<string, unknown>;
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (FORBIDDEN_KEYS.has(k)) {
        continue;
      }
      clean[k] = stripProto(v);
    }
    return clean;
  };
  return stripProto(parsed);
}

/**
 * Redacts credentials, tokens, and secrets from error messages before logging.
 */
export function redactWebSocketError(error: unknown): string {
  if (error instanceof Error) {
    return redactSecrets(error.message);
  }
  if (typeof error === "string") {
    return redactSecrets(error);
  }
  return "WebSocket operation error";
}
