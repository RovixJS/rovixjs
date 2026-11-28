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

  // Database credentials & URLs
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
  /([a-zA-Z0-9+.-]+:\/\/[^:/\s]+):(.*?)@([^/@\s]+(?::\d+)?(?:\/|\?|#|$))/g;
const querySecretPattern =
  /([?&](?:password|pwd|passwd|secret|token|accessToken|refreshToken|access_token|refresh_token|apiKey|api_key|auth|credential|client_secret|code|auth_code)=)([^&#\s]+)/gi;
const keyValueSecretPattern =
  /(\b(?:password|pwd|passwd|secret|token|access_token|accessToken|refresh_token|refreshToken|api_key|apiKey|auth|credential|client_secret|code|auth_code)\s*[:=]\s*)([^;,&\s]+)/gi;
const authHeaderPattern = /(\b(?:Bearer|Basic|Token)\s+)[A-Za-z0-9._~+/-]+=*/gi;
const cookiePattern = /(\b(?:cookie|set-cookie)\s*[:=]\s*)[^\r\n;]+/gi;

export function redactSecrets(text: string): string {
  if (typeof text !== "string" || text.length === 0) {
    return "";
  }

  return text
    .replace(uriCredentialPattern, "$1:***@$3")
    .replace(querySecretPattern, "$1***")
    .replace(keyValueSecretPattern, "$1***")
    .replace(authHeaderPattern, "$1***")
    .replace(cookiePattern, "$1***");
}
