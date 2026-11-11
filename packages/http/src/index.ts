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

export interface HttpServerAdapter {
  readonly address: HttpServerAddress | undefined;
  readonly configuration: HttpServerConfiguration;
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
