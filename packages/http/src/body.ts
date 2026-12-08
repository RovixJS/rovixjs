import {
  BadRequestError,
  HttpError,
  PayloadTooLargeError,
  RequestTimeoutError,
  UnsupportedMediaTypeError,
} from "./errors.js";
import {
  isJsonMediaType,
  isMultipartMediaType,
  isTextMediaType,
  isUrlEncodedMediaType,
  parseMediaType,
} from "./media-type.js";
import {
  DEFAULT_MAX_FIELDS,
  DEFAULT_MAX_FIELDS_SIZE,
  DEFAULT_MAX_FILE_SIZE,
  DEFAULT_MAX_FILES,
  DEFAULT_MAX_MULTIPART_BYTES,
  parseMultipartBuffer,
  validateMultipartBoundary,
  type MultipartData,
  type MultipartOptions,
} from "./multipart.js";

import type { HttpMiddleware, HttpRequest, HttpRequestHeaderValue } from "./index.js";

export interface BodyReaderOptions {
  readonly maxBytes?: number | undefined;
}

export interface JsonBodyOptions extends BodyReaderOptions {
  readonly allowEmpty?: boolean | undefined;
  readonly strictMediaType?: boolean | undefined;
}

export interface TextBodyOptions extends BodyReaderOptions {
  readonly encoding?: BufferEncoding | undefined;
}

export interface UrlEncodedBodyOptions extends BodyReaderOptions {
  readonly maxKeys?: number | undefined;
}

export interface MultipartBodyOptions extends BodyReaderOptions, MultipartOptions {}

export interface ParseBodyOptions extends BodyReaderOptions {
  readonly allowEmpty?: boolean | undefined;
  readonly allowMissingContentType?: boolean | undefined;
  readonly defaultEncoding?: BufferEncoding | undefined;
  readonly maxFields?: number | undefined;
  readonly maxFieldsSize?: number | undefined;
  readonly maxFileSize?: number | undefined;
  readonly maxFiles?: number | undefined;
}

export interface BodyParserOptions extends ParseBodyOptions {
  readonly limit?: number | undefined;
}

export const DEFAULT_MAX_BODY_BYTES = 1_048_576; // 1 MB

export function getHeaderString(value: HttpRequestHeaderValue): string | undefined {
  if (typeof value === "string") {
    return value;
  }
  if (Array.isArray(value) && value.length > 0) {
    const first: unknown = value[0];
    return typeof first === "string" ? first : undefined;
  }
  return undefined;
}

interface RequestBodyCache {
  buffer?: Buffer | undefined;
  bufferPromise?: Promise<Buffer> | undefined;
  parsed?: unknown;
  parsedPromise?: Promise<unknown> | undefined;
  parsedType?: string | undefined;
}

const requestCacheMap = new WeakMap<HttpRequest, RequestBodyCache>();

function getOrCreateCache(request: HttpRequest): RequestBodyCache {
  let cache = requestCacheMap.get(request);
  if (cache === undefined) {
    cache = {};
    requestCacheMap.set(request, cache);
  }
  return cache;
}

export function getCachedBody(request: HttpRequest): unknown {
  return requestCacheMap.get(request)?.parsed;
}

export function setCachedBody(request: HttpRequest, body: unknown, type?: string): void {
  const cache = getOrCreateCache(request);
  cache.parsed = body;
  if (type !== undefined) {
    cache.parsedType = type;
  }
}

export async function readBodyBuffer(
  request: HttpRequest,
  options: BodyReaderOptions = {},
): Promise<Buffer> {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BODY_BYTES;
  const cache = getOrCreateCache(request);

  if (cache.buffer !== undefined) {
    if (cache.buffer.byteLength > maxBytes) {
      throw new PayloadTooLargeError(
        `Request body exceeded maximum size of ${String(maxBytes)} bytes.`,
        { code: "ROVIX_BODY_TOO_LARGE" },
      );
    }
    return cache.buffer;
  }

  if (cache.bufferPromise !== undefined) {
    const buffer = await cache.bufferPromise;
    if (buffer.byteLength > maxBytes) {
      throw new PayloadTooLargeError(
        `Request body exceeded maximum size of ${String(maxBytes)} bytes.`,
        { code: "ROVIX_BODY_TOO_LARGE" },
      );
    }
    return buffer;
  }

  // Fast-fail check on Content-Length header
  const rawContentLength = request.headers["content-length"];
  if (Array.isArray(rawContentLength)) {
    throw new BadRequestError("Duplicate Content-Length headers are not allowed.", {
      code: "ROVIX_INVALID_CONTENT_LENGTH",
    });
  }
  if (typeof rawContentLength === "string") {
    const trimmedLength = rawContentLength.trim();
    if (!/^\d+$/.test(trimmedLength)) {
      throw new BadRequestError("Invalid Content-Length header.", {
        code: "ROVIX_INVALID_CONTENT_LENGTH",
      });
    }
    const length = Number(trimmedLength);
    if (!Number.isSafeInteger(length) || length > maxBytes) {
      throw new PayloadTooLargeError(
        `Request body exceeded maximum size of ${String(maxBytes)} bytes.`,
        { code: "ROVIX_BODY_TOO_LARGE" },
      );
    }
  }

  if (request.signal.aborted) {
    throw new RequestTimeoutError("Request was aborted while reading body.", {
      code: "ROVIX_REQUEST_ABORTED",
    });
  }

  const readPromise = (async (): Promise<Buffer> => {
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;

    try {
      for await (const chunk of request.body) {
        if (request.signal.aborted) {
          throw new RequestTimeoutError("Request was aborted while reading body.", {
            code: "ROVIX_REQUEST_ABORTED",
          });
        }
        totalBytes += chunk.byteLength;
        if (totalBytes > maxBytes) {
          throw new PayloadTooLargeError(
            `Request body exceeded maximum size of ${String(maxBytes)} bytes.`,
            { code: "ROVIX_BODY_TOO_LARGE" },
          );
        }
        chunks.push(chunk);
      }

      const buffer = Buffer.concat(chunks);
      cache.buffer = buffer;
      return buffer;
    } finally {
      cache.bufferPromise = undefined;
    }
  })();

  cache.bufferPromise = readPromise;
  return readPromise;
}

const SUPPORTED_ENCODINGS = new Set<string>([
  "utf8",
  "utf-8",
  "ascii",
  "us-ascii",
  "latin1",
  "iso-8859-1",
  "binary",
  "utf16le",
  "utf-16le",
  "ucs2",
  "ucs-2",
  "base64",
  "hex",
]);

function normalizeBufferEncoding(encoding: string): BufferEncoding {
  const lower = encoding.trim().toLowerCase();
  switch (lower) {
    case "utf-8":
    case "utf8":
      return "utf8";
    case "us-ascii":
    case "ascii":
      return "ascii";
    case "iso-8859-1":
    case "latin1":
    case "binary":
      return "latin1";
    case "utf-16le":
    case "utf16le":
    case "ucs-2":
    case "ucs2":
      return "utf16le";
    case "base64":
      return "base64";
    case "hex":
      return "hex";
    default:
      throw new BadRequestError(`Unsupported character encoding: ${encoding}`, {
        code: "ROVIX_UNSUPPORTED_ENCODING",
      });
  }
}

export async function readTextBody(
  request: HttpRequest,
  options: TextBodyOptions = {},
): Promise<string> {
  const buffer = await readBodyBuffer(request, options);
  if (buffer.length === 0) {
    return "";
  }

  let encoding: BufferEncoding = "utf8";
  if (options.encoding !== undefined) {
    if (!SUPPORTED_ENCODINGS.has(options.encoding.toLowerCase())) {
      throw new BadRequestError(`Unsupported character encoding: ${options.encoding}`, {
        code: "ROVIX_UNSUPPORTED_ENCODING",
      });
    }
    encoding = normalizeBufferEncoding(options.encoding);
  } else {
    const parsed = parseMediaType(getHeaderString(request.headers["content-type"]));
    const charset = parsed?.parameters["charset"];
    if (charset !== undefined && charset.length > 0) {
      encoding = normalizeBufferEncoding(charset);
    }
  }

  return buffer.toString(encoding);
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
  options: JsonBodyOptions = {},
): Promise<T> {
  const cache = getOrCreateCache(request);
  if (cache.parsed !== undefined && cache.parsedType === "json") {
    return cache.parsed as T;
  }
  if (cache.parsedPromise !== undefined && cache.parsedType === "json") {
    return (await cache.parsedPromise) as T;
  }

  cache.parsedType = "json";
  const jsonPromise = (async (): Promise<T> => {
    if (options.strictMediaType === true) {
      const rawHeader = getHeaderString(request.headers["content-type"]);
      const parsed = parseMediaType(rawHeader);
      if (parsed === undefined || !isJsonMediaType(parsed.essence)) {
        throw new UnsupportedMediaTypeError(
          `Expected a JSON media type but received "${rawHeader ?? "none"}".`,
          { code: "ROVIX_UNSUPPORTED_MEDIA_TYPE" },
        );
      }
    }

    const text = await readTextBody(request, options);
    if (text.trim().length === 0) {
      if (options.allowEmpty === true) {
        return undefined as T;
      }
      throw new BadRequestError("Request body is empty.", {
        code: "ROVIX_BODY_EMPTY",
      });
    }

    try {
      const parsed: unknown = JSON.parse(text);
      const sanitized = sanitizePrototypePollution(parsed) as T;
      cache.parsed = sanitized;
      return sanitized;
    } catch (cause) {
      if (cause instanceof HttpError) {
        throw cause;
      }
      throw new BadRequestError("Invalid JSON in request body.", {
        cause,
        code: "ROVIX_INVALID_JSON",
      });
    } finally {
      cache.parsedPromise = undefined;
    }
  })();

  cache.parsedPromise = jsonPromise;
  return jsonPromise;
}

export async function readUrlEncodedBody<T = Readonly<Record<string, string | readonly string[]>>>(
  request: HttpRequest,
  options: UrlEncodedBodyOptions = {},
): Promise<T> {
  const cache = getOrCreateCache(request);
  if (cache.parsed !== undefined && cache.parsedType === "urlencoded") {
    return cache.parsed as T;
  }

  const text = await readTextBody(request, options);
  if (text.trim().length === 0) {
    const clean = Object.freeze(Object.create(null) as Record<string, string | readonly string[]>);
    setCachedBody(request, clean, "urlencoded");
    return clean as T;
  }

  const result = Object.create(null) as Record<string, string | string[]>;
  const pairs = text.split("&");
  const maxKeys = options.maxKeys ?? 1000;

  if (pairs.length > maxKeys) {
    throw new BadRequestError(`Exceeded maximum number of URL-encoded keys (${String(maxKeys)}).`, {
      code: "ROVIX_URLENCODED_MAX_KEYS_EXCEEDED",
    });
  }

  for (const pair of pairs) {
    if (pair.length === 0) {
      continue;
    }

    const eqIndex = pair.indexOf("=");
    let rawKey: string;
    let rawVal: string;

    if (eqIndex === -1) {
      rawKey = pair;
      rawVal = "";
    } else {
      rawKey = pair.slice(0, eqIndex);
      rawVal = pair.slice(eqIndex + 1);
    }

    const plusKey = rawKey.replace(/\+/g, " ");
    const plusVal = rawVal.replace(/\+/g, " ");

    let key: string;
    let val: string;

    try {
      key = decodeURIComponent(plusKey);
    } catch (cause) {
      throw new BadRequestError(
        "Malformed URL-encoded request body: invalid percent-encoding in key.",
        {
          cause,
          code: "ROVIX_MALFORMED_URLENCODED",
        },
      );
    }

    try {
      val = decodeURIComponent(plusVal);
    } catch (cause) {
      throw new BadRequestError(
        "Malformed URL-encoded request body: invalid percent-encoding in value.",
        {
          cause,
          code: "ROVIX_MALFORMED_URLENCODED",
        },
      );
    }

    if (key.length === 0 || key === "__proto__" || key === "constructor" || key === "prototype") {
      continue;
    }

    const existing = result[key];
    if (existing === undefined) {
      result[key] = val;
    } else if (Array.isArray(existing)) {
      existing.push(val);
    } else {
      result[key] = [existing, val];
    }
  }

  for (const key of Object.keys(result)) {
    const val = result[key];
    if (Array.isArray(val)) {
      Object.freeze(val);
    }
  }

  const frozen = Object.freeze(result as Record<string, string | readonly string[]>);
  setCachedBody(request, frozen, "urlencoded");
  return frozen as T;
}

export async function readMultipartBody(
  request: HttpRequest,
  options: MultipartBodyOptions = {},
): Promise<MultipartData> {
  const cache = getOrCreateCache(request);
  if (cache.parsed !== undefined && cache.parsedType === "multipart") {
    return cache.parsed as MultipartData;
  }

  const rawHeader = getHeaderString(request.headers["content-type"]);
  const parsed = parseMediaType(rawHeader);
  if (parsed === undefined || !isMultipartMediaType(parsed.essence)) {
    throw new UnsupportedMediaTypeError(
      `Expected a multipart media type but received "${rawHeader ?? "none"}".`,
      { code: "ROVIX_UNSUPPORTED_MEDIA_TYPE" },
    );
  }

  const boundary = validateMultipartBoundary(parsed.parameters["boundary"]);
  const maxTotalBytes = options.maxTotalBytes ?? options.maxBytes ?? DEFAULT_MAX_MULTIPART_BYTES;
  const buffer = await readBodyBuffer(request, { maxBytes: maxTotalBytes });

  const data = parseMultipartBuffer(buffer, boundary, {
    maxFields: options.maxFields ?? DEFAULT_MAX_FIELDS,
    maxFieldsSize: options.maxFieldsSize ?? DEFAULT_MAX_FIELDS_SIZE,
    maxFileSize: options.maxFileSize ?? DEFAULT_MAX_FILE_SIZE,
    maxFiles: options.maxFiles ?? DEFAULT_MAX_FILES,
    maxTotalBytes,
  });

  setCachedBody(request, data, "multipart");
  return data;
}

export async function parseRequestBody<T = unknown>(
  request: HttpRequest,
  options: ParseBodyOptions = {},
): Promise<T> {
  const cache = getOrCreateCache(request);
  if (cache.parsed !== undefined) {
    return cache.parsed as T;
  }

  const contentType = getHeaderString(request.headers["content-type"]);
  const mediaType = parseMediaType(contentType);

  if (mediaType === undefined) {
    const contentLength = getHeaderString(request.headers["content-length"]);
    if (contentLength === "0") {
      return undefined as T;
    }

    const method = request.method.toUpperCase();
    if (method === "GET" || method === "HEAD") {
      return undefined as T;
    }

    if (options.allowMissingContentType === true) {
      try {
        return await readJsonBody<T>(request, { ...options, allowEmpty: true });
      } catch {
        return (await readTextBody(request, options)) as T;
      }
    }

    throw new UnsupportedMediaTypeError("Missing Content-Type header.", {
      code: "ROVIX_MISSING_CONTENT_TYPE",
    });
  }

  if (isJsonMediaType(mediaType.essence)) {
    return readJsonBody<T>(request, options);
  }

  if (isUrlEncodedMediaType(mediaType.essence)) {
    return readUrlEncodedBody<T>(request, options);
  }

  if (isTextMediaType(mediaType.essence)) {
    const charset = mediaType.parameters["charset"];
    return readTextBody(request, {
      ...options,
      encoding: charset as BufferEncoding | undefined,
    }) as T;
  }

  if (isMultipartMediaType(mediaType.essence)) {
    return readMultipartBody(request, options) as T;
  }

  throw new UnsupportedMediaTypeError(`Unsupported media type "${mediaType.essence}".`, {
    code: "ROVIX_UNSUPPORTED_MEDIA_TYPE",
  });
}

export function createBodyParserMiddleware<
  TContext extends {
    body?: unknown;
    readonly method?: string;
    readonly request: HttpRequest;
  } = {
    body?: unknown;
    readonly method?: string;
    readonly request: HttpRequest;
  },
>(options?: BodyParserOptions): HttpMiddleware<TContext> {
  const opts: ParseBodyOptions = {
    ...options,
    maxBytes: options?.limit ?? options?.maxBytes,
  };

  return async (context, next) => {
    const method = (context.method ?? context.request.method).toUpperCase();
    const headers = context.request.headers;
    const hasBody =
      headers["content-length"] !== undefined ||
      headers["transfer-encoding"] !== undefined ||
      headers["content-type"] !== undefined;

    if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS" && hasBody) {
      const parsed = await parseRequestBody(context.request, opts);
      context.body = parsed;
    }

    return next();
  };
}

export const bodyParser = createBodyParserMiddleware;
