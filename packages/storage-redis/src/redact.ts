import { redactSecrets } from "@rovixjs/http";

const redisUriPattern = /(rediss?:\/\/[^:/@\s]*):([^@\s]+)@([^/@\s]+(?::\d+)?)/gi;

/**
 * Redacts Redis connection credentials (including password-only `redis://:secret@host` URLs),
 * tokens, and secret key/value pairs from error messages and diagnostics.
 */
export function redactRedisSecrets(text: string): string {
  if (typeof text !== "string" || text.length === 0) {
    return "";
  }
  const maskedRedisUrl = text.replace(redisUriPattern, "$1:***@$3");
  return redactSecrets(maskedRedisUrl);
}

export function redactRedisUrl(url: string | undefined): string | undefined {
  if (url === undefined) {
    return undefined;
  }
  return redactRedisSecrets(url);
}

export function redactRedisError(error: unknown): string {
  if (error === null || error === undefined) {
    return "Unknown Redis error";
  }
  if (error instanceof Error) {
    return redactRedisSecrets(error.message);
  }
  if (typeof error === "string") {
    return redactRedisSecrets(error);
  }
  if (typeof error === "object" && "message" in error && typeof error.message === "string") {
    return redactRedisSecrets(error.message);
  }
  return "Unknown Redis error";
}
