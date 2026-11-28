import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  getStatusTitle,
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
  type HttpRequest,
} from "@rovixjs-internal/http";
import { describe, expect, it, vi } from "vitest";

function createMockRequest(
  options: {
    headers?: Record<string, string>;
    method?: string;
    url?: string;
  } = {},
): HttpRequest {
  return {
    body: (async function* () {})(),
    headers: options.headers ?? {},
    method: options.method ?? "GET",
    signal: new AbortController().signal,
    url: options.url ?? "/test",
  };
}

describe("HttpError classes", () => {
  it("constructs base HttpError with default status title and expose rules", () => {
    const error400 = new HttpError(400);
    expect(error400.statusCode).toBe(400);
    expect(error400.title).toBe("Bad Request");
    expect(error400.message).toBe("Bad Request");
    expect(error400.code).toBe("ROVIX_HTTP_400");
    expect(error400.expose).toBe(true);

    const error500 = new HttpError(500);
    expect(error500.statusCode).toBe(500);
    expect(error500.title).toBe("Internal Server Error");
    expect(error500.code).toBe("ROVIX_HTTP_500");
    expect(error500.expose).toBe(false);
  });

  it("constructs specialized error subclasses with correct default codes and titles", () => {
    const badRequest = new BadRequestError("Custom bad request");
    expect(badRequest.statusCode).toBe(400);
    expect(badRequest.code).toBe("ROVIX_HTTP_BAD_REQUEST");
    expect(badRequest.message).toBe("Custom bad request");
    expect(badRequest.expose).toBe(true);

    const unauthorized = new UnauthorizedError();
    expect(unauthorized.statusCode).toBe(401);
    expect(unauthorized.code).toBe("ROVIX_HTTP_UNAUTHORIZED");

    const forbidden = new ForbiddenError();
    expect(forbidden.statusCode).toBe(403);
    expect(forbidden.code).toBe("ROVIX_HTTP_FORBIDDEN");

    const notFound = new NotFoundError();
    expect(notFound.statusCode).toBe(404);
    expect(notFound.code).toBe("ROVIX_HTTP_NOT_FOUND");

    const methodNotAllowed = new MethodNotAllowedError();
    expect(methodNotAllowed.statusCode).toBe(405);
    expect(methodNotAllowed.code).toBe("ROVIX_HTTP_METHOD_NOT_ALLOWED");

    const timeout = new RequestTimeoutError();
    expect(timeout.statusCode).toBe(408);
    expect(timeout.code).toBe("ROVIX_HTTP_REQUEST_TIMEOUT");

    const conflict = new ConflictError();
    expect(conflict.statusCode).toBe(409);
    expect(conflict.code).toBe("ROVIX_HTTP_CONFLICT");

    const payloadTooLarge = new PayloadTooLargeError();
    expect(payloadTooLarge.statusCode).toBe(413);
    expect(payloadTooLarge.code).toBe("ROVIX_HTTP_PAYLOAD_TOO_LARGE");

    const unsupportedMedia = new UnsupportedMediaTypeError();
    expect(unsupportedMedia.statusCode).toBe(415);
    expect(unsupportedMedia.code).toBe("ROVIX_HTTP_UNSUPPORTED_MEDIA_TYPE");

    const unprocessable = new UnprocessableEntityError();
    expect(unprocessable.statusCode).toBe(422);
    expect(unprocessable.code).toBe("ROVIX_HTTP_UNPROCESSABLE_ENTITY");

    const tooMany = new TooManyRequestsError();
    expect(tooMany.statusCode).toBe(429);
    expect(tooMany.code).toBe("ROVIX_HTTP_TOO_MANY_REQUESTS");

    const internal = new InternalServerError();
    expect(internal.statusCode).toBe(500);
    expect(internal.code).toBe("ROVIX_HTTP_INTERNAL_SERVER_ERROR");
    expect(internal.expose).toBe(false);

    const serviceUnavailable = new ServiceUnavailableError();
    expect(serviceUnavailable.statusCode).toBe(503);
    expect(serviceUnavailable.code).toBe("ROVIX_HTTP_SERVICE_UNAVAILABLE");
    expect(serviceUnavailable.expose).toBe(false);
  });

  it("preserves causes and custom headers", () => {
    const cause = new Error("Database connection lost");
    const error = new HttpError(503, "Unavailable", {
      cause,
      code: "CUSTOM_UNAVAILABLE",
      headers: { "retry-after": "120" },
    });

    expect(error.cause).toBe(cause);
    expect(error.code).toBe("CUSTOM_UNAVAILABLE");
    expect(error.headers).toEqual({ "retry-after": "120" });
  });

  it("resolves canonical status titles via getStatusTitle", () => {
    expect(getStatusTitle(200)).toBe("Bad Request"); // Non-error defaults
    expect(getStatusTitle(404)).toBe("Not Found");
    expect(getStatusTitle(502)).toBe("Bad Gateway");
    expect(getStatusTitle(999)).toBe("Internal Server Error");
  });
});

describe("createHttpErrorHandler", () => {
  it("formats HttpError into RFC 7807 Problem Details response", async () => {
    const handler = createHttpErrorHandler({ environment: "development" });
    const request = createMockRequest({ url: "/api/items" });
    const error = new NotFoundError("Item 42 does not exist");

    const response = await handler(error, request);
    expect(response.statusCode).toBe(404);
    expect(response.headers?.["content-type"]).toBe("application/problem+json; charset=utf-8");
    expect(typeof response.headers?.["x-correlation-id"]).toBe("string");

    const parsed = JSON.parse(response.body as string) as Record<string, unknown>;
    expect(parsed).toMatchObject({
      code: "ROVIX_HTTP_NOT_FOUND",
      detail: "Item 42 does not exist",
      instance: "/api/items",
      status: 404,
      title: "Not Found",
      type: "https://rovixjs.dev/errors/404",
    });
  });

  it("sanitizes 500 errors in production environment", async () => {
    const handler = createHttpErrorHandler({ environment: "production" });
    const request = createMockRequest({ url: "/secret/query" });
    const error = new Error("SELECT * FROM users WHERE password = 'super_secret'");

    const response = await handler(error, request);
    expect(response.statusCode).toBe(500);

    const parsed = JSON.parse(response.body as string) as Record<string, unknown>;
    expect(parsed["title"]).toBe("Internal Server Error");
    expect(parsed["detail"]).toBe("An unexpected error occurred.");
    expect(parsed["stack"]).toBeUndefined();
    expect(parsed["diagnostics"]).toBeUndefined();
    expect(String(parsed["detail"])).not.toContain("super_secret");
  });

  it("exposes stack trace and diagnostics in development environment", async () => {
    const handler = createHttpErrorHandler({ environment: "development" });
    const request = createMockRequest({ url: "/debug" });
    const innerCause = new Error("Inner DB failure");
    const error = new Error("Controller crashed", { cause: innerCause });

    const response = await handler(error, request);
    expect(response.statusCode).toBe(500);

    const parsed = JSON.parse(response.body as string) as Record<string, unknown>;
    expect(parsed["detail"]).toBe("Controller crashed");
    expect(typeof parsed["stack"]).toBe("string");
    expect(parsed["diagnostics"]).toBeDefined();
    expect((parsed["diagnostics"] as Record<string, unknown>)["name"]).toBe("Error");
  });

  it("handles SyntaxError as 400 Bad Request", async () => {
    const handler = createHttpErrorHandler({ environment: "production" });
    const request = createMockRequest();
    const syntaxError = new SyntaxError("Unexpected token in JSON at position 0");

    const response = await handler(syntaxError, request);
    expect(response.statusCode).toBe(400);

    const parsed = JSON.parse(response.body as string) as Record<string, unknown>;
    expect(parsed["code"]).toBe("ROVIX_HTTP_BAD_REQUEST");
    expect(parsed["title"]).toBe("Bad Request");
    expect(parsed["detail"]).toBe("Malformed request syntax.");
  });

  it("preserves incoming correlation ID from headers", async () => {
    const handler = createHttpErrorHandler({ environment: "test" });
    const request = createMockRequest({
      headers: { "x-correlation-id": "req-trace-12345" },
    });
    const error = new BadRequestError();

    const response = await handler(error, request);
    expect(response.headers?.["x-correlation-id"]).toBe("req-trace-12345");

    const parsed = JSON.parse(response.body as string) as Record<string, unknown>;
    expect(parsed["correlationId"]).toBe("req-trace-12345");
  });

  it("notifies logger with error and correlation details", async () => {
    const loggerMock = vi.fn();
    const handler = createHttpErrorHandler({
      environment: "test",
      logger: loggerMock,
    });
    const request = createMockRequest({
      headers: { "x-request-id": "trace-abc-99" },
    });
    const error = new InternalServerError("Fatal system crash");

    await handler(error, request);

    expect(loggerMock).toHaveBeenCalledOnce();
    const call = loggerMock.mock.calls[0];
    expect(call).toBeDefined();
    if (call !== undefined) {
      const event = call[0] as {
        correlationId: string;
        error: unknown;
        level: string;
        request: HttpRequest;
      };
      expect(event.level).toBe("error");
      expect(event.correlationId).toBe("trace-abc-99");
      expect(event.error).toBe(error);
      expect(event.request).toBe(request);
    }
  });
});
