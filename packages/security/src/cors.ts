import {
  HttpError,
  type HttpMiddleware,
  type HttpRequest,
  type HttpResponse,
  type HttpResponseHeaderValue,
} from "@rovixjs/http";

export type CorsOrigin =
  boolean | string | readonly string[] | RegExp | ((origin: string) => boolean | Promise<boolean>);

export interface CorsOptions {
  readonly allowedHeaders?: readonly string[] | string | undefined;
  readonly credentials?: boolean | undefined;
  readonly exposedHeaders?: readonly string[] | string | undefined;
  readonly maxAge?: number | undefined;
  readonly methods?: readonly string[] | string | undefined;
  readonly origin?: CorsOrigin | undefined;
}

const defaultMethods = Object.freeze(["GET", "HEAD", "PUT", "PATCH", "POST", "DELETE"]);

function compileAllowedHeaders(
  headers: readonly string[] | string | undefined,
): string | undefined {
  if (headers === undefined) {
    return undefined;
  }
  return typeof headers === "string" ? headers : headers.join(", ");
}

function compileExposedHeaders(
  headers: readonly string[] | string | undefined,
): string | undefined {
  if (headers === undefined) {
    return undefined;
  }
  return typeof headers === "string" ? headers : headers.join(", ");
}

function compileMethods(methods: readonly string[] | string | undefined): string {
  if (methods === undefined) {
    return defaultMethods.join(", ");
  }
  return typeof methods === "string" ? methods : methods.join(", ");
}

async function isOriginAllowed(originOption: CorsOrigin, requestOrigin: string): Promise<boolean> {
  if (originOption === true || originOption === "*") {
    return true;
  }
  if (typeof originOption === "string") {
    return originOption === requestOrigin;
  }
  if (Array.isArray(originOption)) {
    return originOption.includes(requestOrigin);
  }
  if (originOption instanceof RegExp) {
    return originOption.test(requestOrigin);
  }
  if (typeof originOption === "function") {
    return await originOption(requestOrigin);
  }
  return false;
}

function extractRequest(context: unknown): HttpRequest | undefined {
  if (typeof context === "object" && context !== null) {
    if ("request" in context && typeof context.request === "object") {
      return (context as { request: HttpRequest }).request;
    }
    if ("method" in context && "headers" in context && "url" in context) {
      return context as HttpRequest;
    }
  }
  return undefined;
}

function appendVary(existingVary: HttpResponseHeaderValue | undefined, value: string): string {
  if (existingVary === undefined) {
    return value;
  }
  const current =
    typeof existingVary === "string"
      ? existingVary
      : Array.isArray(existingVary)
        ? existingVary.join(", ")
        : String(existingVary);
  const parts = current.split(",").map((s) => s.trim().toLowerCase());
  if (parts.includes(value.toLowerCase()) || parts.includes("*")) {
    return current;
  }
  return `${current}, ${value}`;
}

export function cors<TContext>(options: CorsOptions = {}): HttpMiddleware<TContext> {
  const originOption = options.origin ?? "*";
  const credentials = options.credentials === true;
  const methods = compileMethods(options.methods);
  const allowedHeaders = compileAllowedHeaders(options.allowedHeaders);
  const exposedHeaders = compileExposedHeaders(options.exposedHeaders);
  const maxAge = options.maxAge !== undefined ? String(options.maxAge) : undefined;

  if (credentials && originOption === "*") {
    throw new TypeError(
      "CORS misconfiguration: Wildcard origin ('*') cannot be used when credentials are true.",
    );
  }

  return async (context, next) => {
    const request = extractRequest(context);
    if (request === undefined) {
      return next();
    }

    const rawOrigin = request.headers["origin"];
    const requestOrigin = typeof rawOrigin === "string" ? rawOrigin.trim() : undefined;

    if (
      requestOrigin === undefined ||
      requestOrigin.length === 0 ||
      // eslint-disable-next-line no-control-regex
      /[\r\n\u0000-\u001F\u007F]/.test(requestOrigin)
    ) {
      return next();
    }

    const allowed = await isOriginAllowed(originOption, requestOrigin);
    if (!allowed) {
      return next();
    }

    const allowOriginValue = originOption === "*" && !credentials ? "*" : requestOrigin;
    const isPreflight =
      request.method.toUpperCase() === "OPTIONS" &&
      request.headers["access-control-request-method"] !== undefined;

    if (isPreflight) {
      const preflightHeaders: Record<string, HttpResponseHeaderValue> = {
        "access-control-allow-methods": methods,
        "access-control-allow-origin": allowOriginValue,
      };

      if (credentials) {
        preflightHeaders["access-control-allow-credentials"] = "true";
      }

      if (allowedHeaders !== undefined) {
        preflightHeaders["access-control-allow-headers"] = allowedHeaders;
      } else if (typeof request.headers["access-control-request-headers"] === "string") {
        const reqHeaders = request.headers["access-control-request-headers"];
        // eslint-disable-next-line no-control-regex
        if (!/[\r\n\u0000-\u001F\u007F]/.test(reqHeaders)) {
          preflightHeaders["access-control-allow-headers"] = reqHeaders;
        }
      }

      if (maxAge !== undefined) {
        preflightHeaders["access-control-max-age"] = maxAge;
      }

      if (allowOriginValue !== "*") {
        preflightHeaders["vary"] = "Origin";
      }

      return Object.freeze({
        headers: Object.freeze(preflightHeaders),
        statusCode: 204,
      });
    }

    let response: HttpResponse;
    try {
      response = await next();
    } catch (cause) {
      if (cause instanceof HttpError) {
        const corsErrHeaders: Record<string, HttpResponseHeaderValue> = {
          "access-control-allow-origin": allowOriginValue,
        };
        if (credentials) {
          corsErrHeaders["access-control-allow-credentials"] = "true";
        }
        if (exposedHeaders !== undefined) {
          corsErrHeaders["access-control-expose-headers"] = exposedHeaders;
        }
        if (allowOriginValue !== "*") {
          corsErrHeaders["vary"] = appendVary(cause.headers?.["vary"], "Origin");
        }
        cause.withHeaders(corsErrHeaders);
      }
      throw cause;
    }

    const headers: Record<string, HttpResponseHeaderValue> = { ...(response.headers ?? {}) };

    headers["access-control-allow-origin"] = allowOriginValue;

    if (credentials) {
      headers["access-control-allow-credentials"] = "true";
    }

    if (exposedHeaders !== undefined) {
      headers["access-control-expose-headers"] = exposedHeaders;
    }

    if (allowOriginValue !== "*") {
      headers["vary"] = appendVary(headers["vary"], "Origin");
    }

    return Object.freeze({
      ...response,
      headers: Object.freeze(headers),
    });
  };
}
