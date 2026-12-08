const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const SENSITIVE_KEYS = new Set([
  "password",
  "pass",
  "secret",
  "token",
  "accesstoken",
  "refreshtoken",
  "apikey",
  "api_key",
  "authorization",
  "cookie",
  "set-cookie",
  "credential",
  "credentials",
  "privatekey",
  "private_key",
  "dsn",
  "connectionstring",
  "connection_string",
  "jwt",
  "secretkey",
  "secret_key",
]);

export function redactStreamText(input: string): string {
  let out = input.replace(
    /([a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^:\s/@]+:)([^@\s]+)(@)/g,
    "$1[REDACTED]$3",
  );
  out = out.replace(/(Bearer\s+)[A-Za-z0-9\-._~+/]+=*/gi, "$1[REDACTED]");
  out = out.replace(
    /(\b(?:password|passwd|secret|token|apiKey|api_key|authorization|cookie|dsn)\s*[=:]\s*)([^\s,;]+)/gi,
    "$1[REDACTED]",
  );
  return out;
}

export function sanitizeStreamField(value: string, maxLength = 256): string {
  return value.replace(/[\r\n\0]/g, "").slice(0, maxLength);
}

export function sanitizeStreamData<T>(
  value: T,
  extraSensitiveKeys: readonly string[] = [],
  seen = new WeakSet(),
  depth = 0,
): T {
  if (depth > 16 || value === null || value === undefined) {
    return value;
  }
  if (typeof value === "string") {
    return redactStreamText(value) as unknown as T;
  }
  if (typeof value !== "object") {
    return value;
  }
  if (seen.has(value)) {
    return "[Circular]" as unknown as T;
  }
  seen.add(value);

  if (value instanceof Date) {
    return value.toISOString() as unknown as T;
  }

  if (Array.isArray(value)) {
    return value.map((item: unknown) =>
      sanitizeStreamData(item, extraSensitiveKeys, seen, depth + 1),
    ) as unknown as T;
  }

  const extra = new Set(extraSensitiveKeys.map((k) => k.toLowerCase()));
  const out = Object.create(null) as Record<string, unknown>;
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.has(k)) {
      continue;
    }
    const lower = k.toLowerCase();
    if (SENSITIVE_KEYS.has(lower) || extra.has(lower)) {
      out[k] = "[REDACTED]";
    } else {
      out[k] = sanitizeStreamData(v, extraSensitiveKeys, seen, depth + 1);
    }
  }
  return out as T;
}

export function safeStreamJsonStringify(
  value: unknown,
  extraSensitiveKeys: readonly string[] = [],
): string {
  if (value === undefined) {
    return "null";
  }
  const safe = sanitizeStreamData(value, extraSensitiveKeys);
  const encoded = JSON.stringify(safe);
  return encoded;
}
