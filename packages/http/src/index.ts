export type HttpRequestHeaderValue = string | readonly string[] | undefined;

export type HttpResponseHeaderValue = number | string | readonly string[];

export interface HttpRequest {
  readonly body: AsyncIterable<Uint8Array>;
  readonly headers: Readonly<Record<string, HttpRequestHeaderValue>>;
  readonly method: string;
  readonly signal: AbortSignal;
  readonly url: string;
}

export interface HttpResponse {
  readonly body?: string | Uint8Array;
  readonly headers?: Readonly<Record<string, HttpResponseHeaderValue>>;
  readonly statusCode: number;
  readonly stream?: AsyncIterable<string | Uint8Array> | undefined;
}

export interface TypedHttpResponse<TData = unknown> extends HttpResponse {
  readonly __bodyType?: TData;
}

export interface HttpResponseInit {
  readonly headers?:
    Readonly<Record<string, HttpResponseHeaderValue>> | Record<string, HttpResponseHeaderValue>;
  readonly statusCode?: number;
}

function validateHeaderValue(name: string, value: HttpResponseHeaderValue): void {
  if (typeof value === "string") {
    if (value.includes("\r") || value.includes("\n")) {
      throw new HttpResponseError(
        `HTTP response header "${name}" must not contain CR or LF characters.`,
      );
    }
  } else if (Array.isArray(value)) {
    for (const item of value) {
      if (typeof item === "string" && (item.includes("\r") || item.includes("\n"))) {
        throw new HttpResponseError(
          `HTTP response header "${name}" item must not contain CR or LF characters.`,
        );
      }
    }
  }
}

function normalizeResponseHeaders(
  customHeaders?:
    Readonly<Record<string, HttpResponseHeaderValue>> | Record<string, HttpResponseHeaderValue>,
  defaultHeaders?: Record<string, HttpResponseHeaderValue>,
): Readonly<Record<string, HttpResponseHeaderValue>> {
  const result = Object.create(null) as Record<string, HttpResponseHeaderValue>;

  if (defaultHeaders !== undefined) {
    for (const [key, val] of Object.entries(defaultHeaders)) {
      result[key.toLowerCase()] = val;
    }
  }

  if (customHeaders !== undefined) {
    for (const [key, val] of Object.entries(customHeaders)) {
      validateHeaderValue(key, val);
      result[key.toLowerCase()] = val;
    }
  }

  return Object.freeze(result);
}

export function jsonResponse<TData = unknown>(
  data: TData,
  init?: HttpResponseInit | number,
): TypedHttpResponse<TData> {
  const statusCode = typeof init === "number" ? init : (init?.statusCode ?? 200);
  const customHeaders = typeof init === "number" ? undefined : init?.headers;
  const headers = normalizeResponseHeaders(customHeaders, {
    "content-type": "application/json; charset=utf-8",
  });
  const body = JSON.stringify(data);
  return Object.freeze({
    body,
    headers,
    statusCode,
  });
}

export function textResponse(data: string, init?: HttpResponseInit | number): HttpResponse {
  const statusCode = typeof init === "number" ? init : (init?.statusCode ?? 200);
  const customHeaders = typeof init === "number" ? undefined : init?.headers;
  const headers = normalizeResponseHeaders(customHeaders, {
    "content-type": "text/plain; charset=utf-8",
  });
  return Object.freeze({
    body: data,
    headers,
    statusCode,
  });
}

export function streamResponse(
  stream: AsyncIterable<string | Uint8Array>,
  init?: HttpResponseInit | number,
): HttpResponse {
  const statusCode = typeof init === "number" ? init : (init?.statusCode ?? 200);
  const customHeaders = typeof init === "number" ? undefined : init?.headers;
  const headers = normalizeResponseHeaders(customHeaders);
  return Object.freeze({
    headers,
    statusCode,
    stream,
  });
}

export function htmlResponse(data: string, init?: HttpResponseInit | number): HttpResponse {
  const statusCode = typeof init === "number" ? init : (init?.statusCode ?? 200);
  const customHeaders = typeof init === "number" ? undefined : init?.headers;
  const headers = normalizeResponseHeaders(customHeaders, {
    "content-type": "text/html; charset=utf-8",
  });
  return Object.freeze({
    body: data,
    headers,
    statusCode,
  });
}

export function emptyResponse(init?: HttpResponseInit | number): HttpResponse {
  const statusCode = typeof init === "number" ? init : (init?.statusCode ?? 204);
  const customHeaders = typeof init === "number" ? undefined : init?.headers;
  const headers = customHeaders === undefined ? undefined : normalizeResponseHeaders(customHeaders);
  return Object.freeze({
    ...(headers === undefined ? {} : { headers }),
    statusCode,
  });
}

const VALID_REDIRECT_STATUS_CODES = new Set([301, 302, 303, 307, 308]);

export function redirectResponse(location: string, init?: HttpResponseInit | number): HttpResponse {
  if (typeof location !== "string" || location.length === 0) {
    throw new HttpResponseError("Redirect location must be a non-empty string.");
  }
  if (location.includes("\r") || location.includes("\n")) {
    throw new HttpResponseError("Redirect location must not contain CR or LF characters.");
  }
  const statusCode = typeof init === "number" ? init : (init?.statusCode ?? 302);
  if (!VALID_REDIRECT_STATUS_CODES.has(statusCode)) {
    throw new HttpResponseError(
      `Invalid redirect HTTP status code ${String(statusCode)}. Must be 301, 302, 303, 307, or 308.`,
    );
  }
  const customHeaders = typeof init === "number" ? undefined : init?.headers;
  const headers = normalizeResponseHeaders(customHeaders, {
    "content-type": "text/plain; charset=utf-8",
    location,
  });
  return Object.freeze({
    body: `Redirecting to ${location}`,
    headers,
    statusCode,
  });
}

export const HttpResponse = Object.freeze({
  empty: emptyResponse,
  html: htmlResponse,
  json: jsonResponse,
  redirect: redirectResponse,
  stream: streamResponse,
  text: textResponse,
});

export {
  emptyResponse as empty,
  htmlResponse as html,
  jsonResponse as json,
  redirectResponse as redirect,
  streamResponse as stream,
  textResponse as text,
};

const emptyQueryParameters: Readonly<Record<string, string | readonly string[]>> = Object.freeze(
  Object.create(null) as Record<string, string | readonly string[]>,
);

export function parseQueryString(
  queryString: string,
): Readonly<Record<string, string | readonly string[]>> {
  if (queryString.length === 0) {
    return emptyQueryParameters;
  }

  const clean = queryString.startsWith("?") ? queryString.slice(1) : queryString;
  if (clean.length === 0) {
    return emptyQueryParameters;
  }

  const result = Object.create(null) as Record<string, string | string[]>;
  const params = new URLSearchParams(clean);

  params.forEach((value, key) => {
    if (key === "__proto__" || key === "constructor" || key === "prototype") {
      return;
    }

    const existing = result[key];
    if (existing === undefined) {
      result[key] = value;
    } else if (Array.isArray(existing)) {
      existing.push(value);
    } else {
      result[key] = [existing, value];
    }
  });

  for (const key of Object.keys(result)) {
    const val = result[key];
    if (Array.isArray(val)) {
      Object.freeze(val);
    }
  }

  return Object.freeze(result as Record<string, string | readonly string[]>);
}

export type HttpHandler<TRequest extends HttpRequest = HttpRequest> = (
  request: TRequest,
) => HttpResponse | Promise<HttpResponse>;

export type HttpErrorHandler<TRequest extends HttpRequest = HttpRequest> = (
  cause: unknown,
  request: TRequest,
) => HttpResponse | Promise<HttpResponse>;

export type MiddlewareNext<TResult> = () => Promise<TResult>;

export type HttpMiddleware<TContext, TResult = HttpResponse> = (
  context: TContext,
  next: MiddlewareNext<TResult>,
) => Promise<TResult> | TResult;

export type ComposedMiddleware<TContext, TResult = HttpResponse> = (
  context: TContext,
) => Promise<TResult>;

export type MiddlewareContinuationFailure = "inactive" | "repeated";

export class MiddlewareContinuationError extends Error {
  readonly code: string;
  readonly failure: MiddlewareContinuationFailure;

  constructor(failure: MiddlewareContinuationFailure) {
    super(
      failure === "repeated"
        ? "Middleware next() cannot be called more than once."
        : "Middleware next() cannot be called after the middleware has completed.",
    );
    this.name = new.target.name;
    this.code =
      failure === "repeated"
        ? "ROVIX_HTTP_MIDDLEWARE_NEXT_REPEATED"
        : "ROVIX_HTTP_MIDDLEWARE_NEXT_INACTIVE";
    this.failure = failure;
  }
}

export function composeMiddleware<TContext, TResult = HttpResponse>(
  middleware: readonly HttpMiddleware<TContext, TResult>[],
  terminal: (context: TContext) => Promise<TResult> | TResult,
): ComposedMiddleware<TContext, TResult> {
  let composed: ComposedMiddleware<TContext, TResult> = async (context) => terminal(context);

  for (let index = middleware.length - 1; index >= 0; index -= 1) {
    const current = middleware[index];

    if (current === undefined) {
      continue;
    }

    const downstream = composed;
    composed = async (context) => {
      let active = true;
      let called = false;
      const next: MiddlewareNext<TResult> = () => {
        if (!active) {
          return Promise.reject(new MiddlewareContinuationError("inactive"));
        }

        if (called) {
          return Promise.reject(new MiddlewareContinuationError("repeated"));
        }

        called = true;
        return downstream(context);
      };

      try {
        return await current(context, next);
      } finally {
        active = false;
      }
    };
  }

  return composed;
}

export interface HttpServerConfiguration {
  readonly host: string;
  readonly port: number;
}

export interface HttpServerConfigurationInput {
  readonly host?: string;
  readonly port?: number;
}

export interface HttpServerAddress {
  readonly family: string;
  readonly host: string;
  readonly port: number;
}

export type HttpServerState = "idle" | "starting" | "listening" | "closing" | "closed" | "failed";

export const HTTP_SERVER_ADAPTER_TOKEN = Symbol.for("rovix.http.server");

export type HttpServerBeforeCloseHook = (signal?: AbortSignal) => Promise<void> | void;

export interface HttpServerAdapter {
  readonly address: HttpServerAddress | undefined;
  readonly configuration: HttpServerConfiguration;
  readonly nativeServer?: unknown;
  readonly onBeforeClose?: ((hook: HttpServerBeforeCloseHook) => () => void) | undefined;
  readonly state: HttpServerState;
  close(signal?: AbortSignal): Promise<void>;
  listen(): Promise<HttpServerAddress>;
}

export class HttpAdapterError extends Error {
  readonly code: string;

  constructor(code: string, message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = new.target.name;
    this.code = code;
  }
}

export class HttpServerConfigurationError extends HttpAdapterError {
  constructor(option: "host" | "port", message: string) {
    super("ROVIX_HTTP_CONFIGURATION_INVALID", `HTTP ${option} ${message}.`);
  }
}

export class HttpServerStateError extends HttpAdapterError {
  constructor(operation: string, state: HttpServerState) {
    super(
      "ROVIX_HTTP_INVALID_SERVER_STATE",
      `Cannot ${operation} the HTTP server while it is ${state}.`,
    );
  }
}

export class HttpServerStartupError extends HttpAdapterError {
  constructor(cause: unknown) {
    super("ROVIX_HTTP_SERVER_STARTUP_FAILED", "HTTP server startup failed.", cause);
  }
}

export class HttpServerShutdownError extends HttpAdapterError {
  constructor(cause: unknown) {
    super("ROVIX_HTTP_SERVER_SHUTDOWN_FAILED", "HTTP server shutdown failed.", cause);
  }
}

export class HttpResponseError extends HttpAdapterError {
  constructor(message: string) {
    super("ROVIX_HTTP_RESPONSE_INVALID", message);
  }
}

export {
  appendSetCookie,
  parseCookies,
  parseRequestCookies,
  resolveAuthCookieOptions,
  serializeCookie,
  serializeDeletedCookie,
  withCookie,
  withoutCookie,
  type AuthCookieOptions,
  type CookieParseOptions,
  type CookieSameSite,
  type CookieSerializeOptions,
} from "./cookies.js";
export {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  HttpError,
  InternalServerError,
  MethodNotAllowedError,
  NotFoundError,
  PayloadTooLargeError,
  RequestTimeoutError,
  ServiceUnavailableError,
  TooManyRequestsError,
  UnauthorizedError,
  UnprocessableEntityError,
  UnsupportedMediaTypeError,
  createHttpErrorHandler,
  getStatusTitle,
  type CreateHttpErrorHandlerOptions,
  type ErrorLogEvent,
  type HttpErrorOptions,
  type ProblemDetails,
} from "./errors.js";

export {
  isJsonMediaType,
  isMultipartMediaType,
  isTextMediaType,
  isUrlEncodedMediaType,
  parseMediaType,
  type ParsedMediaType,
} from "./media-type.js";

export {
  DEFAULT_MAX_FIELDS,
  DEFAULT_MAX_FIELDS_SIZE,
  DEFAULT_MAX_FILE_SIZE,
  DEFAULT_MAX_FILES,
  DEFAULT_MAX_MULTIPART_BYTES,
  parseMultipartBuffer,
  sanitizeFilename,
  validateMultipartBoundary,
  type MultipartData,
  type MultipartFile,
  type MultipartOptions,
} from "./multipart.js";

export {
  DEFAULT_MAX_BODY_BYTES,
  bodyParser,
  createBodyParserMiddleware,
  getCachedBody,
  parseRequestBody,
  readBodyBuffer,
  readJsonBody,
  readMultipartBody,
  readTextBody,
  readUrlEncodedBody,
  setCachedBody,
  type BodyParserOptions,
  type BodyReaderOptions,
  type JsonBodyOptions,
  type MultipartBodyOptions,
  type ParseBodyOptions,
  type TextBodyOptions,
  type UrlEncodedBodyOptions,
} from "./body.js";

export {
  ValidationError,
  compileValidator,
  createValidationMiddleware,
  getValidatedData,
  isStandardSchema,
  setValidatedData,
  validateRequest,
  type InferSchemaOutput,
  type InferValidatedFromOptions,
  type RequestValidationOptions,
  type SchemaValidator,
  type StandardSchemaV1,
  type StandardSchemaV1Issue,
  type StandardSchemaV1Result,
  type ValidatedContext,
  type ValidatedRequestData,
  type ValidationIssue,
  type ValidationMiddleware,
  type ValidationMiddlewareContext,
  type ValidationResult,
  type ValidationSchema,
  type ValidatorFunction,
} from "./validation.js";
export { redactSecrets } from "./redact.js";
export {
  createPaginationMeta,
  normalizePagination,
  paginate,
  parsePaginationQuery,
  type NormalizedPagination,
  type PaginatedResult,
  type PaginationInput,
  type PaginationMeta,
} from "./pagination.js";

export const defaultHttpServerConfiguration: HttpServerConfiguration = Object.freeze({
  host: "127.0.0.1",
  port: 3000,
});

function validateHost(host: string): void {
  if (host.length === 0 || host.length > 255) {
    throw new HttpServerConfigurationError("host", "must contain 1-255 characters");
  }

  for (let index = 0; index < host.length; index += 1) {
    const code = host.charCodeAt(index);

    if (code <= 32 || code === 127) {
      throw new HttpServerConfigurationError(
        "host",
        "must not contain whitespace or control characters",
      );
    }
  }
}

function validatePort(port: number): void {
  if (!Number.isInteger(port) || port < 0 || port > 65_535) {
    throw new HttpServerConfigurationError("port", "must be an integer from 0 through 65535");
  }
}

export function resolveHttpServerConfiguration(
  input: HttpServerConfigurationInput = {},
): HttpServerConfiguration {
  const host = input.host ?? defaultHttpServerConfiguration.host;
  const port = input.port ?? defaultHttpServerConfiguration.port;

  validateHost(host);
  validatePort(port);

  return Object.freeze({ host, port });
}
