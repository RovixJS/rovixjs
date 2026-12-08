import type { HttpResponseHeaderValue } from "@rovixjs/http";

export interface ParsedSetCookie {
  readonly attributes: Readonly<Record<string, string | true>>;
  readonly name: string;
  readonly raw: string;
  readonly value: string;
}

function isHeaderRecord(
  value: unknown,
): value is Readonly<Record<string, HttpResponseHeaderValue | undefined>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Extract `Set-Cookie` headers from a `TestResponse` or raw headers dictionary.
 */
export function extractSetCookies(
  responseOrHeaders:
    | { readonly headers: Readonly<Record<string, HttpResponseHeaderValue | undefined>> }
    | Readonly<Record<string, HttpResponseHeaderValue | undefined>>,
): Readonly<Record<string, ParsedSetCookie>> {
  const headers: Readonly<Record<string, HttpResponseHeaderValue | undefined>> =
    "headers" in responseOrHeaders &&
    isHeaderRecord(responseOrHeaders.headers) &&
    !("set-cookie" in responseOrHeaders)
      ? responseOrHeaders.headers
      : (responseOrHeaders as Readonly<Record<string, HttpResponseHeaderValue | undefined>>);

  const rawHeader = headers["set-cookie"];
  const rawList =
    typeof rawHeader === "string"
      ? [rawHeader]
      : Array.isArray(rawHeader)
        ? (rawHeader as readonly string[])
        : [];

  const parsed = Object.create(null) as Record<string, ParsedSetCookie>;
  for (const raw of rawList) {
    const parts = raw.split(";").map((part) => part.trim());
    const nameValue = parts[0];
    if (nameValue === undefined) {
      continue;
    }
    const eqIdx = nameValue.indexOf("=");
    if (eqIdx <= 0) {
      continue;
    }
    const name = nameValue.slice(0, eqIdx).trim();
    const rawVal = nameValue.slice(eqIdx + 1).trim();
    const value = rawVal.includes("%") ? decodeURIComponent(rawVal) : rawVal;

    const attributes = Object.create(null) as Record<string, string | true>;
    for (const attr of parts.slice(1)) {
      if (attr.length === 0) {
        continue;
      }
      const attrEq = attr.indexOf("=");
      if (attrEq === -1) {
        attributes[attr.toLowerCase()] = true;
      } else {
        const attrKey = attr.slice(0, attrEq).trim().toLowerCase();
        const attrVal = attr.slice(attrEq + 1).trim();
        attributes[attrKey] = attrVal;
      }
    }

    parsed[name] = Object.freeze({
      attributes: Object.freeze(attributes),
      name,
      raw,
      value,
    });
  }

  return Object.freeze(parsed);
}

/**
 * Format a `Cookie` header string from parsed `Set-Cookie` entries or a key-value record.
 */
export function buildCookieHeader(
  cookies: Readonly<Record<string, string | ParsedSetCookie>>,
): string {
  const pairs: string[] = [];
  for (const [name, entry] of Object.entries(cookies)) {
    const value = typeof entry === "string" ? entry : entry.value;
    pairs.push(`${name}=${encodeURIComponent(value)}`);
  }
  return pairs.join("; ");
}
