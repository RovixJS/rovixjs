import {
  DEFAULT_MAX_BODY_BYTES,
  readBodyBuffer as readBodyBufferHttp,
  readJsonBody as readJsonBodyHttp,
  readTextBody as readTextBodyHttp,
  RequestTimeoutError,
  type HttpMiddleware,
  type HttpRequest,
} from "@rovixjs-internal/http";

export interface ReadBodyOptions {
  readonly maxBytes?: number | undefined;
}

export const defaultMaxBodyBytes = DEFAULT_MAX_BODY_BYTES;

export async function readBody(
  request: HttpRequest,
  options: ReadBodyOptions = {},
): Promise<Buffer> {
  return readBodyBufferHttp(request, options);
}

export async function readTextBody(
  request: HttpRequest,
  options: ReadBodyOptions & { readonly encoding?: BufferEncoding | undefined } = {},
): Promise<string> {
  return readTextBodyHttp(request, options);
}

export async function readJsonBody<T = unknown>(
  request: HttpRequest,
  options: ReadBodyOptions = {},
): Promise<T> {
  return readJsonBodyHttp<T>(request, options);
}

export function requestTimeout<TContext>(timeoutMs: number): HttpMiddleware<TContext> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new TypeError("Timeout must be a positive number of milliseconds.");
  }

  return async (_context, next) => {
    let timer: NodeJS.Timeout | undefined;

    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(
          new RequestTimeoutError(`Request exceeded timeout of ${String(timeoutMs)}ms.`, {
            code: "ROVIX_REQUEST_TIMEOUT",
          }),
        );
      }, timeoutMs);
      if (typeof timer.unref === "function") {
        timer.unref();
      }
    });

    try {
      return await Promise.race([next(), timeoutPromise]);
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
    }
  };
}
