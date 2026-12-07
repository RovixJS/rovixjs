import { randomUUID } from "node:crypto";

import { redactSecrets } from "./redact.js";

import type {
  HttpErrorHandler,
  HttpRequest,
  HttpResponse,
  HttpResponseHeaderValue,
} from "./index.js";

const statusTitles: Readonly<Record<number, string>> = Object.freeze({
  400: "Bad Request",
  401: "Unauthorized",
  402: "Payment Required",
  403: "Forbidden",
  404: "Not Found",
  405: "Method Not Allowed",
  406: "Not Acceptable",
  408: "Request Timeout",
  409: "Conflict",
  410: "Gone",
  411: "Length Required",
  412: "Precondition Failed",
  413: "Payload Too Large",
  414: "URI Too Long",
  415: "Unsupported Media Type",
  416: "Range Not Satisfiable",
  417: "Expectation Failed",
  418: "I'm a teapot",
  422: "Unprocessable Entity",
  425: "Too Early",
  426: "Upgrade Required",
  428: "Precondition Required",
  429: "Too Many Requests",
  431: "Request Header Fields Too Large",
  451: "Unavailable For Legal Reasons",
  500: "Internal Server Error",
  501: "Not Implemented",
  502: "Bad Gateway",
  503: "Service Unavailable",
  504: "Gateway Timeout",
  505: "HTTP Version Not Supported",
});

export function getStatusTitle(statusCode: number): string {
  return statusTitles[statusCode] ?? (statusCode >= 500 ? "Internal Server Error" : "Bad Request");
}

export interface HttpErrorOptions {
  readonly cause?: unknown;
  readonly code?: string | undefined;
  readonly expose?: boolean | undefined;
  readonly headers?: Readonly<Record<string, HttpResponseHeaderValue>> | undefined;
  readonly title?: string | undefined;
}

export class HttpError extends Error {
  readonly code: string;
  readonly expose: boolean;
  headers?: Readonly<Record<string, HttpResponseHeaderValue>> | undefined;
  readonly statusCode: number;
  readonly title: string;

  constructor(statusCode: number, message?: string, options?: HttpErrorOptions) {
    super(
      message ?? getStatusTitle(statusCode),
      options?.cause !== undefined ? { cause: options.cause } : undefined,
    );
    this.name = new.target.name;
    this.statusCode = statusCode;
    this.code = options?.code ?? `ROVIX_HTTP_${String(statusCode)}`;
    this.expose = options?.expose ?? statusCode < 500;
    this.title = options?.title ?? getStatusTitle(statusCode);
    if (options?.headers !== undefined) {
      this.headers = options.headers;
    }
  }

  withHeaders(newHeaders: Readonly<Record<string, HttpResponseHeaderValue>>): this {
    this.headers = Object.freeze({
      ...(this.headers ?? {}),
      ...newHeaders,
    });
    return this;
  }
}

export class BadRequestError extends HttpError {
  constructor(
    message = "Bad Request",
    options?: Omit<HttpErrorOptions, "code"> & { code?: string },
  ) {
    super(400, message, { code: options?.code ?? "ROVIX_HTTP_BAD_REQUEST", ...options });
  }
}

export class UnauthorizedError extends HttpError {
  constructor(
    message = "Unauthorized",
    options?: Omit<HttpErrorOptions, "code"> & { code?: string },
  ) {
    super(401, message, { code: options?.code ?? "ROVIX_HTTP_UNAUTHORIZED", ...options });
  }
}

export class ForbiddenError extends HttpError {
  constructor(message = "Forbidden", options?: Omit<HttpErrorOptions, "code"> & { code?: string }) {
    super(403, message, { code: options?.code ?? "ROVIX_HTTP_FORBIDDEN", ...options });
  }
}

export class NotFoundError extends HttpError {
  constructor(message = "Not Found", options?: Omit<HttpErrorOptions, "code"> & { code?: string }) {
    super(404, message, { code: options?.code ?? "ROVIX_HTTP_NOT_FOUND", ...options });
  }
}

export class MethodNotAllowedError extends HttpError {
  constructor(
    message = "Method Not Allowed",
    options?: Omit<HttpErrorOptions, "code"> & { code?: string },
  ) {
    super(405, message, { code: options?.code ?? "ROVIX_HTTP_METHOD_NOT_ALLOWED", ...options });
  }
}

export class RequestTimeoutError extends HttpError {
  constructor(
    message = "Request Timeout",
    options?: Omit<HttpErrorOptions, "code"> & { code?: string },
  ) {
    super(408, message, { code: options?.code ?? "ROVIX_HTTP_REQUEST_TIMEOUT", ...options });
  }
}

export class ConflictError extends HttpError {
  constructor(message = "Conflict", options?: Omit<HttpErrorOptions, "code"> & { code?: string }) {
    super(409, message, { code: options?.code ?? "ROVIX_HTTP_CONFLICT", ...options });
  }
}

export class PayloadTooLargeError extends HttpError {
  constructor(
    message = "Payload Too Large",
    options?: Omit<HttpErrorOptions, "code"> & { code?: string },
  ) {
    super(413, message, { code: options?.code ?? "ROVIX_HTTP_PAYLOAD_TOO_LARGE", ...options });
  }
}

export class UnsupportedMediaTypeError extends HttpError {
  constructor(
    message = "Unsupported Media Type",
    options?: Omit<HttpErrorOptions, "code"> & { code?: string },
  ) {
    super(415, message, { code: options?.code ?? "ROVIX_HTTP_UNSUPPORTED_MEDIA_TYPE", ...options });
  }
}

export class UnprocessableEntityError extends HttpError {
  constructor(
    message = "Unprocessable Entity",
    options?: Omit<HttpErrorOptions, "code"> & { code?: string },
  ) {
    super(422, message, { code: options?.code ?? "ROVIX_HTTP_UNPROCESSABLE_ENTITY", ...options });
  }
}

export class TooManyRequestsError extends HttpError {
  constructor(
    message = "Too Many Requests",
    options?: Omit<HttpErrorOptions, "code"> & { code?: string },
  ) {
    super(429, message, { code: options?.code ?? "ROVIX_HTTP_TOO_MANY_REQUESTS", ...options });
  }
}

export class InternalServerError extends HttpError {
  constructor(
    message = "Internal Server Error",
    options?: Omit<HttpErrorOptions, "code"> & { code?: string },
  ) {
    super(500, message, {
      code: options?.code ?? "ROVIX_HTTP_INTERNAL_SERVER_ERROR",
      expose: false,
      ...options,
    });
  }
}

export class ServiceUnavailableError extends HttpError {
  constructor(
    message = "Service Unavailable",
    options?: Omit<HttpErrorOptions, "code"> & { code?: string },
  ) {
    super(503, message, {
      code: options?.code ?? "ROVIX_HTTP_SERVICE_UNAVAILABLE",
      expose: false,
      ...options,
    });
  }
}

export interface ProblemDetails {
  readonly code?: string | undefined;
  readonly correlationId?: string | undefined;
  readonly detail?: string | undefined;
  readonly diagnostics?: Readonly<Record<string, unknown>> | undefined;
  readonly instance?: string | undefined;
  readonly invalidParams?: readonly unknown[] | undefined;
  readonly stack?: string | undefined;
  readonly status: number;
  readonly title: string;
  readonly type: string;
  readonly [key: string]: unknown;
}

export interface ErrorLogEvent {
  readonly correlationId: string;
  readonly error: unknown;
  readonly level: "error" | "warn";
  readonly message: string;
  readonly request: HttpRequest;
}

export interface CreateHttpErrorHandlerOptions {
  readonly correlationIdHeader?: string | undefined;
  readonly defaultErrorMessage?: string | undefined;
  readonly defaultHeaders?: Readonly<Record<string, HttpResponseHeaderValue>> | undefined;
  readonly environment?: "development" | "production" | "test" | undefined;
  readonly logger?: ((event: ErrorLogEvent) => void) | undefined;
}

// eslint-disable-next-line no-control-regex
const UNSAFE_HEADER_CHAR_REGEX = /[\u0000-\u001F\u007F]/;

function isSafeCorrelationId(value: string): boolean {
  return value.length > 0 && value.length <= 128 && !UNSAFE_HEADER_CHAR_REGEX.test(value);
}

function resolveCorrelationId(request: HttpRequest, headerName: string): string {
  const headerValue = request.headers[headerName.toLowerCase()];
  if (typeof headerValue === "string") {
    const trimmed = headerValue.trim();
    if (isSafeCorrelationId(trimmed)) {
      return trimmed;
    }
  }
  const altValue = request.headers["x-request-id"];
  if (typeof altValue === "string") {
    const trimmed = altValue.trim();
    if (isSafeCorrelationId(trimmed)) {
      return trimmed;
    }
  }
  return randomUUID();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function createHttpErrorHandler<TRequest extends HttpRequest = HttpRequest>(
  options: CreateHttpErrorHandlerOptions = {},
): HttpErrorHandler<TRequest> {
  const isProduction =
    options.environment === "production" ||
    (options.environment === undefined && process.env["NODE_ENV"] === "production");
  const defaultErrorMessage = options.defaultErrorMessage ?? "An unexpected error occurred.";
  const correlationHeader = options.correlationIdHeader ?? "x-correlation-id";

  return (cause: unknown, request: TRequest): HttpResponse => {
    const correlationId = resolveCorrelationId(request, correlationHeader);
    let statusCode = 500;
    let title = "Internal Server Error";
    let code: string | undefined = "ROVIX_HTTP_INTERNAL_SERVER_ERROR";
    let detail: string | undefined = defaultErrorMessage;
    let customHeaders: Readonly<Record<string, HttpResponseHeaderValue>> | undefined;
    let invalidParams: readonly unknown[] | undefined;
    let diagnostics: Readonly<Record<string, unknown>> | undefined;

    if (cause instanceof HttpError) {
      statusCode = cause.statusCode;
      title = cause.title;
      code = cause.code;
      customHeaders = cause.headers;
      detail = cause.expose || !isProduction ? cause.message : defaultErrorMessage;

      if (isRecord(cause) && Array.isArray(cause["issues"])) {
        invalidParams = cause["issues"] as readonly unknown[];
      }
    } else if (cause instanceof SyntaxError) {
      statusCode = 400;
      title = "Bad Request";
      code = "ROVIX_HTTP_BAD_REQUEST";
      detail = isProduction ? "Malformed request syntax." : cause.message;
    } else if (isRecord(cause)) {
      if (
        typeof cause["statusCode"] === "number" &&
        cause["statusCode"] >= 400 &&
        cause["statusCode"] <= 599
      ) {
        statusCode = cause["statusCode"];
        title = getStatusTitle(statusCode);
        code =
          typeof cause["code"] === "string" ? cause["code"] : `ROVIX_HTTP_${String(statusCode)}`;
        detail = typeof cause["message"] === "string" ? cause["message"] : defaultErrorMessage;
      } else if (
        typeof cause["status"] === "number" &&
        cause["status"] >= 400 &&
        cause["status"] <= 599
      ) {
        statusCode = cause["status"];
        title = getStatusTitle(statusCode);
        code =
          typeof cause["code"] === "string" ? cause["code"] : `ROVIX_HTTP_${String(statusCode)}`;
        detail = typeof cause["message"] === "string" ? cause["message"] : defaultErrorMessage;
      }
    }

    if (statusCode >= 500 && isProduction) {
      title = "Internal Server Error";
      detail = defaultErrorMessage;
      diagnostics = undefined;
    } else if (!isProduction && cause instanceof Error) {
      detail = redactSecrets(cause.message);
      const causeDiagnostics = ((): Readonly<Record<string, unknown>> => {
        const result: Record<string, unknown> = {
          name: cause.name,
        };
        const seen = new WeakSet([cause]);
        let current: unknown = cause.cause;
        let depth = 0;
        let cursor = result;
        while (current !== undefined && current !== null && depth < 5) {
          if (current instanceof Error) {
            if (seen.has(current)) {
              cursor["cause"] = "[Circular]";
              break;
            }
            seen.add(current);
            const nextCause: Record<string, unknown> = {
              message: redactSecrets(current.message),
              name: current.name,
            };
            cursor["cause"] = nextCause;
            cursor = nextCause;
            current = current.cause;
            depth += 1;
          } else {
            cursor["cause"] = typeof current === "string" ? redactSecrets(current) : "Error";
            break;
          }
        }
        return result;
      })();
      diagnostics = causeDiagnostics;
    } else if (typeof detail === "string") {
      detail = redactSecrets(detail);
    }

    const sanitizedLogMessage = redactSecrets(
      cause instanceof Error ? cause.message : String(cause),
    );

    try {
      options.logger?.({
        correlationId,
        error: cause,
        level: statusCode >= 500 ? "error" : "warn",
        message: sanitizedLogMessage,
        request,
      });
    } catch {
      // Logger error must never crash error handler
    }

    const typeUri = `https://rovixjs.dev/errors/${String(statusCode)}`;
    const problem: ProblemDetails = {
      code,
      correlationId,
      detail,
      ...(diagnostics !== undefined ? { diagnostics } : {}),
      instance: request.url,
      ...(invalidParams !== undefined ? { invalidParams } : {}),
      ...(!isProduction && cause instanceof Error && cause.stack !== undefined
        ? { stack: redactSecrets(cause.stack) }
        : {}),
      status: statusCode,
      title,
      type: typeUri,
    };

    const responseHeaders: Record<string, HttpResponseHeaderValue> = {
      "content-type": "application/problem+json; charset=utf-8",
      [correlationHeader]: correlationId,
      ...(options.defaultHeaders ?? {}),
      ...(customHeaders ?? {}),
    };

    let responseBody: string;
    try {
      responseBody = JSON.stringify(problem);
    } catch {
      statusCode = 500;
      responseBody = JSON.stringify({
        code: "ROVIX_HTTP_INTERNAL_SERVER_ERROR",
        correlationId,
        detail: defaultErrorMessage,
        instance: request.url,
        status: 500,
        title: "Internal Server Error",
        type: "https://rovixjs.dev/errors/500",
      });
    }

    return Object.freeze({
      body: responseBody,
      headers: Object.freeze(responseHeaders),
      statusCode,
    });
  };
}
