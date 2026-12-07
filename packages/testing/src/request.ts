import {
  createHttpErrorHandler,
  type HttpErrorHandler,
  type HttpHandler,
  type HttpRequest,
  type HttpRequestHeaderValue,
  type HttpResponse,
  type HttpResponseHeaderValue,
  type ProblemDetails,
} from "@rovixjs/http";

import { TestHarnessError } from "./errors.js";

import type { NodeHttpRequest } from "@rovixjs/node";

/**
 * Supported raw body inputs for {@link createTestRequest}.
 */
export type TestRequestBody = string | Uint8Array | AsyncIterable<Uint8Array>;

/**
 * Query parameter input record accepted by {@link createTestRequest}.
 */
export type TestQueryInput =
  | URLSearchParams
  | Readonly<Record<string, string | number | boolean | readonly (string | number | boolean)[]>>;

/**
 * Form payload input accepted by {@link createTestRequest}.
 */
export type TestFormInput = URLSearchParams | Readonly<Record<string, string | readonly string[]>>;

/**
 * Options for constructing an isolated, transport-compatible {@link NodeHttpRequest}.
 */
export interface TestRequestOptions {
  readonly body?: TestRequestBody | undefined;
  readonly chunkSize?: number | undefined;
  readonly form?: TestFormInput | undefined;
  readonly headers?: Readonly<Record<string, HttpRequestHeaderValue>> | undefined;
  readonly json?: unknown;
  readonly method?: string | undefined;
  readonly query?: TestQueryInput | undefined;
  readonly remoteAddress?: string | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly text?: string | undefined;
  readonly url?: string | undefined;
}

/**
 * Ergonomic response wrapper returned by {@link injectRequest} and {@link TestClient}.
 */
export interface TestResponse {
  readonly headers: Readonly<Record<string, HttpResponseHeaderValue>>;
  readonly raw: HttpResponse;
  readonly rawBody: string | Uint8Array | undefined;
  readonly status: number;
  readonly statusCode: number;
  readonly stream?: AsyncIterable<string | Uint8Array> | undefined;

  bytes(): Uint8Array;
  header(name: string): HttpResponseHeaderValue | undefined;
  headerText(name: string): string | undefined;
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
  json<T = unknown>(): T;
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
  problem<T extends ProblemDetails = ProblemDetails>(): T;
  text(): string;
}

/**
 * Target accepted by {@link injectRequest}: either a raw {@link HttpHandler}
 * or an object exposing a `.handle(request)` method (such as `HttpRouter` or `NodeHttpApplication`).
 */
export type RequestInjectionTarget<TRequest extends HttpRequest = NodeHttpRequest> =
  HttpHandler<TRequest> | { readonly handle: HttpHandler<TRequest> };

/**
 * Options for {@link injectRequest}.
 */
export interface InjectRequestOptions extends TestRequestOptions {
  readonly catchErrors?: boolean | undefined;
  readonly environment?: "development" | "production" | "test" | undefined;
  readonly errorHandler?: HttpErrorHandler<NodeHttpRequest> | undefined;
}

const emptyBody: AsyncIterable<Uint8Array> = Object.freeze({
  async *[Symbol.asyncIterator]() {
    // Empty body stream
  },
});

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function isAsyncIterable(value: unknown): value is AsyncIterable<Uint8Array> {
  return (
    typeof value === "object" &&
    value !== null &&
    Symbol.asyncIterator in value &&
    typeof (value as { [Symbol.asyncIterator]?: unknown })[Symbol.asyncIterator] === "function"
  );
}

function createByteStream(
  bytes: Uint8Array,
  chunkSize: number | undefined,
  signal: AbortSignal,
): AsyncIterable<Uint8Array> {
  if (bytes.byteLength === 0) {
    return emptyBody;
  }

  return Object.freeze({
    [Symbol.asyncIterator](): AsyncIterator<Uint8Array> {
      let offset = 0;

      return {
        next(): Promise<IteratorResult<Uint8Array>> {
          if (signal.aborted) {
            return Promise.reject(
              new TestHarnessError("ROVIX_TESTING_REQUEST_ABORTED", "Request stream was aborted."),
            );
          }

          if (offset >= bytes.byteLength) {
            return Promise.resolve({ done: true, value: undefined });
          }

          const step = chunkSize === undefined ? bytes.byteLength : chunkSize;
          const nextOffset = Math.min(offset + step, bytes.byteLength);
          const chunk = bytes.subarray(offset, nextOffset);
          offset = nextOffset;
          return Promise.resolve({ done: false, value: chunk });
        },
      };
    },
  });
}

function normalizeRequestHeaders(
  input: Readonly<Record<string, HttpRequestHeaderValue>> | undefined,
  defaultContentType: string | undefined,
): Readonly<Record<string, HttpRequestHeaderValue>> {
  const result = Object.create(null) as Record<string, HttpRequestHeaderValue>;
  let hasContentType = false;

  if (input !== undefined) {
    for (const [rawKey, val] of Object.entries(input)) {
      if (val === undefined) {
        continue;
      }

      if (typeof val === "string" && (val.includes("\r") || val.includes("\n"))) {
        throw new TestHarnessError(
          "ROVIX_TESTING_INVALID_HEADER",
          `Request header "${rawKey}" must not contain CR or LF characters.`,
        );
      }

      if (Array.isArray(val)) {
        for (const item of val) {
          if (typeof item === "string" && (item.includes("\r") || item.includes("\n"))) {
            throw new TestHarnessError(
              "ROVIX_TESTING_INVALID_HEADER",
              `Request header "${rawKey}" item must not contain CR or LF characters.`,
            );
          }
        }
      }

      const key = rawKey.toLowerCase();
      if (key === "content-type") {
        hasContentType = true;
      }
      result[key] = typeof val === "string" ? val : Object.freeze([...val]);
    }
  }

  if (!hasContentType && defaultContentType !== undefined) {
    result["content-type"] = defaultContentType;
  }

  return Object.freeze(result);
}

function normalizeResponseHeaders(
  input: Readonly<Record<string, HttpResponseHeaderValue>> | undefined,
): Readonly<Record<string, HttpResponseHeaderValue>> {
  const result = Object.create(null) as Record<string, HttpResponseHeaderValue>;

  if (input !== undefined) {
    for (const [rawKey, val] of Object.entries(input)) {
      result[rawKey.toLowerCase()] =
        typeof val === "string" || typeof val === "number" ? val : Object.freeze([...val]);
    }
  }

  return Object.freeze(result);
}

function appendQuery(baseUrl: string, query: TestQueryInput | undefined): string {
  if (query === undefined) {
    return baseUrl;
  }

  const params =
    query instanceof URLSearchParams ? new URLSearchParams(query) : new URLSearchParams();

  if (!(query instanceof URLSearchParams)) {
    for (const [key, value] of Object.entries(query)) {
      if (Array.isArray(value)) {
        for (const item of value) {
          params.append(key, String(item));
        }
      } else {
        params.append(key, String(value));
      }
    }
  }

  const serialized = params.toString();
  if (serialized.length === 0) {
    return baseUrl;
  }

  const separator = baseUrl.includes("?") ? "&" : "?";
  return `${baseUrl}${separator}${serialized}`;
}

function encodeFormBody(form: TestFormInput): string {
  if (form instanceof URLSearchParams) {
    return form.toString();
  }

  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(form)) {
    if (typeof value === "string") {
      params.append(key, value);
    } else {
      for (const item of value) {
        params.append(key, item);
      }
    }
  }
  return params.toString();
}

/**
 * Construct an immutable, transport-compatible {@link NodeHttpRequest} suitable
 * for socket-free request injection against routers, handlers, and test applications.
 */
export function createTestRequest(options: TestRequestOptions = {}): NodeHttpRequest {
  const bodyKindsCount =
    (options.json !== undefined ? 1 : 0) +
    (options.form !== undefined ? 1 : 0) +
    (options.text !== undefined ? 1 : 0) +
    (options.body !== undefined ? 1 : 0);

  if (bodyKindsCount > 1) {
    throw new TestHarnessError(
      "ROVIX_TESTING_INVALID_REQUEST",
      "Specify at most one of `json`, `form`, `text`, or `body` in TestRequestOptions.",
    );
  }

  if (
    options.chunkSize !== undefined &&
    (!Number.isInteger(options.chunkSize) || options.chunkSize <= 0)
  ) {
    throw new TestHarnessError(
      "ROVIX_TESTING_INVALID_REQUEST",
      "Option `chunkSize` must be a positive integer.",
    );
  }

  const method = (options.method ?? "GET").toUpperCase();
  const url = appendQuery(options.url ?? "/", options.query);
  const signal = options.signal ?? new AbortController().signal;

  let bodyStream: AsyncIterable<Uint8Array> = emptyBody;
  let defaultContentType: string | undefined;

  if (options.json !== undefined) {
    const serialized = JSON.stringify(options.json);
    if (typeof serialized !== "string") {
      throw new TestHarnessError(
        "ROVIX_TESTING_INVALID_REQUEST",
        "Option `json` must be JSON-serializable.",
      );
    }
    bodyStream = createByteStream(textEncoder.encode(serialized), options.chunkSize, signal);
    defaultContentType = "application/json; charset=utf-8";
  } else if (options.form !== undefined) {
    const serialized = encodeFormBody(options.form);
    bodyStream = createByteStream(textEncoder.encode(serialized), options.chunkSize, signal);
    defaultContentType = "application/x-www-form-urlencoded; charset=utf-8";
  } else if (options.text !== undefined) {
    bodyStream = createByteStream(textEncoder.encode(options.text), options.chunkSize, signal);
    defaultContentType = "text/plain; charset=utf-8";
  } else if (options.body !== undefined) {
    if (typeof options.body === "string") {
      bodyStream = createByteStream(textEncoder.encode(options.body), options.chunkSize, signal);
      defaultContentType = "text/plain; charset=utf-8";
    } else if (options.body instanceof Uint8Array) {
      bodyStream = createByteStream(options.body, options.chunkSize, signal);
    } else if (isAsyncIterable(options.body)) {
      bodyStream = options.body;
    } else {
      throw new TestHarnessError(
        "ROVIX_TESTING_INVALID_REQUEST",
        "Option `body` must be a string, Uint8Array, or AsyncIterable<Uint8Array>.",
      );
    }
  }

  const headers = normalizeRequestHeaders(options.headers, defaultContentType);
  const remoteAddress = options.remoteAddress ?? "127.0.0.1";
  const raw = Object.freeze({
    headers,
    method,
    socket: Object.freeze({ remoteAddress }),
    url,
  }) as unknown as NodeHttpRequest["raw"];

  return Object.freeze({
    body: bodyStream,
    headers,
    method,
    raw,
    signal,
    url,
  });
}

/**
 * Wrap a framework {@link HttpResponse} in a {@link TestResponse} with ergonomic body/header helpers.
 */
export function createTestResponse(response: HttpResponse): TestResponse {
  const headers = normalizeResponseHeaders(response.headers);
  const rawBody = response.body;

  const readText = (): string => {
    if (rawBody === undefined) {
      return "";
    }
    if (typeof rawBody === "string") {
      return rawBody;
    }
    return textDecoder.decode(rawBody);
  };

  const readBytes = (): Uint8Array => {
    if (rawBody === undefined) {
      return new Uint8Array(0);
    }
    if (typeof rawBody === "string") {
      return textEncoder.encode(rawBody);
    }
    return rawBody;
  };

  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
  const parseJson = <T = unknown>(): T => {
    const content = readText();
    if (content.length === 0) {
      throw new TestHarnessError(
        "ROVIX_TESTING_INVALID_JSON_RESPONSE",
        `Expected JSON response body (status ${String(response.statusCode)}), but body was empty.`,
      );
    }

    try {
      return JSON.parse(content) as T;
    } catch (cause) {
      const preview = content.length > 200 ? `${content.slice(0, 200)}...` : content;
      throw new TestHarnessError(
        "ROVIX_TESTING_INVALID_JSON_RESPONSE",
        `Failed to parse JSON response body (status ${String(response.statusCode)}): ${preview}`,
        cause,
      );
    }
  };

  const wrapped: TestResponse = Object.freeze({
    get headers(): Readonly<Record<string, HttpResponseHeaderValue>> {
      return headers;
    },
    get raw(): HttpResponse {
      return response;
    },
    get rawBody(): string | Uint8Array | undefined {
      return rawBody;
    },
    get status(): number {
      return response.statusCode;
    },
    get statusCode(): number {
      return response.statusCode;
    },
    get stream(): AsyncIterable<string | Uint8Array> | undefined {
      return response.stream;
    },
    bytes: readBytes,
    header(name: string): HttpResponseHeaderValue | undefined {
      return headers[name.toLowerCase()];
    },
    headerText(name: string): string | undefined {
      const value = headers[name.toLowerCase()];
      if (value === undefined) {
        return undefined;
      }
      if (Array.isArray(value)) {
        return value.map(String).join(", ");
      }
      return String(value);
    },
    json: parseJson,
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
    problem<T extends ProblemDetails = ProblemDetails>(): T {
      return parseJson<T>();
    },
    text: readText,
  });

  return wrapped;
}

/**
 * Dispatch an HTTP request directly in-memory against a handler, router, or application
 * without binding a TCP port.
 */
export async function injectRequest<TRequest extends HttpRequest = NodeHttpRequest>(
  target: RequestInjectionTarget<TRequest>,
  options: InjectRequestOptions = {},
): Promise<TestResponse> {
  const handle = typeof target === "function" ? target : target.handle;
  const request = createTestRequest(options);
  const catchErrors = options.catchErrors ?? true;
  const errorHandler =
    options.errorHandler ??
    createHttpErrorHandler<NodeHttpRequest>({
      environment: options.environment ?? "test",
    });

  let response: HttpResponse;
  try {
    response = await handle(request as unknown as TRequest);
  } catch (cause) {
    if (!catchErrors) {
      throw cause;
    }
    response = await errorHandler(cause, request);
  }

  if (request.method === "HEAD" && (response.body !== undefined || response.stream !== undefined)) {
    response = Object.freeze({
      ...(response.headers !== undefined ? { headers: response.headers } : {}),
      statusCode: response.statusCode,
    });
  }

  return createTestResponse(response);
}
