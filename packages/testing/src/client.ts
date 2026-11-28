import {
  type HttpHandler,
  type HttpRequest,
  type HttpResponse,
  type HttpResponseHeaderValue,
  type HttpServerAddress,
} from "@rovixjs-internal/http";

import { TestHarnessError } from "./errors.js";
import {
  createTestResponse,
  injectRequest,
  type InjectRequestOptions,
  type RequestInjectionTarget,
  type TestRequestOptions,
  type TestResponse,
} from "./request.js";

import type { NodeHttpRequest } from "@rovixjs-internal/node";

/**
 * Request options accepted by {@link TestClient} method helpers.
 */
export type TestClientRequestOptions = Omit<InjectRequestOptions, "method" | "url">;

/**
 * Runner-agnostic HTTP test client supporting both socket-free injection
 * and live HTTP requests against an ephemeral server address.
 */
export interface TestClient {
  delete(url: string, options?: TestClientRequestOptions): Promise<TestResponse>;
  get(url: string, options?: TestClientRequestOptions): Promise<TestResponse>;
  head(url: string, options?: TestClientRequestOptions): Promise<TestResponse>;
  options(url: string, options?: TestClientRequestOptions): Promise<TestResponse>;
  patch(url: string, options?: TestClientRequestOptions): Promise<TestResponse>;
  post(url: string, options?: TestClientRequestOptions): Promise<TestResponse>;
  put(url: string, options?: TestClientRequestOptions): Promise<TestResponse>;
  request(method: string, url: string, options?: TestClientRequestOptions): Promise<TestResponse>;
}

/**
 * Target accepted by {@link createTestClient}.
 */
export type TestClientTarget<TRequest extends HttpRequest = NodeHttpRequest> =
  | RequestInjectionTarget<TRequest>
  | {
      readonly address?: HttpServerAddress | undefined;
      readonly handle: HttpHandler<TRequest>;
    };

/**
 * Options for {@link createTestClient}.
 */
export interface CreateTestClientOptions {
  readonly baseUrl?: string | undefined;
  readonly catchErrors?: boolean | undefined;
  readonly defaultHeaders?: Readonly<Record<string, string | readonly string[]>> | undefined;
  readonly environment?: "development" | "production" | "test" | undefined;
  readonly mode?: "auto" | "http" | "inject" | undefined;
}

function mergeDefaultHeaders(
  defaultHeaders: Readonly<Record<string, string | readonly string[]>> | undefined,
  requestHeaders: TestRequestOptions["headers"],
): Readonly<Record<string, string | readonly string[]>> | undefined {
  if (defaultHeaders === undefined && requestHeaders === undefined) {
    return undefined;
  }

  const merged = Object.create(null) as Record<string, string | readonly string[]>;

  if (defaultHeaders !== undefined) {
    for (const [key, value] of Object.entries(defaultHeaders)) {
      merged[key.toLowerCase()] = value;
    }
  }

  if (requestHeaders !== undefined) {
    for (const [key, value] of Object.entries(requestHeaders)) {
      if (value !== undefined) {
        merged[key.toLowerCase()] = value;
      }
    }
  }

  return merged;
}

function buildFetchInit(
  method: string,
  options: TestClientRequestOptions,
  defaultHeaders: Readonly<Record<string, string | readonly string[]>> | undefined,
): { readonly init: RequestInit; readonly querySuffix: string } {
  const headers = new Headers();
  const merged = mergeDefaultHeaders(defaultHeaders, options.headers);

  if (merged !== undefined) {
    for (const [key, value] of Object.entries(merged)) {
      if (typeof value === "string") {
        headers.set(key, value);
      } else {
        for (const item of value) {
          headers.append(key, item);
        }
      }
    }
  }

  let body: RequestInit["body"] | undefined;

  if (options.json !== undefined) {
    body = JSON.stringify(options.json);
    if (!headers.has("content-type")) {
      headers.set("content-type", "application/json; charset=utf-8");
    }
  } else if (options.form !== undefined) {
    const params =
      options.form instanceof URLSearchParams
        ? options.form
        : (() => {
            const p = new URLSearchParams();
            for (const [k, v] of Object.entries(options.form)) {
              if (typeof v === "string") {
                p.append(k, v);
              } else {
                for (const item of v) {
                  p.append(k, item);
                }
              }
            }
            return p;
          })();
    body = params.toString();
    if (!headers.has("content-type")) {
      headers.set("content-type", "application/x-www-form-urlencoded; charset=utf-8");
    }
  } else if (options.text !== undefined) {
    body = options.text;
    if (!headers.has("content-type")) {
      headers.set("content-type", "text/plain; charset=utf-8");
    }
  } else if (options.body !== undefined) {
    if (typeof options.body === "string") {
      body = options.body;
    } else if (options.body instanceof Uint8Array) {
      body = new Uint8Array(options.body);
    } else {
      throw new TestHarnessError(
        "ROVIX_TESTING_INVALID_REQUEST",
        "Streaming AsyncIterable bodies are only supported in `inject` mode or when buffered.",
      );
    }
  }

  let querySuffix = "";
  if (options.query !== undefined) {
    const params = options.query instanceof URLSearchParams ? options.query : new URLSearchParams();
    if (!(options.query instanceof URLSearchParams)) {
      for (const [key, value] of Object.entries(options.query)) {
        if (Array.isArray(value)) {
          for (const item of value) {
            params.append(key, String(item));
          }
        } else {
          params.append(key, String(value));
        }
      }
    }
    querySuffix = params.toString();
  }

  const init: RequestInit = {
    headers,
    method: method.toUpperCase(),
    redirect: "manual",
    ...(body !== undefined ? { body } : {}),
    ...(options.signal !== undefined ? { signal: options.signal } : {}),
  };

  return { init, querySuffix };
}

async function sendLiveHttpRequest(
  baseUrl: string,
  method: string,
  url: string,
  options: TestClientRequestOptions,
  defaultHeaders: Readonly<Record<string, string | readonly string[]>> | undefined,
): Promise<TestResponse> {
  const { init, querySuffix } = buildFetchInit(method, options, defaultHeaders);
  const normalizedPath = url.startsWith("/") ? url : `/${url}`;
  const fullPath =
    querySuffix.length > 0
      ? `${normalizedPath}${normalizedPath.includes("?") ? "&" : "?"}${querySuffix}`
      : normalizedPath;
  const targetUrl = `${baseUrl.replace(/\/+$/, "")}${fullPath}`;

  const response = await fetch(targetUrl, init);
  const responseHeaders = Object.create(null) as Record<string, HttpResponseHeaderValue>;
  response.headers.forEach((value, key) => {
    responseHeaders[key.toLowerCase()] = value;
  });

  const buffer = new Uint8Array(await response.arrayBuffer());
  const contentType = response.headers.get("content-type") ?? "";
  const isTextLike =
    contentType.startsWith("text/") ||
    contentType.includes("json") ||
    contentType.includes("xml") ||
    contentType.includes("javascript");

  const httpResponse: HttpResponse = Object.freeze({
    ...(buffer.byteLength === 0
      ? {}
      : { body: isTextLike ? new TextDecoder().decode(buffer) : buffer }),
    headers: Object.freeze(responseHeaders),
    statusCode: response.status,
  });

  return createTestResponse(httpResponse);
}

/**
 * Create an HTTP {@link TestClient} bound to a router, handler, test application, or live server.
 */
export function createTestClient<TRequest extends HttpRequest = NodeHttpRequest>(
  target: TestClientTarget<TRequest>,
  clientOptions: CreateTestClientOptions = {},
): TestClient {
  const mode = clientOptions.mode ?? "auto";

  const dispatch = async (
    method: string,
    url: string,
    options: TestClientRequestOptions = {},
  ): Promise<TestResponse> => {
    const targetAddress =
      typeof target === "object" && "address" in target ? target.address : undefined;
    const resolvedBaseUrl =
      clientOptions.baseUrl ??
      (targetAddress !== undefined
        ? `http://${targetAddress.host}:${String(targetAddress.port)}`
        : undefined);

    const shouldUseHttp =
      mode === "http" ||
      (mode === "auto" && resolvedBaseUrl !== undefined && targetAddress !== undefined);

    if (shouldUseHttp) {
      if (resolvedBaseUrl === undefined) {
        throw new TestHarnessError(
          "ROVIX_TESTING_NOT_LISTENING",
          "Cannot use HTTP mode when the target application is not listening and no baseUrl was provided.",
        );
      }
      return sendLiveHttpRequest(
        resolvedBaseUrl,
        method,
        url,
        options,
        clientOptions.defaultHeaders,
      );
    }

    const mergedHeaders = mergeDefaultHeaders(clientOptions.defaultHeaders, options.headers);

    return injectRequest(target, {
      ...options,
      ...(options.catchErrors !== undefined
        ? { catchErrors: options.catchErrors }
        : clientOptions.catchErrors !== undefined
          ? { catchErrors: clientOptions.catchErrors }
          : {}),
      ...(options.environment !== undefined
        ? { environment: options.environment }
        : clientOptions.environment !== undefined
          ? { environment: clientOptions.environment }
          : {}),
      ...(mergedHeaders !== undefined ? { headers: mergedHeaders } : {}),
      method,
      url,
    });
  };

  return Object.freeze({
    delete: (url: string, options?: TestClientRequestOptions) => dispatch("DELETE", url, options),
    get: (url: string, options?: TestClientRequestOptions) => dispatch("GET", url, options),
    head: (url: string, options?: TestClientRequestOptions) => dispatch("HEAD", url, options),
    options: (url: string, options?: TestClientRequestOptions) => dispatch("OPTIONS", url, options),
    patch: (url: string, options?: TestClientRequestOptions) => dispatch("PATCH", url, options),
    post: (url: string, options?: TestClientRequestOptions) => dispatch("POST", url, options),
    put: (url: string, options?: TestClientRequestOptions) => dispatch("PUT", url, options),
    request: dispatch,
  });
}
