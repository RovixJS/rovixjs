import { createHash } from "node:crypto";

import type { CacheManager } from "./cache-manager.js";
import type { CacheStore } from "./contracts.js";
import type {
  HttpMiddleware,
  HttpRequest,
  HttpResponse,
  HttpResponseHeaderValue,
} from "@rovixjs/http";

export interface CacheControlOptions {
  readonly immutable?: boolean | undefined;
  readonly maxAge?: number | undefined;
  readonly mustRevalidate?: boolean | undefined;
  readonly noCache?: boolean | undefined;
  readonly noStore?: boolean | undefined;
  readonly private?: boolean | undefined;
  readonly public?: boolean | undefined;
  readonly sMaxAge?: number | undefined;
  readonly staleIfError?: number | undefined;
  readonly staleWhileRevalidate?: number | undefined;
}

export function formatCacheControl(options: CacheControlOptions): string {
  const directives: string[] = [];

  if (options.noStore === true) {
    directives.push("no-store");
  }
  if (options.noCache === true) {
    directives.push("no-cache");
  }
  if (options.private === true) {
    directives.push("private");
  } else if (options.public === true) {
    directives.push("public");
  }
  if (options.maxAge !== undefined) {
    directives.push(`max-age=${String(Math.max(0, Math.trunc(options.maxAge)))}`);
  }
  if (options.sMaxAge !== undefined) {
    directives.push(`s-maxage=${String(Math.max(0, Math.trunc(options.sMaxAge)))}`);
  }
  if (options.staleWhileRevalidate !== undefined) {
    directives.push(
      `stale-while-revalidate=${String(Math.max(0, Math.trunc(options.staleWhileRevalidate)))}`,
    );
  }
  if (options.staleIfError !== undefined) {
    directives.push(`stale-if-error=${String(Math.max(0, Math.trunc(options.staleIfError)))}`);
  }
  if (options.mustRevalidate === true) {
    directives.push("must-revalidate");
  }
  if (options.immutable === true) {
    directives.push("immutable");
  }

  return directives.join(", ");
}

export function cacheControl<TContext = unknown>(
  options: CacheControlOptions,
): HttpMiddleware<TContext> {
  const headerValue = formatCacheControl(options);

  return async (_context, next) => {
    const response = await next();
    if (headerValue.length === 0) {
      return response;
    }
    const headers = Object.create(null) as Record<string, HttpResponseHeaderValue>;
    if (response.headers !== undefined) {
      for (const [k, v] of Object.entries(response.headers)) {
        headers[k.toLowerCase()] = v;
      }
    }
    if (headers["cache-control"] === undefined) {
      headers["cache-control"] = headerValue;
    }
    return Object.freeze({
      ...response,
      headers: Object.freeze(headers),
    });
  };
}

export function computeEtag(body: string | Uint8Array, weak = false): string {
  const digest = createHash("sha256").update(body).digest("base64url").slice(0, 27);
  return weak ? `W/"${digest}"` : `"${digest}"`;
}

function normalizeEtagForComparison(tag: string): string {
  const trimmed = tag.trim();
  return trimmed.startsWith("W/") ? trimmed.slice(2).trim() : trimmed;
}

export function matchesIfNoneMatch(
  ifNoneMatchHeader: string | readonly string[] | undefined,
  etag: string,
): boolean {
  if (ifNoneMatchHeader === undefined) {
    return false;
  }
  const raw =
    typeof ifNoneMatchHeader === "string" ? ifNoneMatchHeader : ifNoneMatchHeader.join(",");
  const target = normalizeEtagForComparison(etag);

  for (const part of raw.split(",")) {
    const candidate = part.trim();
    if (candidate === "*" || normalizeEtagForComparison(candidate) === target) {
      return true;
    }
  }
  return false;
}

interface SerializedHttpCacheEntry {
  readonly body?: string | undefined;
  readonly bodyEncoding?: "base64" | "utf8" | undefined;
  readonly etag?: string | undefined;
  readonly headers: Record<string, HttpResponseHeaderValue>;
  readonly statusCode: number;
}

export interface HttpCacheOptions<
  TContext extends { readonly request: HttpRequest } = { readonly request: HttpRequest },
> {
  /**
   * Explicitly permit caching requests containing `Authorization` or `Cookie` headers.
   * When `true`, you MUST also provide a user/credential-scoped `keyGenerator` or `varyHeaders`
   * to prevent cross-user cache poisoning.
   */
  readonly allowAuthenticated?: boolean | undefined;
  readonly cache: CacheManager | CacheStore;
  readonly cacheControl?: CacheControlOptions | string | undefined;
  readonly cacheStatusHeader?: string | false | undefined;
  readonly etag?: boolean | undefined;
  readonly keyGenerator?: ((context: TContext) => string) | undefined;
  readonly methods?: readonly string[] | undefined;
  readonly statusCodes?: readonly number[] | undefined;
  readonly tags?: ((context: TContext) => readonly string[]) | undefined;
  readonly ttlMs?: number | undefined;
  readonly ttlSeconds?: number | undefined;
  readonly varyHeaders?: readonly string[] | undefined;
}

function extractHeaderString(
  headers: Readonly<Record<string, string | readonly string[] | undefined>>,
  name: string,
): string {
  const val = headers[name.toLowerCase()];
  if (val === undefined) {
    return "";
  }
  return typeof val === "string" ? val : val.join(",");
}

function hasCacheDirective(header: string, directive: string): boolean {
  if (header.length === 0) {
    return false;
  }
  const target = directive.toLowerCase();
  return header
    .toLowerCase()
    .split(",")
    .some((part) => part.trim().split("=")[0]?.trim() === target);
}

function addCacheHeaders(
  response: HttpResponse,
  extra: Record<string, HttpResponseHeaderValue>,
): HttpResponse {
  const merged = Object.create(null) as Record<string, HttpResponseHeaderValue>;
  if (response.headers !== undefined) {
    for (const [k, v] of Object.entries(response.headers)) {
      merged[k.toLowerCase()] = v;
    }
  }
  for (const [k, v] of Object.entries(extra)) {
    merged[k.toLowerCase()] = v;
  }
  return Object.freeze({
    ...(response.body !== undefined ? { body: response.body } : {}),
    ...(response.stream !== undefined ? { stream: response.stream } : {}),
    headers: Object.freeze(merged),
    statusCode: response.statusCode,
  });
}

/**
 * Explicit opt-in HTTP response caching middleware.
 *
 * Security invariants:
 * - Never caches non-GET/HEAD requests unless explicitly configured.
 * - Never caches requests with `Authorization` or `Cookie` unless `allowAuthenticated: true`
 *   is explicitly opted in alongside a scoped `keyGenerator` or `varyHeaders`.
 * - Never caches responses carrying `Set-Cookie`, `Cache-Control: private`, or `Cache-Control: no-store`.
 * - Supports `Vary` header key partitioning, ETag generation, and `304 Not Modified`.
 */
export function httpCache<
  TContext extends { readonly request: HttpRequest } = { readonly request: HttpRequest },
>(options: HttpCacheOptions<TContext>): HttpMiddleware<TContext> {
  const allowedMethods = new Set((options.methods ?? ["GET", "HEAD"]).map((m) => m.toUpperCase()));
  const cacheableStatuses = new Set(options.statusCodes ?? [200]);
  const enableEtag = options.etag ?? true;
  const statusHeader =
    options.cacheStatusHeader === false ? undefined : (options.cacheStatusHeader ?? "x-cache");
  const allowAuthenticated = options.allowAuthenticated ?? false;
  const varyHeaders = (options.varyHeaders ?? []).map((h) => h.toLowerCase());
  const configuredCacheControl =
    typeof options.cacheControl === "string"
      ? options.cacheControl
      : options.cacheControl !== undefined
        ? formatCacheControl(options.cacheControl)
        : undefined;
  const ttlMs =
    options.ttlMs ??
    (options.ttlSeconds !== undefined ? Math.trunc(options.ttlSeconds * 1000) : 60_000);

  if (allowAuthenticated && options.keyGenerator === undefined && varyHeaders.length === 0) {
    throw new TypeError(
      "httpCache with allowAuthenticated: true requires an explicit keyGenerator or varyHeaders to prevent cross-user cache leakage.",
    );
  }

  return async (context, next) => {
    const req = context.request;
    const method = req.method.toUpperCase();

    const bypass = async (reasonHeader = "BYPASS"): Promise<HttpResponse> => {
      const response = await next();
      return statusHeader !== undefined
        ? addCacheHeaders(response, { [statusHeader]: reasonHeader })
        : response;
    };

    if (!allowedMethods.has(method)) {
      return bypass();
    }

    const reqCacheControl = extractHeaderString(req.headers, "cache-control");
    if (
      hasCacheDirective(reqCacheControl, "no-store") ||
      hasCacheDirective(reqCacheControl, "no-cache")
    ) {
      return bypass();
    }

    const hasAuth =
      req.headers["authorization"] !== undefined || req.headers["cookie"] !== undefined;
    if (hasAuth && !allowAuthenticated) {
      return bypass();
    }

    const varyParts = varyHeaders
      .map((h) => `${h}=${extractHeaderString(req.headers, h)}`)
      .join("|");
    const rawKey =
      options.keyGenerator !== undefined
        ? options.keyGenerator(context)
        : `http:${method}:${req.url}${varyParts.length > 0 ? `:v:${varyParts}` : ""}`;
    const cacheKey = createHash("sha256").update(rawKey).digest("hex");

    const cachedRaw = (await options.cache.get(cacheKey)) as SerializedHttpCacheEntry | undefined;
    if (cachedRaw !== undefined) {
      if (
        cachedRaw.etag !== undefined &&
        matchesIfNoneMatch(req.headers["if-none-match"], cachedRaw.etag)
      ) {
        const notModHeaders: Record<string, HttpResponseHeaderValue> = {
          etag: cachedRaw.etag,
          ...(statusHeader !== undefined ? { [statusHeader]: "HIT" } : {}),
          ...(configuredCacheControl !== undefined
            ? { "cache-control": configuredCacheControl }
            : {}),
        };
        return Object.freeze({
          headers: Object.freeze(notModHeaders),
          statusCode: 304,
        });
      }

      const restoredBody =
        cachedRaw.body !== undefined
          ? cachedRaw.bodyEncoding === "base64"
            ? Buffer.from(cachedRaw.body, "base64")
            : cachedRaw.body
          : undefined;

      const hitHeaders: Record<string, HttpResponseHeaderValue> = {
        ...cachedRaw.headers,
        ...(cachedRaw.etag !== undefined ? { etag: cachedRaw.etag } : {}),
        ...(statusHeader !== undefined ? { [statusHeader]: "HIT" } : {}),
      };

      return Object.freeze({
        ...(restoredBody !== undefined && method !== "HEAD" ? { body: restoredBody } : {}),
        headers: Object.freeze(hitHeaders),
        statusCode: cachedRaw.statusCode,
      });
    }

    const response = await next();

    const respHeaders = response.headers ?? {};
    const respSetCookie = respHeaders["set-cookie"] ?? respHeaders["Set-Cookie"];
    const respCacheControl = extractHeaderString(
      respHeaders as Readonly<Record<string, string | readonly string[] | undefined>>,
      "cache-control",
    );
    const respVary = extractHeaderString(
      respHeaders as Readonly<Record<string, string | readonly string[] | undefined>>,
      "vary",
    );

    const cannotCacheResponse =
      response.stream !== undefined ||
      !cacheableStatuses.has(response.statusCode) ||
      respSetCookie !== undefined ||
      hasCacheDirective(respCacheControl, "no-store") ||
      hasCacheDirective(respCacheControl, "private") ||
      respVary.trim() === "*";

    if (cannotCacheResponse) {
      return statusHeader !== undefined
        ? addCacheHeaders(response, { [statusHeader]: "BYPASS" })
        : response;
    }

    let etag = extractHeaderString(
      respHeaders as Readonly<Record<string, string | readonly string[] | undefined>>,
      "etag",
    );
    if (etag.length === 0 && enableEtag && response.body !== undefined) {
      etag = computeEtag(response.body);
    }

    const storedHeaders = Object.create(null) as Record<string, HttpResponseHeaderValue>;
    for (const [k, v] of Object.entries(respHeaders)) {
      const lower = k.toLowerCase();
      if (lower !== "set-cookie" && lower !== statusHeader) {
        storedHeaders[lower] = v;
      }
    }
    if (configuredCacheControl !== undefined && storedHeaders["cache-control"] === undefined) {
      storedHeaders["cache-control"] = configuredCacheControl;
    }
    if (varyHeaders.length > 0 && storedHeaders["vary"] === undefined) {
      storedHeaders["vary"] = varyHeaders.join(", ");
    }

    const entry: SerializedHttpCacheEntry = {
      ...(response.body !== undefined
        ? typeof response.body === "string"
          ? { body: response.body, bodyEncoding: "utf8" as const }
          : { body: Buffer.from(response.body).toString("base64"), bodyEncoding: "base64" as const }
        : {}),
      ...(etag.length > 0 ? { etag } : {}),
      headers: storedHeaders,
      statusCode: response.statusCode,
    };

    const tags = options.tags?.(context);
    await options.cache.set(cacheKey, entry, {
      ...(tags !== undefined ? { tags } : {}),
      ttlMs,
    });

    const extraOutHeaders: Record<string, HttpResponseHeaderValue> = {
      ...(configuredCacheControl !== undefined && respHeaders["cache-control"] === undefined
        ? { "cache-control": configuredCacheControl }
        : {}),
      ...(varyHeaders.length > 0 && respHeaders["vary"] === undefined
        ? { vary: varyHeaders.join(", ") }
        : {}),
      ...(etag.length > 0 ? { etag } : {}),
      ...(statusHeader !== undefined ? { [statusHeader]: "MISS" } : {}),
    };

    return addCacheHeaders(response, extraOutHeaders);
  };
}
