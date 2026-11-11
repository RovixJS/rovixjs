import {
  BadRequestError,
  PayloadTooLargeError,
  RequestTimeoutError,
  type HttpMiddleware,
  type HttpRequest,
} from "@rovixjs-internal/http";

export interface ReadBodyOptions {
  readonly maxBytes?: number | undefined;
}

export const defaultMaxBodyBytes = 1_048_576; // 1 MB

export async function readBody(
  request: HttpRequest,
  options: ReadBodyOptions = {},
): Promise<Buffer> {
  const maxBytes = options.maxBytes ?? defaultMaxBodyBytes;
  const contentLength = request.headers["content-length"];

  if (typeof contentLength === "string") {
    const length = Number(contentLength);
    if (Number.isFinite(length) && length > maxBytes) {
      throw new PayloadTooLargeError(
        `Request body exceeded maximum size of ${String(maxBytes)} bytes.`,
        { code: "ROVIX_BODY_TOO_LARGE" },
      );
    }
  }

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  for await (const chunk of request.body) {
    totalBytes += chunk.byteLength;
    if (totalBytes > maxBytes) {
      throw new PayloadTooLargeError(
        `Request body exceeded maximum size of ${String(maxBytes)} bytes.`,
        { code: "ROVIX_BODY_TOO_LARGE" },
      );
    }
    chunks.push(chunk);
  }

  return Buffer.concat(chunks);
}

export async function readTextBody(
  request: HttpRequest,
  options: ReadBodyOptions & { readonly encoding?: BufferEncoding | undefined } = {},
): Promise<string> {
  const buffer = await readBody(request, options);
  return buffer.toString(options.encoding ?? "utf8");
}

function sanitizePrototypePollution(value: unknown): unknown {
  if (typeof value !== "object" || value === null) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(sanitizePrototypePollution);
  }
  const clean = Object.create(null) as Record<string, unknown>;
  for (const [key, val] of Object.entries(value)) {
    if (key !== "__proto__" && key !== "constructor" && key !== "prototype") {
      clean[key] = sanitizePrototypePollution(val);
    }
  }
  return clean;
}

export async function readJsonBody<T = unknown>(
  request: HttpRequest,
  options: ReadBodyOptions = {},
): Promise<T> {
  const text = await readTextBody(request, options);
  if (text.trim().length === 0) {
    throw new BadRequestError("Request body is empty.", {
      code: "ROVIX_BODY_EMPTY",
    });
  }

  try {
    const parsed: unknown = JSON.parse(text);
    return sanitizePrototypePollution(parsed) as T;
  } catch (cause) {
    if (cause instanceof BadRequestError) {
      throw cause;
    }
    throw new BadRequestError("Invalid JSON in request body.", {
      cause,
      code: "ROVIX_INVALID_JSON",
    });
  }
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
