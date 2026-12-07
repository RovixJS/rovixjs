import { JobConfigurationError } from "./errors.js";

import type { JobErrorSnapshot } from "./contracts.js";

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const DEFAULT_SENSITIVE_FIELDS = new Set([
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
]);

const MAX_IDENTIFIER_LENGTH = 128;
const MAX_ERROR_MESSAGE_LENGTH = 1024;
const MAX_ERROR_STACK_LENGTH = 2048;

export function validateIdentifier(label: string, value: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new JobConfigurationError(`${label} must be a non-empty string.`);
  }
  const trimmed = value.trim();
  if (trimmed.length > MAX_IDENTIFIER_LENGTH) {
    throw new JobConfigurationError(
      `${label} exceeds maximum length of ${String(MAX_IDENTIFIER_LENGTH)} characters.`,
    );
  }
  if (!/^[a-zA-Z0-9._:/-]+$/.test(trimmed)) {
    throw new JobConfigurationError(
      `${label} contains unsupported characters. Allowed: a-z, A-Z, 0-9, '.', '_', ':', '/', '-'.`,
    );
  }
  return trimmed;
}

export function sanitizeJobValue<T>(value: T, depth = 0): T {
  if (depth > 32) {
    throw new JobConfigurationError("Job payload/metadata exceeds maximum nesting depth (32).");
  }
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (value instanceof Date) {
    return value.toISOString() as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map((item: unknown) => sanitizeJobValue(item, depth + 1)) as unknown as T;
  }
  const clean = Object.create(null) as Record<string, unknown>;
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.has(k)) {
      continue;
    }
    clean[k] = sanitizeJobValue(v, depth + 1);
  }
  return clean as T;
}

export function redactSecretsInText(input: string): string {
  let out = input;
  // Redact URLs with embedded user:password@host
  out = out.replace(/([a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^:\s/@]+:)([^@\s]+)(@)/g, "$1[REDACTED]$3");
  // Redact Bearer / JWT-like tokens
  out = out.replace(/(Bearer\s+)[A-Za-z0-9\-._~+/]+=*/gi, "$1[REDACTED]");
  // Redact key=value secret assignments
  out = out.replace(
    /(\b(?:password|passwd|secret|token|apiKey|api_key|authorization|cookie|dsn)\s*[=:]\s*)([^\s,;]+)/gi,
    "$1[REDACTED]",
  );
  return out;
}

export function redactJobData<T>(
  value: T,
  extraSensitiveKeys: readonly string[] = [],
  depth = 0,
): T {
  if (depth > 16 || value === null || value === undefined) {
    return value;
  }
  if (typeof value === "string") {
    return redactSecretsInText(value) as unknown as T;
  }
  if (typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item: unknown) =>
      redactJobData(item, extraSensitiveKeys, depth + 1),
    ) as unknown as T;
  }

  const extra = new Set(extraSensitiveKeys.map((k) => k.toLowerCase()));
  const out = Object.create(null) as Record<string, unknown>;

  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.has(key)) {
      continue;
    }
    const lower = key.toLowerCase();
    if (DEFAULT_SENSITIVE_FIELDS.has(lower) || extra.has(lower)) {
      out[key] = "[REDACTED]";
    } else {
      out[key] = redactJobData(val, extraSensitiveKeys, depth + 1);
    }
  }

  return out as T;
}

function truncateString(text: string, maxLength: number): string {
  if (text.length <= maxLength) {
    return text;
  }
  return `${text.slice(0, Math.max(0, maxLength - 3))}...`;
}

export function redactJobError(
  error: unknown,
  options: {
    readonly includeStack?: boolean | undefined;
    readonly maxMessageLength?: number | undefined;
    readonly maxStackLength?: number | undefined;
    readonly nowMs?: number | undefined;
    readonly retryable: boolean;
  },
): JobErrorSnapshot {
  const maxMsg = options.maxMessageLength ?? MAX_ERROR_MESSAGE_LENGTH;
  const maxStack = options.maxStackLength ?? MAX_ERROR_STACK_LENGTH;
  const nowMs = options.nowMs ?? Date.now();

  if (error instanceof Error) {
    const code =
      "code" in error && typeof (error as { code?: unknown }).code === "string"
        ? (error as { code: string }).code
        : undefined;
    const rawMessage = redactSecretsInText(error.message || error.name || "Job execution failed");
    const rawStack =
      options.includeStack !== false && typeof error.stack === "string"
        ? truncateString(redactSecretsInText(error.stack), maxStack)
        : undefined;

    return Object.freeze({
      ...(code !== undefined ? { code } : {}),
      message: truncateString(rawMessage, maxMsg),
      name: error.name || "Error",
      occurredAtMs: nowMs,
      retryable: options.retryable,
      ...(rawStack !== undefined ? { stack: rawStack } : {}),
    });
  }

  const message =
    typeof error === "string"
      ? truncateString(redactSecretsInText(error), maxMsg)
      : "Non-Error failure thrown by job handler";

  return Object.freeze({
    message,
    name: "Error",
    occurredAtMs: nowMs,
    retryable: options.retryable,
  });
}
