const uriCredentialPattern =
  /([a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^:/\s]+):([^@\s]+)@([^/@\s]+(?::\d+)?)(?=\/|\?|#|\s|$)/g;
const querySecretPattern =
  /([?&](?:password|pwd|passwd|secret|token|accessToken|refreshToken|access_token|refresh_token|apiKey|api_key|auth|authorization|credential|client_secret|code|auth_code|session|sessionid|sid)=)([^&#\s]+)/gi;
const quotedKeyValueSecretPattern =
  /(["'](?:password|pwd|passwd|secret|token|access_token|accessToken|refresh_token|refreshToken|api_key|apiKey|x-api-key|x-auth-token|authorization|credential|client_secret|private_key|privateKey|connectionString|connection_string|databaseUrl|database_url)["']\s*:\s*["'])([^"']*)(["'])/gi;
const unquotedKeyValueSecretPattern =
  /(\b(?:password|pwd|passwd|secret|token|access_token|accessToken|refresh_token|refreshToken|api_key|apiKey|x-api-key|x-auth-token|credential|client_secret|private_key|privateKey|connectionString|connection_string|databaseUrl|database_url)\s*[:=]\s*)(?:(["'])([^"']*)\2|([^;,&\s"'`]+))/gi;
const authHeaderPattern =
  /(\b(?:[Bb]earer|[Bb]asic|[Tt]oken|BEARER|BASIC|TOKEN)\s+)(?:(?=[^\s]*(?:[0-9._+/=-]|[a-z][A-Z]))[A-Za-z0-9._~+/-]{6,}=*|[A-Za-z0-9._~+/-]{16,}=*)/g;
const jwtPattern = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\b/g;
const phcHashPattern = /\$(?:argon2id|argon2i|argon2d|scrypt|2[aby])\$[^\s"'`]+/g;
const cookiePattern = /(\b(?:cookie|set-cookie)\s*[:=]\s*)[^\r\n;]+/gi;

/**
 * Redacts connection strings, bearer tokens, JWTs, password hashes, query secrets, cookies, and
 * common secret key/value pairs from client-facing or diagnostic text.
 */
export function redactSecrets(text: string): string {
  if (typeof text !== "string" || text.length === 0) {
    return "";
  }

  return text
    .replace(uriCredentialPattern, "$1:***@$3")
    .replace(querySecretPattern, "$1***")
    .replace(quotedKeyValueSecretPattern, "$1***$3")
    .replace(unquotedKeyValueSecretPattern, (_match, prefix: string, quote: string | undefined) =>
      quote !== undefined ? `${prefix}${quote}***${quote}` : `${prefix}***`,
    )
    .replace(authHeaderPattern, "$1***")
    .replace(jwtPattern, "***")
    .replace(phcHashPattern, "***")
    .replace(cookiePattern, "$1***");
}
