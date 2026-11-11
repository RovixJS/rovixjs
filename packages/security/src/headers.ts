import {
  HttpError,
  type HttpMiddleware,
  type HttpResponseHeaderValue,
} from "@rovixjs-internal/http";

export interface ContentSecurityPolicyOptions {
  readonly directives?: Readonly<Record<string, readonly string[] | string>> | undefined;
  readonly reportOnly?: boolean | undefined;
}

export interface StrictTransportSecurityOptions {
  readonly includeSubDomains?: boolean | undefined;
  readonly maxAge?: number | undefined;
  readonly preload?: boolean | undefined;
}

export interface SecurityHeadersOptions {
  readonly contentSecurityPolicy?: ContentSecurityPolicyOptions | false | undefined;
  readonly crossOriginEmbedderPolicy?:
    "credentialless" | "require-corp" | "unsafe-none" | false | undefined;
  readonly crossOriginOpenerPolicy?:
    "same-origin" | "same-origin-allow-popups" | "unsafe-none" | false | undefined;
  readonly crossOriginResourcePolicy?:
    "cross-origin" | "same-origin" | "same-site" | false | undefined;
  readonly dnsPrefetchControl?: "off" | "on" | false | undefined;
  readonly downloadOptions?: "noopen" | false | undefined;
  readonly frameOptions?: "DENY" | "SAMEORIGIN" | false | undefined;
  readonly originAgentCluster?: boolean | undefined;
  readonly permittedCrossDomainPolicies?:
    "all" | "by-content-type" | "master-only" | "none" | false | undefined;
  readonly referrerPolicy?:
    | "no-referrer"
    | "no-referrer-when-downgrade"
    | "origin"
    | "origin-when-cross-origin"
    | "same-origin"
    | "strict-origin"
    | "strict-origin-when-cross-origin"
    | "unsafe-url"
    | false
    | undefined;
  readonly strictTransportSecurity?: StrictTransportSecurityOptions | false | undefined;
  readonly xContentTypeOptions?: "nosniff" | false | undefined;
}

function compileCspHeader(options: ContentSecurityPolicyOptions): {
  readonly header: string;
  readonly value: string;
} {
  const headerName =
    options.reportOnly === true ? "content-security-policy-report-only" : "content-security-policy";
  const directives = options.directives ?? {
    "default-src": ["'self'"],
    "base-uri": ["'self'"],
    "font-src": ["'self'", "https:", "data:"],
    "form-action": ["'self'"],
    "frame-ancestors": ["'self'"],
    "img-src": ["'self'", "data:"],
    "object-src": ["'none'"],
    "script-src": ["'self'"],
    "script-src-attr": ["'none'"],
    "style-src": ["'self'", "https:", "'unsafe-inline'"],
  };

  const parts: string[] = [];
  for (const [name, sources] of Object.entries(directives)) {
    if (typeof sources === "string") {
      parts.push(`${name} ${sources}`);
    } else if (Array.isArray(sources) && sources.length > 0) {
      parts.push(`${name} ${sources.join(" ")}`);
    } else if (Array.isArray(sources) && sources.length === 0) {
      parts.push(name);
    }
  }

  return { header: headerName, value: parts.join("; ") };
}

function compileHstsHeader(options: StrictTransportSecurityOptions = {}): string {
  const maxAge = options.maxAge ?? 15_552_000;
  const parts = [`max-age=${String(maxAge)}`];
  if (options.includeSubDomains !== false) {
    parts.push("includeSubDomains");
  }
  if (options.preload === true) {
    parts.push("preload");
  }
  return parts.join("; ");
}

export function compileSecurityHeaders(
  options: SecurityHeadersOptions = {},
): Readonly<Record<string, string>> {
  const headers: Record<string, string> = {};

  if (options.xContentTypeOptions !== false) {
    headers["x-content-type-options"] = options.xContentTypeOptions ?? "nosniff";
  }

  if (options.frameOptions !== false) {
    headers["x-frame-options"] = options.frameOptions ?? "DENY";
  }

  if (options.referrerPolicy !== false) {
    headers["referrer-policy"] = options.referrerPolicy ?? "no-referrer";
  }

  if (options.crossOriginOpenerPolicy !== false) {
    headers["cross-origin-opener-policy"] = options.crossOriginOpenerPolicy ?? "same-origin";
  }

  if (options.crossOriginResourcePolicy !== false) {
    headers["cross-origin-resource-policy"] = options.crossOriginResourcePolicy ?? "same-origin";
  }

  if (
    options.crossOriginEmbedderPolicy !== false &&
    options.crossOriginEmbedderPolicy !== undefined
  ) {
    headers["cross-origin-embedder-policy"] = options.crossOriginEmbedderPolicy;
  }

  if (options.originAgentCluster !== false) {
    headers["origin-agent-cluster"] = "?1";
  }

  if (options.dnsPrefetchControl !== false) {
    headers["x-dns-prefetch-control"] = options.dnsPrefetchControl ?? "off";
  }

  if (options.downloadOptions !== false) {
    headers["x-download-options"] = options.downloadOptions ?? "noopen";
  }

  if (options.permittedCrossDomainPolicies !== false) {
    headers["x-permitted-cross-domain-policies"] = options.permittedCrossDomainPolicies ?? "none";
  }

  if (options.strictTransportSecurity !== false && options.strictTransportSecurity !== undefined) {
    headers["strict-transport-security"] = compileHstsHeader(options.strictTransportSecurity);
  }

  if (options.contentSecurityPolicy !== false && options.contentSecurityPolicy !== undefined) {
    const csp = compileCspHeader(options.contentSecurityPolicy);
    headers[csp.header] = csp.value;
  }

  return Object.freeze(headers);
}

export const defaultSecurityHeaders: Readonly<Record<string, string>> = compileSecurityHeaders({});

export function securityHeaders<TContext>(
  options: SecurityHeadersOptions = {},
): HttpMiddleware<TContext> {
  const compiled = compileSecurityHeaders(options);

  return async (_context, next) => {
    try {
      const response = await next();
      const existing = response.headers ?? {};
      const merged: Record<string, HttpResponseHeaderValue> = { ...compiled, ...existing };
      return Object.freeze({
        ...response,
        headers: Object.freeze(merged),
      });
    } catch (cause) {
      if (cause instanceof HttpError) {
        cause.withHeaders(compiled);
      }
      throw cause;
    }
  };
}
