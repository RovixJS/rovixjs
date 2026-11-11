const uriCredentialPattern =
  /([a-zA-Z0-9+.-]+:\/\/[^:/\s]+):(.*?)@([^/@\s]+(?::\d+)?(?:\/|\?|#|$))/g;
const querySecretPattern =
  /([?&](?:password|pwd|secret|token|apiKey|api_key|auth|credential)=)([^&#\s]+)/gi;
const keyValueSecretPattern =
  /(\b(?:password|pwd|secret|token|api_key|apiKey|auth|credential)\s*=\s*)([^;&\s]+)/gi;

export function redactDatabaseSecrets(text: string): string {
  if (typeof text !== "string" || text.length === 0) {
    return "";
  }

  return text
    .replace(uriCredentialPattern, "$1:***@$3")
    .replace(querySecretPattern, "$1***")
    .replace(keyValueSecretPattern, "$1***");
}

export function redactDatabaseUrl(url: string | undefined): string | undefined {
  if (url === undefined) {
    return undefined;
  }

  return redactDatabaseSecrets(url);
}

export function redactDatabaseError(error: unknown): string {
  if (error === null || error === undefined) {
    return "Unknown database error";
  }

  if (error instanceof Error) {
    return redactDatabaseSecrets(error.message);
  }

  if (typeof error === "string") {
    return redactDatabaseSecrets(error);
  }

  if (typeof error === "number" || typeof error === "boolean") {
    return String(error);
  }

  if (typeof error === "object" && "message" in error && typeof error.message === "string") {
    return redactDatabaseSecrets(error.message);
  }

  return "Unknown database error";
}
