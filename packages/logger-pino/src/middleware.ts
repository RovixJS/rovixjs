import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";

import { createLogger } from "./logger.js";

import type { LogLevel, Logger, RequestLoggerOptions } from "./contracts.js";
import type { HttpMiddleware, HttpRequest, HttpResponse } from "@rovixjs-internal/http";

const requestLoggerStore = new WeakMap<object, Logger>();
const loggedRequests = new WeakSet();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function resolveRequestId(
  request: HttpRequest,
  headerName: string,
  generator?: (req: HttpRequest) => string,
): string {
  if (generator !== undefined) {
    try {
      const generated = generator(request);
      if (typeof generated === "string" && generated.trim().length > 0) {
        return generated.trim();
      }
    } catch {
      // Fallback if custom generator fails
    }
  }

  const customHeader = request.headers[headerName.toLowerCase()];
  if (typeof customHeader === "string" && customHeader.trim().length > 0) {
    return customHeader.trim();
  }

  const reqIdHeader = request.headers["x-request-id"];
  if (typeof reqIdHeader === "string" && reqIdHeader.trim().length > 0) {
    return reqIdHeader.trim();
  }

  const corrIdHeader = request.headers["x-correlation-id"];
  if (typeof corrIdHeader === "string" && corrIdHeader.trim().length > 0) {
    return corrIdHeader.trim();
  }

  return randomUUID();
}

function defaultLogLevel(statusCode: number, error?: unknown): LogLevel {
  if (error !== undefined || statusCode >= 500) {
    return "error";
  }
  if (statusCode >= 400) {
    return "warn";
  }
  return "info";
}

export function setRequestLogger(context: object, logger: Logger): void {
  requestLoggerStore.set(context, logger);
  try {
    if (Object.isExtensible(context) && !Object.hasOwn(context, "logger")) {
      Object.defineProperty(context, "logger", {
        configurable: true,
        enumerable: true,
        value: logger,
        writable: true,
      });
    }
  } catch {
    // Non-extensible contexts rely purely on WeakMap
  }
}

export function getRequestLogger(context: object): Logger {
  const stored = requestLoggerStore.get(context);
  if (stored !== undefined) {
    return stored;
  }

  if (
    isRecord(context) &&
    "logger" in context &&
    typeof context["logger"] === "object" &&
    context["logger"] !== null
  ) {
    return context["logger"] as Logger;
  }

  if (
    isRecord(context) &&
    "request" in context &&
    typeof context["request"] === "object" &&
    context["request"] !== null
  ) {
    const reqStored = requestLoggerStore.get(context["request"]);
    if (reqStored !== undefined) {
      return reqStored;
    }
  }

  throw new Error("No request-scoped logger found on the provided context.");
}

export function hasRequestLogger(context: object): boolean {
  if (requestLoggerStore.has(context)) {
    return true;
  }
  if (isRecord(context) && "logger" in context && context["logger"] !== undefined) {
    return true;
  }
  if (
    isRecord(context) &&
    "request" in context &&
    typeof context["request"] === "object" &&
    context["request"] !== null
  ) {
    return requestLoggerStore.has(context["request"]);
  }
  return false;
}

export function requestLogger<
  TContext extends { readonly request: HttpRequest } = { readonly request: HttpRequest },
>(options: RequestLoggerOptions = {}): HttpMiddleware<TContext> {
  const rootLogger = options.logger ?? createLogger();
  const headerName = (options.headerName ?? "x-request-id").toLowerCase();
  const includeHeaders = options.includeResponseHeaders ?? true;

  return async (context: TContext, next: () => Promise<HttpResponse>): Promise<HttpResponse> => {
    const request = context.request;

    if (loggedRequests.has(request)) {
      return next();
    }

    const requestId = resolveRequestId(request, headerName, options.generateRequestId);

    let traceId: string | undefined;
    let spanId: string | undefined;

    if (isRecord(context) && "trace" in context && isRecord(context["trace"])) {
      traceId =
        typeof context["trace"]["traceId"] === "string" ? context["trace"]["traceId"] : undefined;
      spanId =
        typeof context["trace"]["spanId"] === "string" ? context["trace"]["spanId"] : undefined;
    }
    if (
      traceId === undefined &&
      isRecord(request) &&
      "trace" in request &&
      isRecord(request["trace"])
    ) {
      traceId =
        typeof request["trace"]["traceId"] === "string" ? request["trace"]["traceId"] : undefined;
      spanId =
        typeof request["trace"]["spanId"] === "string" ? request["trace"]["spanId"] : undefined;
    }
    if (traceId === undefined) {
      const traceparent = request.headers["traceparent"];
      if (typeof traceparent === "string" && traceparent.startsWith("00-")) {
        const parts = traceparent.split("-");
        if (parts.length >= 4 && parts[1]?.length === 32 && parts[2]?.length === 16) {
          traceId = parts[1];
          spanId = parts[2];
        }
      }
    }

    const childLogger = rootLogger.child({
      reqId: requestId,
      ...(traceId !== undefined ? { traceId } : {}),
      ...(spanId !== undefined ? { spanId } : {}),
    });

    setRequestLogger(context, childLogger);
    setRequestLogger(request, childLogger);

    const startTime = performance.now();
    let response: HttpResponse;

    try {
      response = await next();
    } catch (cause) {
      if (!loggedRequests.has(request)) {
        loggedRequests.add(request);
        const durationMs = Math.round((performance.now() - startTime) * 100) / 100;
        const level = options.customLogLevel?.(context, durationMs, cause) ?? "error";
        const message =
          options.customErrorMessage?.(context, cause, durationMs) ?? "HTTP request failed";
        const customProps = options.customProps?.(context, cause) ?? {};

        if (level !== "silent") {
          childLogger[level](
            {
              durationMs,
              err: cause,
              req: {
                id: requestId,
                method: request.method,
                ...(spanId !== undefined ? { spanId } : {}),
                ...(traceId !== undefined ? { traceId } : {}),
                url: request.url,
              },
              ...customProps,
            },
            message,
          );
        }
      }
      throw cause;
    }

    if (!loggedRequests.has(request)) {
      loggedRequests.add(request);
      const durationMs = Math.round((performance.now() - startTime) * 100) / 100;
      const level =
        options.customLogLevel?.(context, durationMs) ?? defaultLogLevel(response.statusCode);
      const message =
        options.customSuccessMessage?.(context, durationMs) ?? "HTTP request completed";
      const customProps = options.customProps?.(context) ?? {};

      if (level !== "silent") {
        childLogger[level](
          {
            durationMs,
            req: {
              id: requestId,
              method: request.method,
              ...(spanId !== undefined ? { spanId } : {}),
              ...(traceId !== undefined ? { traceId } : {}),
              url: request.url,
            },
            res: {
              statusCode: response.statusCode,
            },
            ...customProps,
          },
          message,
        );
      }
    }

    if (!includeHeaders) {
      return response;
    }

    const existingHeader = response.headers?.[headerName];
    if (existingHeader !== undefined) {
      return response;
    }

    const responseHeaders = Object.freeze({
      ...(response.headers ?? {}),
      [headerName]: requestId,
    });

    return Object.freeze({
      ...response,
      headers: responseHeaders,
    });
  };
}
