import {
  createServer,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";

import {
  createApplication as createCoreApplication,
  defineFeature as defineCoreFeature,
  defineProvider as defineCoreProvider,
  LifecycleStateError,
  type ApplicationContainer,
  type ApplicationInitializationContext,
  type ApplicationOverride,
  type CompiledFeatureRoute,
  type ConfigurationDefinition,
  type ConfigurationSnapshot,
  type Container,
  type CoreApplication,
  type CoreLogger,
  type FeatureDefinition,
  type ProviderDefinition,
  type TypedFeatureRoutesRecord,
} from "@rovixjs/core";
import {
  bodyParser,
  createHttpErrorHandler,
  HTTP_SERVER_ADAPTER_TOKEN,
  HttpResponseError,
  HttpServerShutdownError,
  HttpServerStartupError,
  HttpServerStateError,
  resolveHttpServerConfiguration,
  type BodyParserOptions,
  type ErrorLogEvent,
  type HttpErrorHandler,
  type HttpHandler,
  type HttpMiddleware,
  type HttpRequest,
  type HttpRequestHeaderValue,
  type HttpResponse,
  type HttpResponseHeaderValue,
  type HttpServerAdapter,
  type HttpServerAddress,
  type HttpServerBeforeCloseHook,
  type HttpServerConfiguration,
  type HttpServerConfigurationInput,
  type HttpServerState,
} from "@rovixjs/http";
import {
  createObservabilityManager,
  observability as createObservabilityMiddleware,
  type ObservabilityManager,
  type ObservabilityOptions,
} from "@rovixjs/observability";
import {
  createRouter,
  registerController,
  type ClassConstructor,
  type ControllerActionMap,
  type ControllerDefinition,
  type ControllerOptions,
  type ExtractRouteParams,
  type HttpRouter,
  type InferRouteValidatedData,
  type RouteContext,
  type RouteGroupOptions,
  type RouteHandler,
  type RouteMiddleware,
  type RouteRegistrationOptions,
  type RouteRegistry,
  type RouteSchemaDefinition,
  type RouterOptions,
} from "@rovixjs/router";
import {
  MemoryRateLimitStore,
  requestTimeout,
  securityPreset,
  type CorsOptions,
  type RateLimitOptions,
  type RateLimitStore,
  type SecurityPresetOptions,
} from "@rovixjs/security";

export interface NodeHttpRequest extends HttpRequest {
  readonly raw: IncomingMessage;
}

export type NodeHttpHandler = HttpHandler<NodeHttpRequest>;

export type NodeHttpErrorHandler = HttpErrorHandler<NodeHttpRequest>;

export interface NodeHttpServerOptions extends HttpServerConfigurationInput {
  readonly handleRequestError?: NodeHttpErrorHandler | undefined;
  readonly handler: NodeHttpHandler;
  readonly onError?: ((cause: unknown) => void) | undefined;
}

export interface NodeHttpServerAdapter extends HttpServerAdapter {
  readonly nativeServer: Server;
  listen(override?: HttpServerConfigurationInput): Promise<HttpServerAddress>;
  onBeforeClose(hook: HttpServerBeforeCloseHook): () => void;
}

export interface NodeHttpApplicationHttpOptions extends HttpServerConfigurationInput {
  readonly handleRequestError?: NodeHttpErrorHandler | undefined;
  readonly onError?: ((cause: unknown) => void) | undefined;
}

export interface NodeHttpApplicationOptions<T = unknown> {
  readonly bodyParser?: boolean | BodyParserOptions | undefined;
  readonly configuration?: ConfigurationDefinition<T> | undefined;
  readonly controllers?: readonly unknown[] | undefined;
  readonly environment?: "development" | "production" | "test" | undefined;
  readonly features?: readonly FeatureDefinition[] | undefined;
  readonly gracefulShutdown?: boolean | undefined;
  readonly handler?: NodeHttpHandler | undefined;
  readonly http?: NodeHttpApplicationHttpOptions | undefined;
  readonly initialize?:
    ((context: ApplicationInitializationContext<T>) => Promise<void> | void) | undefined;
  readonly logger?: CoreLogger | undefined;
  readonly middleware?:
    | readonly (RouteMiddleware<NodeHttpRequest> | HttpMiddleware<RouteContext<NodeHttpRequest>>)[]
    | undefined;
  readonly observability?: HttpMiddleware<RouteContext<NodeHttpRequest>> | undefined;
  readonly overrides?: readonly ApplicationOverride[] | undefined;
  readonly providers?: readonly (ClassConstructor | ProviderDefinition)[] | undefined;
  readonly rollbackTimeoutMs?: number | undefined;
  readonly router?: RouterOptions<NodeHttpRequest> | undefined;
  readonly routes?:
    | ((routes: RouteRegistry<NodeHttpRequest>, container?: ApplicationContainer) => void)
    | undefined;
  readonly shutdownTimeoutMs?: number | undefined;
}

export interface CreateAppOptions<T = unknown> {
  readonly bodyParser?: boolean | BodyParserOptions | undefined;
  readonly configuration?: ConfigurationDefinition<T> | undefined;
  readonly controllers?: readonly unknown[] | undefined;
  readonly cors?: CorsOptions | boolean | undefined;
  readonly environment?: "development" | "production" | "test" | undefined;
  readonly errorHandler?: NodeHttpErrorHandler | undefined;
  readonly features?: readonly FeatureDefinition[] | undefined;
  readonly gracefulShutdown?: boolean | undefined;
  readonly handler?: NodeHttpHandler | undefined;
  readonly host?: string | undefined;
  readonly http?: NodeHttpApplicationHttpOptions | undefined;
  readonly initialize?:
    ((context: ApplicationInitializationContext<T>) => Promise<void> | void) | undefined;
  readonly logger?: CoreLogger | undefined;
  readonly middleware?:
    | readonly (RouteMiddleware<NodeHttpRequest> | HttpMiddleware<RouteContext<NodeHttpRequest>>)[]
    | undefined;
  readonly observability?:
    | boolean
    | ObservabilityOptions
    | ObservabilityManager
    | HttpMiddleware<RouteContext<NodeHttpRequest>>
    | undefined;
  readonly overrides?: readonly ApplicationOverride[] | undefined;
  readonly port?: number | undefined;
  readonly providers?: readonly (ClassConstructor | ProviderDefinition)[] | undefined;
  readonly rateLimit?: RateLimitOptions<RouteContext<NodeHttpRequest>> | boolean | undefined;
  readonly requestTimeoutMs?: number | undefined;
  readonly rollbackTimeoutMs?: number | undefined;
  readonly router?: RouterOptions<NodeHttpRequest> | undefined;
  readonly routes?:
    | ((routes: RouteRegistry<NodeHttpRequest>, container?: ApplicationContainer) => void)
    | undefined;
  readonly security?: boolean | SecurityPresetOptions<RouteContext<NodeHttpRequest>> | undefined;
  readonly shutdownTimeoutMs?: number | undefined;
}

type ValidateControllerStatic<TTarget, TController extends object> =
  TTarget extends ClassConstructor<infer TInst extends object>
    ? TTarget extends { readonly routes: infer TRoutes }
      ? TRoutes extends Readonly<Record<string, unknown>>
        ? {
            readonly routes: {
              readonly [K in keyof TRoutes]: TRoutes[K] extends string
                ? string extends TRoutes[K]
                  ? TRoutes[K]
                  : keyof TInst & string
                : TRoutes[K];
            };
          }
        : unknown
      : unknown
    : TController extends object
      ? unknown
      : unknown;

type ResolveNodeControllerType<TTarget, TFallback extends object> =
  TTarget extends ClassConstructor<infer TInst extends object>
    ? TInst
    : TTarget extends ControllerDefinition<NodeHttpRequest>
      ? TFallback
      : TTarget extends (...args: never[]) => void
        ? TFallback
        : TTarget extends object
          ? TTarget
          : TFallback;

export interface NodeHttpApplication<T = unknown> extends CoreApplication<T> {
  readonly address: HttpServerAddress | undefined;
  readonly router: HttpRouter<NodeHttpRequest>;
  readonly server: NodeHttpServerAdapter;

  close(signal?: AbortSignal): Promise<void>;
  handle(request: NodeHttpRequest): Promise<HttpResponse>;
  listen(port?: number, host?: string): Promise<HttpServerAddress>;
  start(port?: number, host?: string): Promise<HttpServerAddress>;

  use(
    ...middleware: readonly (
      RouteMiddleware<NodeHttpRequest> | HttpMiddleware<RouteContext<NodeHttpRequest>>
    )[]
  ): this;

  all<TPath extends string = string>(
    path: TPath,
    handler: RouteHandler<NodeHttpRequest, ExtractRouteParams<TPath>>,
  ): this;
  all<
    TPath extends string = string,
    TSchema extends RouteSchemaDefinition | undefined = undefined,
    const TMiddleware extends readonly RouteMiddleware<
      NodeHttpRequest,
      ExtractRouteParams<TPath>
    >[] = readonly RouteMiddleware<NodeHttpRequest, ExtractRouteParams<TPath>>[],
  >(
    path: TPath,
    options: RouteRegistrationOptions<
      NodeHttpRequest,
      ExtractRouteParams<TPath>,
      TSchema,
      TMiddleware
    >,
    handler: RouteHandler<
      NodeHttpRequest,
      ExtractRouteParams<TPath>,
      InferRouteValidatedData<TSchema, TMiddleware>
    >,
  ): this;

  controller<
    TController extends object = object,
    TTarget extends
      | ControllerDefinition<NodeHttpRequest>
      | ClassConstructor<TController>
      | TController
      | ((routes: RouteRegistry<NodeHttpRequest>) => void) =
      | ControllerDefinition<NodeHttpRequest>
      | ClassConstructor<TController>
      | TController
      | ((routes: RouteRegistry<NodeHttpRequest>) => void),
    TRoutes extends Record<string, unknown> = ControllerActionMap<NodeHttpRequest>,
  >(
    controller: TTarget & ValidateControllerStatic<TTarget, TController>,
    options?: ControllerOptions<
      NodeHttpRequest,
      ResolveNodeControllerType<TTarget, TController>,
      TRoutes
    >,
  ): this;

  delete<TPath extends string = string>(
    path: TPath,
    handler: RouteHandler<NodeHttpRequest, ExtractRouteParams<TPath>>,
  ): this;
  delete<
    TPath extends string = string,
    TSchema extends RouteSchemaDefinition | undefined = undefined,
    const TMiddleware extends readonly RouteMiddleware<
      NodeHttpRequest,
      ExtractRouteParams<TPath>
    >[] = readonly RouteMiddleware<NodeHttpRequest, ExtractRouteParams<TPath>>[],
  >(
    path: TPath,
    options: RouteRegistrationOptions<
      NodeHttpRequest,
      ExtractRouteParams<TPath>,
      TSchema,
      TMiddleware
    >,
    handler: RouteHandler<
      NodeHttpRequest,
      ExtractRouteParams<TPath>,
      InferRouteValidatedData<TSchema, TMiddleware>
    >,
  ): this;

  get<TPath extends string = string>(
    path: TPath,
    handler: RouteHandler<NodeHttpRequest, ExtractRouteParams<TPath>>,
  ): this;
  get<
    TPath extends string = string,
    TSchema extends RouteSchemaDefinition | undefined = undefined,
    const TMiddleware extends readonly RouteMiddleware<
      NodeHttpRequest,
      ExtractRouteParams<TPath>
    >[] = readonly RouteMiddleware<NodeHttpRequest, ExtractRouteParams<TPath>>[],
  >(
    path: TPath,
    options: RouteRegistrationOptions<
      NodeHttpRequest,
      ExtractRouteParams<TPath>,
      TSchema,
      TMiddleware
    >,
    handler: RouteHandler<
      NodeHttpRequest,
      ExtractRouteParams<TPath>,
      InferRouteValidatedData<TSchema, TMiddleware>
    >,
  ): this;

  group(prefix: string, configure: (routes: RouteRegistry<NodeHttpRequest>) => void): this;
  group(
    prefix: string,
    options: RouteGroupOptions<NodeHttpRequest>,
    configure: (routes: RouteRegistry<NodeHttpRequest>) => void,
  ): this;

  head<TPath extends string = string>(
    path: TPath,
    handler: RouteHandler<NodeHttpRequest, ExtractRouteParams<TPath>>,
  ): this;
  head<
    TPath extends string = string,
    TSchema extends RouteSchemaDefinition | undefined = undefined,
    const TMiddleware extends readonly RouteMiddleware<
      NodeHttpRequest,
      ExtractRouteParams<TPath>
    >[] = readonly RouteMiddleware<NodeHttpRequest, ExtractRouteParams<TPath>>[],
  >(
    path: TPath,
    options: RouteRegistrationOptions<
      NodeHttpRequest,
      ExtractRouteParams<TPath>,
      TSchema,
      TMiddleware
    >,
    handler: RouteHandler<
      NodeHttpRequest,
      ExtractRouteParams<TPath>,
      InferRouteValidatedData<TSchema, TMiddleware>
    >,
  ): this;

  on<TPath extends string = string>(
    methods: string | readonly string[],
    path: TPath,
    handler: RouteHandler<NodeHttpRequest, ExtractRouteParams<TPath>>,
  ): this;
  on<
    TPath extends string = string,
    TSchema extends RouteSchemaDefinition | undefined = undefined,
    const TMiddleware extends readonly RouteMiddleware<
      NodeHttpRequest,
      ExtractRouteParams<TPath>
    >[] = readonly RouteMiddleware<NodeHttpRequest, ExtractRouteParams<TPath>>[],
  >(
    methods: string | readonly string[],
    path: TPath,
    options: RouteRegistrationOptions<
      NodeHttpRequest,
      ExtractRouteParams<TPath>,
      TSchema,
      TMiddleware
    >,
    handler: RouteHandler<
      NodeHttpRequest,
      ExtractRouteParams<TPath>,
      InferRouteValidatedData<TSchema, TMiddleware>
    >,
  ): this;

  options<TPath extends string = string>(
    path: TPath,
    handler: RouteHandler<NodeHttpRequest, ExtractRouteParams<TPath>>,
  ): this;
  options<
    TPath extends string = string,
    TSchema extends RouteSchemaDefinition | undefined = undefined,
    const TMiddleware extends readonly RouteMiddleware<
      NodeHttpRequest,
      ExtractRouteParams<TPath>
    >[] = readonly RouteMiddleware<NodeHttpRequest, ExtractRouteParams<TPath>>[],
  >(
    path: TPath,
    options: RouteRegistrationOptions<
      NodeHttpRequest,
      ExtractRouteParams<TPath>,
      TSchema,
      TMiddleware
    >,
    handler: RouteHandler<
      NodeHttpRequest,
      ExtractRouteParams<TPath>,
      InferRouteValidatedData<TSchema, TMiddleware>
    >,
  ): this;

  patch<TPath extends string = string>(
    path: TPath,
    handler: RouteHandler<NodeHttpRequest, ExtractRouteParams<TPath>>,
  ): this;
  patch<
    TPath extends string = string,
    TSchema extends RouteSchemaDefinition | undefined = undefined,
    const TMiddleware extends readonly RouteMiddleware<
      NodeHttpRequest,
      ExtractRouteParams<TPath>
    >[] = readonly RouteMiddleware<NodeHttpRequest, ExtractRouteParams<TPath>>[],
  >(
    path: TPath,
    options: RouteRegistrationOptions<
      NodeHttpRequest,
      ExtractRouteParams<TPath>,
      TSchema,
      TMiddleware
    >,
    handler: RouteHandler<
      NodeHttpRequest,
      ExtractRouteParams<TPath>,
      InferRouteValidatedData<TSchema, TMiddleware>
    >,
  ): this;

  post<TPath extends string = string>(
    path: TPath,
    handler: RouteHandler<NodeHttpRequest, ExtractRouteParams<TPath>>,
  ): this;
  post<
    TPath extends string = string,
    TSchema extends RouteSchemaDefinition | undefined = undefined,
    const TMiddleware extends readonly RouteMiddleware<
      NodeHttpRequest,
      ExtractRouteParams<TPath>
    >[] = readonly RouteMiddleware<NodeHttpRequest, ExtractRouteParams<TPath>>[],
  >(
    path: TPath,
    options: RouteRegistrationOptions<
      NodeHttpRequest,
      ExtractRouteParams<TPath>,
      TSchema,
      TMiddleware
    >,
    handler: RouteHandler<
      NodeHttpRequest,
      ExtractRouteParams<TPath>,
      InferRouteValidatedData<TSchema, TMiddleware>
    >,
  ): this;

  put<TPath extends string = string>(
    path: TPath,
    handler: RouteHandler<NodeHttpRequest, ExtractRouteParams<TPath>>,
  ): this;
  put<
    TPath extends string = string,
    TSchema extends RouteSchemaDefinition | undefined = undefined,
    const TMiddleware extends readonly RouteMiddleware<
      NodeHttpRequest,
      ExtractRouteParams<TPath>
    >[] = readonly RouteMiddleware<NodeHttpRequest, ExtractRouteParams<TPath>>[],
  >(
    path: TPath,
    options: RouteRegistrationOptions<
      NodeHttpRequest,
      ExtractRouteParams<TPath>,
      TSchema,
      TMiddleware
    >,
    handler: RouteHandler<
      NodeHttpRequest,
      ExtractRouteParams<TPath>,
      InferRouteValidatedData<TSchema, TMiddleware>
    >,
  ): this;

  registerController<
    TController extends object = object,
    TTarget extends
      | ControllerDefinition<NodeHttpRequest>
      | ClassConstructor<TController>
      | TController
      | ((routes: RouteRegistry<NodeHttpRequest>) => void) =
      | ControllerDefinition<NodeHttpRequest>
      | ClassConstructor<TController>
      | TController
      | ((routes: RouteRegistry<NodeHttpRequest>) => void),
    TRoutes extends Record<string, unknown> = ControllerActionMap<NodeHttpRequest>,
  >(
    controller: TTarget & ValidateControllerStatic<TTarget, TController>,
    options?: ControllerOptions<
      NodeHttpRequest,
      ResolveNodeControllerType<TTarget, TController>,
      TRoutes
    >,
  ): this;
}

const internalServerErrorResponse: HttpResponse = Object.freeze({
  body: "Internal Server Error",
  headers: Object.freeze({ "content-type": "text/plain; charset=utf-8" }),
  statusCode: 500,
});

function copyRequestHeaders(
  source: IncomingHttpHeaders,
): Readonly<Record<string, HttpRequestHeaderValue>> {
  const headers = Object.create(null) as Record<string, HttpRequestHeaderValue>;

  for (const name in source) {
    const value = source[name];
    headers[name] =
      typeof value === "string" || value === undefined ? value : Object.freeze(value.slice());
  }

  return Object.freeze(headers);
}

function setResponseHeader(
  response: ServerResponse,
  name: string,
  value: HttpResponseHeaderValue,
): void {
  response.setHeader(
    name,
    typeof value === "number" || typeof value === "string" ? value : [...value],
  );
}

function writeResponse(response: ServerResponse, result: HttpResponse): void {
  if (!Number.isInteger(result.statusCode) || result.statusCode < 100 || result.statusCode > 999) {
    throw new HttpResponseError(
      "HTTP response statusCode must be an integer from 100 through 999.",
    );
  }

  response.statusCode = result.statusCode;

  const headers = result.headers;
  if (headers !== undefined) {
    for (const name in headers) {
      if (Object.hasOwn(headers, name)) {
        const value = headers[name];
        if (value !== undefined) {
          setResponseHeader(response, name, value);
        }
      }
    }
  }

  response.end(result.body);
}

function waitForStreamDrain(response: ServerResponse, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted || response.destroyed || response.writableEnded) {
    return Promise.resolve(false);
  }

  return new Promise<boolean>((resolve) => {
    const cleanup = (): void => {
      response.off("drain", onDrain);
      response.off("close", onStop);
      response.off("error", onStop);
      signal.removeEventListener("abort", onStop);
    };
    const onDrain = (): void => {
      cleanup();
      resolve(true);
    };
    const onStop = (): void => {
      cleanup();
      resolve(false);
    };

    response.once("drain", onDrain);
    response.once("close", onStop);
    response.once("error", onStop);
    signal.addEventListener("abort", onStop, { once: true });
  });
}

async function writeStreamResponse(
  response: ServerResponse,
  result: HttpResponse,
  signal: AbortSignal,
  notifyError: (cause: unknown) => void,
): Promise<void> {
  if (!Number.isInteger(result.statusCode) || result.statusCode < 100 || result.statusCode > 999) {
    throw new HttpResponseError(
      "HTTP response statusCode must be an integer from 100 through 999.",
    );
  }

  response.statusCode = result.statusCode;

  const headers = result.headers;
  if (headers !== undefined) {
    for (const name in headers) {
      if (Object.hasOwn(headers, name)) {
        const value = headers[name];
        if (value !== undefined) {
          setResponseHeader(response, name, value);
        }
      }
    }
  }

  if (typeof response.flushHeaders === "function") {
    response.flushHeaders();
  }

  const stream = result.stream;
  if (stream === undefined) {
    response.end(result.body);
    return;
  }

  const iterator = stream[Symbol.asyncIterator]();
  const ABORTED = Symbol("stream-aborted");

  let onAbortCleanup: (() => void) | undefined;
  const abortPromise = new Promise<typeof ABORTED>((resolve) => {
    if (signal.aborted || response.destroyed || response.writableEnded) {
      resolve(ABORTED);
      return;
    }
    const finish = (): void => {
      onAbortCleanup?.();
      resolve(ABORTED);
    };
    onAbortCleanup = (): void => {
      signal.removeEventListener("abort", finish);
      response.off("close", finish);
      response.off("error", finish);
    };
    signal.addEventListener("abort", finish, { once: true });
    response.once("close", finish);
    response.once("error", finish);
  });

  try {
    const isClosed = (): boolean => signal.aborted || response.destroyed || response.writableEnded;

    while (!isClosed()) {
      const nextResult = await Promise.race([iterator.next(), abortPromise]);
      if (nextResult === ABORTED) {
        break;
      }
      if (nextResult.done === true) {
        break;
      }
      if (isClosed()) {
        break;
      }

      const canContinue = response.write(nextResult.value);
      if (!canContinue) {
        const drained = await waitForStreamDrain(response, signal);
        if (!drained) {
          break;
        }
      }
    }
  } catch (cause) {
    notifyError(cause);
  } finally {
    onAbortCleanup?.();
    try {
      await iterator.return?.();
    } catch {
      // Ignore iterator cleanup failures during disconnect/shutdown.
    }
    if (!response.writableEnded && !response.destroyed) {
      response.end();
    }
  }
}

class NodeHttpServerImplementation implements NodeHttpServerAdapter {
  #configuration: HttpServerConfiguration;
  readonly #beforeCloseHooks = new Set<HttpServerBeforeCloseHook>();
  readonly #handleRequestError: NodeHttpErrorHandler | undefined;
  readonly #handler: NodeHttpHandler;
  readonly #onError: ((cause: unknown) => void) | undefined;
  readonly #server: Server;
  #address: HttpServerAddress | undefined;
  #activeRequests = 0;
  #closePromise: Promise<void> | undefined;
  #listenPromise: Promise<HttpServerAddress> | undefined;
  #state: HttpServerState = "idle";

  constructor(options: NodeHttpServerOptions) {
    this.#configuration = resolveHttpServerConfiguration(options);
    this.#handler = options.handler;
    this.#handleRequestError = options.handleRequestError;
    this.#onError = options.onError;
    this.#server = createServer((request, response) => {
      void this.#serve(request, response);
    });
    this.#server.on("error", (cause: unknown) => {
      if (this.#state !== "starting") {
        this.#notifyError(cause);
      }
    });
  }

  get address(): HttpServerAddress | undefined {
    return this.#address;
  }

  get configuration(): HttpServerConfiguration {
    return this.#configuration;
  }

  get nativeServer(): Server {
    return this.#server;
  }

  get state(): HttpServerState {
    return this.#state;
  }

  onBeforeClose(hook: HttpServerBeforeCloseHook): () => void {
    this.#beforeCloseHooks.add(hook);
    return () => {
      this.#beforeCloseHooks.delete(hook);
    };
  }

  listen(override?: HttpServerConfigurationInput): Promise<HttpServerAddress> {
    if (this.#listenPromise !== undefined) {
      return this.#listenPromise;
    }

    if (this.#state !== "idle") {
      return Promise.reject(new HttpServerStateError("start", this.#state));
    }

    if (override !== undefined) {
      this.#configuration = resolveHttpServerConfiguration({
        host: override.host ?? this.#configuration.host,
        port: override.port ?? this.#configuration.port,
      });
    }

    this.#state = "starting";
    this.#listenPromise = new Promise<HttpServerAddress>((resolve, reject) => {
      const removeStartupListeners = (): void => {
        this.#server.off("error", onError);
        this.#server.off("listening", onListening);
      };
      const onError = (cause: unknown): void => {
        removeStartupListeners();
        this.#state = "failed";
        reject(new HttpServerStartupError(cause));
      };
      const onListening = (): void => {
        removeStartupListeners();
        const address = this.#server.address();

        if (address === null || typeof address === "string") {
          const cause = new Error("Node.js did not expose a TCP server address after listening.");
          this.#state = "failed";
          this.#server.close(() => {
            reject(new HttpServerStartupError(cause));
          });
          return;
        }

        this.#address = Object.freeze({
          family: address.family,
          host: address.address,
          port: address.port,
        });
        this.#state = "listening";
        resolve(this.#address);
      };

      this.#server.once("error", onError);
      this.#server.once("listening", onListening);

      try {
        this.#server.listen({
          host: this.#configuration.host,
          port: this.#configuration.port,
        });
      } catch (cause) {
        onError(cause);
      }
    });
    return this.#listenPromise;
  }

  close(signal?: AbortSignal): Promise<void> {
    if (this.#closePromise !== undefined) {
      this.#forceOnAbortUntil(signal, this.#closePromise);
      return this.#closePromise;
    }

    if (this.#state === "idle") {
      this.#state = "closed";
      this.#closePromise = Promise.resolve();
      return this.#closePromise;
    }

    if (this.#state === "closed") {
      this.#closePromise = Promise.resolve();
      return this.#closePromise;
    }

    this.#closePromise = this.#runClose(signal);
    return this.#closePromise;
  }

  async #runClose(signal: AbortSignal | undefined): Promise<void> {
    const forceClose = (): void => {
      this.#server.closeAllConnections();
    };

    signal?.addEventListener("abort", forceClose, { once: true });

    try {
      if (signal?.aborted === true) {
        forceClose();
      }

      if (this.#state === "starting") {
        try {
          await this.#listenPromise;
        } catch {
          // Startup owns its primary failure. Cleanup still normalizes the adapter to closed.
        }
      }

      if (!this.#server.listening) {
        for (const hook of [...this.#beforeCloseHooks]) {
          try {
            await hook(signal);
          } catch (cause) {
            this.#notifyError(cause);
          }
        }
        this.#address = undefined;
        this.#state = "closed";
        return;
      }

      this.#state = "closing";

      for (const hook of [...this.#beforeCloseHooks]) {
        try {
          await hook(signal);
        } catch (cause) {
          this.#notifyError(cause);
        }
      }

      try {
        await new Promise<void>((resolve, reject) => {
          const finish = (cause?: Error): void => {
            if (cause === undefined) {
              resolve();
            } else {
              reject(cause);
            }
          };

          this.#server.close(finish);
          if (this.#activeRequests === 0) {
            this.#server.closeIdleConnections();
          }

          if (signal?.aborted === true) {
            forceClose();
          }
        });
        this.#address = undefined;
        this.#state = "closed";
      } catch (cause) {
        this.#state = "failed";
        throw new HttpServerShutdownError(cause);
      }
    } finally {
      signal?.removeEventListener("abort", forceClose);
    }
  }

  #forceOnAbortUntil(signal: AbortSignal | undefined, completion: Promise<void>): void {
    if (signal === undefined) {
      return;
    }

    const forceClose = (): void => {
      this.#server.closeAllConnections();
    };

    if (signal.aborted) {
      forceClose();
    } else {
      signal.addEventListener("abort", forceClose, { once: true });
      const removeAbortListener = (): void => {
        signal.removeEventListener("abort", forceClose);
      };
      void completion.then(removeAbortListener, removeAbortListener);
    }
  }

  async #serve(request: IncomingMessage, response: ServerResponse): Promise<void> {
    this.#activeRequests += 1;
    const controller = new AbortController();
    const abort = (): void => {
      controller.abort();
    };
    const abortOnPrematureClose = (): void => {
      if (!response.writableFinished) {
        abort();
      }
    };
    const httpRequest: NodeHttpRequest = Object.freeze({
      body: request,
      headers: copyRequestHeaders(request.headers),
      method: request.method ?? "",
      raw: request,
      signal: controller.signal,
      url: request.url ?? "/",
    });

    request.once("aborted", abort);
    response.once("close", abortOnPrematureClose);

    try {
      let result: HttpResponse;

      try {
        result = await this.#handler(httpRequest);
      } catch (cause) {
        this.#notifyError(cause);
        result =
          this.#handleRequestError === undefined
            ? internalServerErrorResponse
            : await this.#handleRequestError(cause, httpRequest);
      }

      if (this.#state === "closing" && !response.headersSent && !response.hasHeader("connection")) {
        response.setHeader("connection", "close");
      }

      if (request.method === "HEAD") {
        const headers = result.headers;
        writeResponse(response, {
          statusCode: result.statusCode,
          ...(headers !== undefined ? { headers } : {}),
        });
      } else if (result.stream !== undefined) {
        await writeStreamResponse(response, result, controller.signal, (cause) => {
          this.#notifyError(cause);
        });
      } else {
        writeResponse(response, result);
      }
    } catch (cause) {
      this.#notifyError(cause);

      if (!response.headersSent) {
        writeResponse(response, internalServerErrorResponse);
      } else if (!response.destroyed) {
        response.destroy(cause instanceof Error ? cause : undefined);
      }
    } finally {
      this.#activeRequests = Math.max(0, this.#activeRequests - 1);
      request.off("aborted", abort);
      response.off("close", abortOnPrematureClose);
      if (this.#state === "closing" && this.#activeRequests === 0) {
        this.#server.closeIdleConnections();
      }
    }
  }

  #notifyError(cause: unknown): void {
    try {
      this.#onError?.(cause);
    } catch {
      // Diagnostics cannot change transport correctness.
    }
  }
}

export function createNodeHttpServer(options: NodeHttpServerOptions): NodeHttpServerAdapter {
  return new NodeHttpServerImplementation(options);
}

const defaultConfigurationDefinition: ConfigurationDefinition<unknown> = Object.freeze({
  input: Object.freeze(Object.create(null) as Record<string, unknown>),
  validate: (value: unknown) => value,
});

export function mountApplicationFeatures(
  routes: RouteRegistry<NodeHttpRequest>,
  features: readonly FeatureDefinition[],
  compiledRoutes: readonly CompiledFeatureRoute[] = [],
  container?: ApplicationContainer,
): void {
  for (const feature of features) {
    const featureMiddleware = (feature.middleware ??
      []) as readonly RouteMiddleware<NodeHttpRequest>[];

    if (feature.controllers !== undefined && feature.controllers.length > 0) {
      for (const ctrl of feature.controllers) {
        registerController(routes, ctrl as ControllerDefinition<NodeHttpRequest>, {
          ...(container !== undefined ? { container } : {}),
          ...(featureMiddleware.length > 0 ? { middleware: featureMiddleware } : {}),
        });
      }
    }

    if (typeof feature.routes === "function") {
      const fn = feature.routes as unknown as (
        r: RouteRegistry<NodeHttpRequest>,
        c: ApplicationContainer | undefined,
      ) => void;
      if (featureMiddleware.length > 0) {
        routes.group("/", { middleware: featureMiddleware }, (groupRoutes) => {
          fn(groupRoutes, container);
        });
      } else {
        fn(routes, container);
      }
    }
  }

  for (const fRoute of compiledRoutes) {
    const mws = fRoute.middleware as readonly RouteMiddleware<NodeHttpRequest>[];
    routes.on(
      fRoute.method,
      fRoute.path,
      {
        ...(fRoute.id !== undefined ? { id: fRoute.id } : {}),
        ...(fRoute.metadata !== undefined ? { metadata: fRoute.metadata } : {}),
        middleware: mws,
        ...(fRoute.schema !== undefined ? { schema: fRoute.schema as RouteSchemaDefinition } : {}),
      },
      fRoute.handler as RouteHandler<NodeHttpRequest>,
    );
  }
}

function attachGracefulSignals(
  application: CoreApplication<unknown>,
  registerResource: (resource: {
    readonly dispose: (signal: AbortSignal) => Promise<void> | void;
    readonly name: string;
  }) => void,
): void {
  if (typeof process === "undefined" || typeof process.on !== "function") {
    return;
  }

  const onSignal = (): void => {
    void application.shutdown();
  };

  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);

  registerResource({
    dispose: () => {
      process.off("SIGINT", onSignal);
      process.off("SIGTERM", onSignal);
    },
    name: "process:graceful-signals",
  });
}

function parseEnvPort(raw: string | undefined): number | undefined {
  if (raw === undefined || raw.trim().length === 0 || !/^\d+$/.test(raw.trim())) {
    return undefined;
  }
  const parsed = Number.parseInt(raw.trim(), 10);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65_535) {
    return undefined;
  }
  return parsed;
}

function resolveDefaultEnvironment(
  explicit?: "development" | "production" | "test",
): "development" | "production" | "test" {
  if (explicit !== undefined) {
    return explicit;
  }
  const nodeEnv = typeof process !== "undefined" ? process.env["NODE_ENV"] : undefined;
  if (nodeEnv === "production") {
    return "production";
  }
  if (nodeEnv === "test") {
    return "test";
  }
  return "development";
}

export function createNodeHttpApplication<T = unknown>(
  options: NodeHttpApplicationOptions<T> = {},
): NodeHttpApplication<T> {
  let pendingListenOverride: HttpServerConfigurationInput | undefined;
  let compiledRouter: HttpRouter<NodeHttpRequest> | undefined;
  let gracefulSignalsEnabled = options.gracefulShutdown === true;
  let gracefulSignalsAttached = false;

  const routeActions: ((
    routes: RouteRegistry<NodeHttpRequest>,
    container?: ApplicationContainer,
  ) => void)[] = [];
  const globalMiddleware: (
    RouteMiddleware<NodeHttpRequest> | HttpMiddleware<RouteContext<NodeHttpRequest>>
  )[] = [...(options.middleware ?? [])];

  if (options.controllers !== undefined && options.controllers.length > 0) {
    const appControllers = [...options.controllers];
    routeActions.push((routes, container) => {
      for (const ctrl of appControllers) {
        registerController(routes, ctrl as ControllerDefinition<NodeHttpRequest>, {
          ...(container !== undefined ? { container } : {}),
        });
      }
    });
  }

  if (options.routes !== undefined) {
    const customRoutes = options.routes;
    routeActions.push((routes, container) => {
      customRoutes(routes, container);
    });
  }

  const defaultErrorHandler = createHttpErrorHandler({
    environment: resolveDefaultEnvironment(options.environment),
  });

  const compileAppRouter = (container?: ApplicationContainer): HttpRouter<NodeHttpRequest> => {
    if (compiledRouter !== undefined) {
      return compiledRouter;
    }

    compiledRouter = createRouter<NodeHttpRequest>(
      (routes) => {
        if (typeof options.observability === "function") {
          routes.use(options.observability);
        }

        if (options.bodyParser === true || typeof options.bodyParser === "object") {
          routes.use(
            bodyParser(typeof options.bodyParser === "object" ? options.bodyParser : undefined),
          );
        }

        for (const mw of globalMiddleware) {
          routes.use(mw);
        }

        mountApplicationFeatures(routes, application.features, application.routes, container);

        for (const action of routeActions) {
          action(routes, container);
        }
      },
      {
        autoHead: options.router?.autoHead ?? true,
        ...options.router,
        container: container ?? application.container,
        logger: options.logger,
      },
    );

    return compiledRouter;
  };

  const dispatchHandler: NodeHttpHandler = async (request) => {
    if (options.handler !== undefined) {
      return options.handler(request);
    }
    const router = compileAppRouter(application.container);
    return router.handle(request);
  };

  const server = createNodeHttpServer({
    ...options.http,
    handleRequestError: options.http?.handleRequestError ?? defaultErrorHandler,
    handler: dispatchHandler,
  });

  const resolvedConfiguration = (options.configuration ??
    defaultConfigurationDefinition) as ConfigurationDefinition<T>;

  const serverProvider = defineCoreProvider({
    provide: HTTP_SERVER_ADAPTER_TOKEN,
    scope: "singleton",
    useValue: server,
  });

  const application = createCoreApplication<T>({
    configuration: resolvedConfiguration,
    ...(options.features === undefined ? {} : { features: options.features }),
    initialize: async (context: ApplicationInitializationContext<T>) => {
      compileAppRouter(context.container);
      await options.initialize?.(context);
      if (gracefulSignalsEnabled && !gracefulSignalsAttached) {
        gracefulSignalsAttached = true;
        attachGracefulSignals(application, context.registerResource);
      }
      context.registerResource({
        dispose: (signal) => server.close(signal),
        name: "http:node-server",
      });
      await server.listen(pendingListenOverride);
    },
    ...(options.logger === undefined ? {} : { logger: options.logger }),
    ...(options.overrides === undefined ? {} : { overrides: options.overrides }),
    providers: [serverProvider, ...(options.providers ?? [])],
    ...(options.rollbackTimeoutMs === undefined
      ? {}
      : { rollbackTimeoutMs: options.rollbackTimeoutMs }),
    ...(options.shutdownTimeoutMs === undefined
      ? {}
      : { shutdownTimeoutMs: options.shutdownTimeoutMs }),
  });

  const assertNotStarted = (action: string): void => {
    if (application.state !== "created") {
      throw new LifecycleStateError(action, application.state);
    }
  };

  const registerMethod = (
    method: string,
    path: string,
    optionsOrHandler: unknown,
    handler?: unknown,
  ): void => {
    assertNotStarted("register routes");
    routeActions.push((routes) => {
      if (typeof optionsOrHandler === "function") {
        routes.on(method, path, optionsOrHandler as RouteHandler<NodeHttpRequest>);
      } else if (typeof handler === "function") {
        routes.on(
          method,
          path,
          optionsOrHandler as RouteRegistrationOptions<NodeHttpRequest>,
          handler as RouteHandler<NodeHttpRequest>,
        );
      }
    });
  };

  const appInstance: NodeHttpApplication<T> = Object.freeze({
    get address(): HttpServerAddress | undefined {
      return server.address;
    },
    get configuration(): ConfigurationSnapshot<T> | undefined {
      return application.configuration;
    },
    get container(): CoreApplication<T>["container"] {
      return application.container;
    },
    get failure(): CoreApplication<T>["failure"] {
      return application.failure;
    },
    get features(): CoreApplication<T>["features"] {
      return application.features;
    },
    get routes(): CoreApplication<T>["routes"] {
      return application.routes;
    },
    get router(): HttpRouter<NodeHttpRequest> {
      return compileAppRouter(application.container);
    },
    server,
    get state(): CoreApplication<T>["state"] {
      return application.state;
    },

    initialize: () => application.initialize(),
    shutdown: () => application.shutdown(),

    async close(signal?: AbortSignal): Promise<void> {
      const onAbort = (): void => {
        void server.close(signal);
      };
      if (signal?.aborted === true) {
        onAbort();
      } else {
        signal?.addEventListener("abort", onAbort, { once: true });
      }
      try {
        await application.shutdown();
      } finally {
        signal?.removeEventListener("abort", onAbort);
      }
    },

    async handle(request: NodeHttpRequest): Promise<HttpResponse> {
      return dispatchHandler(request);
    },

    async listen(port?: number, host?: string): Promise<HttpServerAddress> {
      const override: HttpServerConfigurationInput = {
        ...(host !== undefined ? { host } : {}),
        ...(port !== undefined ? { port } : {}),
      };
      if (application.state === "created") {
        pendingListenOverride = override;
        await application.initialize();
      }
      return server.listen(override);
    },

    async start(port?: number, host?: string): Promise<HttpServerAddress> {
      gracefulSignalsEnabled = true;
      return appInstance.listen(port, host);
    },

    use(
      ...middleware: readonly (
        RouteMiddleware<NodeHttpRequest> | HttpMiddleware<RouteContext<NodeHttpRequest>>
      )[]
    ): NodeHttpApplication<T> {
      assertNotStarted("register middleware");
      globalMiddleware.push(...middleware);
      return appInstance;
    },

    all(path: string, optionsOrHandler: unknown, handler?: unknown): NodeHttpApplication<T> {
      assertNotStarted("register routes");
      routeActions.push((routes) => {
        if (typeof optionsOrHandler === "function") {
          routes.all(path, optionsOrHandler as RouteHandler<NodeHttpRequest>);
        } else if (typeof handler === "function") {
          routes.all(
            path,
            optionsOrHandler as RouteRegistrationOptions<NodeHttpRequest>,
            handler as RouteHandler<NodeHttpRequest>,
          );
        }
      });
      return appInstance;
    },

    controller(controller: unknown, options?: unknown): NodeHttpApplication<T> {
      return appInstance.registerController(
        controller as ControllerDefinition<NodeHttpRequest>,
        options as ControllerOptions<NodeHttpRequest> | undefined,
      );
    },

    delete(path: string, optionsOrHandler: unknown, handler?: unknown): NodeHttpApplication<T> {
      registerMethod("DELETE", path, optionsOrHandler, handler);
      return appInstance;
    },

    get(path: string, optionsOrHandler: unknown, handler?: unknown): NodeHttpApplication<T> {
      registerMethod("GET", path, optionsOrHandler, handler);
      return appInstance;
    },

    group(
      prefix: string,
      optionsOrConfigure: unknown,
      configure?: unknown,
    ): NodeHttpApplication<T> {
      assertNotStarted("register route groups");
      routeActions.push((routes) => {
        if (typeof optionsOrConfigure === "function") {
          routes.group(
            prefix,
            optionsOrConfigure as (routes: RouteRegistry<NodeHttpRequest>) => void,
          );
        } else if (typeof configure === "function") {
          routes.group(
            prefix,
            optionsOrConfigure as RouteGroupOptions<NodeHttpRequest>,
            configure as (routes: RouteRegistry<NodeHttpRequest>) => void,
          );
        }
      });
      return appInstance;
    },

    head(path: string, optionsOrHandler: unknown, handler?: unknown): NodeHttpApplication<T> {
      registerMethod("HEAD", path, optionsOrHandler, handler);
      return appInstance;
    },

    on(
      methods: string | readonly string[],
      path: string,
      optionsOrHandler: unknown,
      handler?: unknown,
    ): NodeHttpApplication<T> {
      assertNotStarted("register routes");
      routeActions.push((routes) => {
        if (typeof optionsOrHandler === "function") {
          routes.on(methods, path, optionsOrHandler as RouteHandler<NodeHttpRequest>);
        } else if (typeof handler === "function") {
          routes.on(
            methods,
            path,
            optionsOrHandler as RouteRegistrationOptions<NodeHttpRequest>,
            handler as RouteHandler<NodeHttpRequest>,
          );
        }
      });
      return appInstance;
    },

    options(path: string, optionsOrHandler: unknown, handler?: unknown): NodeHttpApplication<T> {
      registerMethod("OPTIONS", path, optionsOrHandler, handler);
      return appInstance;
    },

    patch(path: string, optionsOrHandler: unknown, handler?: unknown): NodeHttpApplication<T> {
      registerMethod("PATCH", path, optionsOrHandler, handler);
      return appInstance;
    },

    post(path: string, optionsOrHandler: unknown, handler?: unknown): NodeHttpApplication<T> {
      registerMethod("POST", path, optionsOrHandler, handler);
      return appInstance;
    },

    put(path: string, optionsOrHandler: unknown, handler?: unknown): NodeHttpApplication<T> {
      registerMethod("PUT", path, optionsOrHandler, handler);
      return appInstance;
    },

    registerController(controller: unknown, options?: unknown): NodeHttpApplication<T> {
      assertNotStarted("register controllers");
      routeActions.push((routes, container) => {
        const opts = (options ?? {}) as ControllerOptions<NodeHttpRequest>;
        registerController(routes, controller as ControllerDefinition<NodeHttpRequest>, {
          ...opts,
          container: opts.container ?? container,
        });
      });
      return appInstance;
    },
  });

  return appInstance;
}

export const createApplication = createNodeHttpApplication;

/**
 * Create a batteries-included RovixJS HTTP application with minimal configuration
 * and full access to advanced framework overrides.
 */
export function createApp<T = unknown>(options: CreateAppOptions<T> = {}): NodeHttpApplication<T> {
  const environment = resolveDefaultEnvironment(options.environment);
  const envHost = typeof process !== "undefined" ? process.env["HOST"] : undefined;
  const envPort = typeof process !== "undefined" ? parseEnvPort(process.env["PORT"]) : undefined;
  const envCorsOrigin = typeof process !== "undefined" ? process.env["CORS_ORIGIN"] : undefined;

  const host =
    options.host ?? options.http?.host ?? (envHost && envHost.length > 0 ? envHost : "127.0.0.1");
  const port = options.port ?? options.http?.port ?? envPort ?? 3000;

  let observabilityManager: ObservabilityManager | undefined;
  let observabilityMiddleware: HttpMiddleware<RouteContext<NodeHttpRequest>> | undefined;

  if (options.observability === false) {
    observabilityMiddleware = undefined;
  } else if (typeof options.observability === "function") {
    observabilityMiddleware = options.observability;
  } else if (
    typeof options.observability === "object" &&
    "tracer" in options.observability &&
    "metrics" in options.observability
  ) {
    observabilityMiddleware = createObservabilityMiddleware(options.observability);
  } else {
    observabilityManager = createObservabilityManager(
      typeof options.observability === "object" ? options.observability : {},
    );
    observabilityMiddleware = createObservabilityMiddleware(observabilityManager);
  }

  let managedRateLimitStore: RateLimitStore | undefined;
  const appMiddleware: (
    RouteMiddleware<NodeHttpRequest> | HttpMiddleware<RouteContext<NodeHttpRequest>>
  )[] = [];

  if (options.security !== false) {
    const securityConfig = typeof options.security === "object" ? options.security : {};

    let resolvedCors: CorsOptions | false | undefined;
    if (options.cors === false || securityConfig.cors === false) {
      resolvedCors = false;
    } else if (options.cors === true) {
      resolvedCors = {};
    } else if (options.cors !== undefined) {
      resolvedCors = options.cors;
    } else if (securityConfig.cors !== undefined) {
      resolvedCors = securityConfig.cors;
    } else if (envCorsOrigin !== undefined && envCorsOrigin.trim().length > 0) {
      resolvedCors = { credentials: true, origin: envCorsOrigin.trim() };
    }

    let resolvedRateLimit: RateLimitOptions<RouteContext<NodeHttpRequest>> | false | undefined;
    if (options.rateLimit === false || securityConfig.rateLimit === false) {
      resolvedRateLimit = false;
    } else if (options.rateLimit === true) {
      managedRateLimitStore = new MemoryRateLimitStore();
      resolvedRateLimit = { maxRequests: 100, store: managedRateLimitStore, windowMs: 60_000 };
    } else if (options.rateLimit !== undefined) {
      if (options.rateLimit.store === undefined) {
        managedRateLimitStore = new MemoryRateLimitStore();
        resolvedRateLimit = { ...options.rateLimit, store: managedRateLimitStore };
      } else {
        resolvedRateLimit = options.rateLimit;
      }
    } else if (securityConfig.rateLimit !== undefined) {
      if (securityConfig.rateLimit.store === undefined) {
        managedRateLimitStore = new MemoryRateLimitStore();
        resolvedRateLimit = { ...securityConfig.rateLimit, store: managedRateLimitStore };
      } else {
        resolvedRateLimit = securityConfig.rateLimit;
      }
    }

    appMiddleware.push(
      securityPreset<RouteContext<NodeHttpRequest>>({
        ...(resolvedCors !== undefined ? { cors: resolvedCors } : {}),
        headers: securityConfig.headers ?? {},
        ...(resolvedRateLimit !== undefined ? { rateLimit: resolvedRateLimit } : {}),
      }),
    );
  }

  if (options.requestTimeoutMs !== undefined) {
    appMiddleware.push(requestTimeout<RouteContext<NodeHttpRequest>>(options.requestTimeoutMs));
  }

  const resolvedBodyParser = options.bodyParser ?? true;
  if (resolvedBodyParser === true || typeof resolvedBodyParser === "object") {
    appMiddleware.push(
      bodyParser<RouteContext<NodeHttpRequest>>(
        typeof resolvedBodyParser === "object" ? resolvedBodyParser : undefined,
      ),
    );
  }

  if (options.middleware !== undefined) {
    appMiddleware.push(...options.middleware);
  }

  const resolvedErrorHandler =
    options.errorHandler ??
    options.http?.handleRequestError ??
    createHttpErrorHandler({
      environment,
      ...(options.logger !== undefined
        ? {
            logger: (event: ErrorLogEvent) => {
              if (event.level === "warn") {
                options.logger?.warn?.({
                  event: "http.request.error",
                  state: event.correlationId,
                });
              } else {
                options.logger?.error?.({
                  event: "http.request.error",
                  state: event.correlationId,
                });
              }
            },
          }
        : {}),
    });

  return createNodeHttpApplication<T>({
    bodyParser: false,
    ...(options.configuration !== undefined ? { configuration: options.configuration } : {}),
    ...(options.controllers !== undefined ? { controllers: options.controllers } : {}),
    environment,
    ...(options.features !== undefined ? { features: options.features } : {}),
    ...(options.gracefulShutdown !== undefined
      ? { gracefulShutdown: options.gracefulShutdown }
      : {}),
    ...(options.handler !== undefined ? { handler: options.handler } : {}),
    http: {
      ...options.http,
      handleRequestError: resolvedErrorHandler,
      host,
      port,
    },
    initialize: async (context) => {
      if (observabilityManager !== undefined) {
        const manager = observabilityManager;
        context.registerResource({
          dispose: () => manager.shutdown(),
          name: "observability:manager",
        });
      }
      if (managedRateLimitStore !== undefined && managedRateLimitStore.dispose !== undefined) {
        const store = managedRateLimitStore;
        context.registerResource({
          dispose: () => store.dispose?.(),
          name: "security:rate-limit-store",
        });
      }
      await options.initialize?.(context);
    },
    ...(options.logger !== undefined ? { logger: options.logger } : {}),
    middleware: appMiddleware,
    ...(observabilityMiddleware !== undefined ? { observability: observabilityMiddleware } : {}),
    ...(options.overrides !== undefined ? { overrides: options.overrides } : {}),
    ...(options.providers !== undefined ? { providers: options.providers } : {}),
    ...(options.rollbackTimeoutMs !== undefined
      ? { rollbackTimeoutMs: options.rollbackTimeoutMs }
      : {}),
    ...(options.router !== undefined ? { router: options.router } : {}),
    ...(options.routes !== undefined ? { routes: options.routes } : {}),
    ...(options.shutdownTimeoutMs !== undefined
      ? { shutdownTimeoutMs: options.shutdownTimeoutMs }
      : {}),
  });
}

export function defineFeature<
  TContext = unknown,
  TController extends object = object,
  TRoutes extends Record<string, unknown> = Record<string, unknown>,
>(
  definition: Omit<FeatureDefinition<TContext>, "routes"> & {
    readonly routes: {
      readonly controller: ClassConstructor<TController>;
      readonly prefix?: string;
      readonly routes: TypedFeatureRoutesRecord<TController, TRoutes>;
    };
  },
): FeatureDefinition<TContext>;
export function defineFeature<
  TContext = unknown,
  TRouteMap extends Record<string, unknown> = Record<string, unknown>,
>(
  definition: Omit<FeatureDefinition<TContext, RouteRegistry<NodeHttpRequest>>, "routes"> & {
    readonly routes?:
      | {
          readonly controller?: undefined;
          readonly prefix?: string;
          readonly routes: TypedFeatureRoutesRecord<never, TRouteMap>;
        }
      | ((routes: RouteRegistry<NodeHttpRequest>, container: Container) => void)
      | undefined;
  },
): FeatureDefinition<TContext, RouteRegistry<NodeHttpRequest>>;
export function defineFeature<TContext = unknown>(
  definition: Omit<FeatureDefinition<TContext, RouteRegistry<NodeHttpRequest>>, "routes"> & {
    readonly routes?: unknown;
  },
): FeatureDefinition<TContext, RouteRegistry<NodeHttpRequest>> {
  return defineCoreFeature(
    definition as Parameters<typeof defineCoreFeature>[0],
  ) as FeatureDefinition<TContext, RouteRegistry<NodeHttpRequest>>;
}

export {
  createRouter,
  defineController,
  registerController,
  type ClassConstructor,
  type ControllerActionDefinition,
  type ControllerActionKeys,
  type ControllerActionMap,
  type ControllerActionOptions,
  type ControllerDefinition,
  type ControllerOptions,
  type ControllerRoutes,
  type ExtractParamNames,
  type ExtractRouteKeyPath,
  type ExtractRouteParams,
  type HandlerContext,
  type HttpRouter,
  type InferMiddlewareValidatedData,
  type InferRouteValidatedData,
  type InferSchemaValidatedData,
  type RouteContext,
  type RouteGroupOptions,
  type RouteHandler,
  type RouteInfo,
  type RouteMatch,
  type RouteMetadata,
  type RouteMiddleware,
  type RouteParameters,
  type RouteParameterValue,
  type RouteRegistrationOptions,
  type RouteRegistry,
  type RouteSchemaDefinition,
  type RouterOptions,
  type TypedControllerRouteMap,
} from "@rovixjs/router";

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
  ValidationError,
  createHttpErrorHandler,
  createValidationMiddleware,
  getStatusTitle,
  getValidatedData,
  validateRequest,
  type CreateHttpErrorHandlerOptions,
  type ErrorLogEvent,
  type HttpErrorOptions,
  type InferSchemaOutput,
  type ProblemDetails,
  type RequestValidationOptions,
  type SchemaValidator,
  type StandardSchemaV1,
  type TypedHttpResponse,
  type ValidatedRequestData,
  type ValidationIssue,
  type ValidationMiddleware,
  type ValidationResult,
  type ValidationSchema,
  type ValidatorFunction,
} from "@rovixjs/http";

export {
  empty,
  emptyResponse,
  html,
  htmlResponse,
  HttpResponse,
  json,
  jsonResponse,
  parseQueryString,
  redirect,
  redirectResponse,
  stream,
  streamResponse,
  text,
  textResponse,
  type HttpResponseInit,
} from "@rovixjs/http";

export {
  DEFAULT_MAX_BODY_BYTES,
  DEFAULT_MAX_FIELDS,
  DEFAULT_MAX_FIELDS_SIZE,
  DEFAULT_MAX_FILE_SIZE,
  DEFAULT_MAX_FILES,
  DEFAULT_MAX_MULTIPART_BYTES,
  bodyParser,
  createBodyParserMiddleware,
  getCachedBody,
  isJsonMediaType,
  isMultipartMediaType,
  isTextMediaType,
  isUrlEncodedMediaType,
  parseMediaType,
  parseMultipartBuffer,
  parseRequestBody,
  readBodyBuffer,
  readJsonBody,
  readMultipartBody,
  readTextBody,
  readUrlEncodedBody,
  sanitizeFilename,
  setCachedBody,
  validateMultipartBoundary,
  type BodyParserOptions,
  type BodyReaderOptions,
  type JsonBodyOptions,
  type MultipartBodyOptions,
  type MultipartData,
  type MultipartFile,
  type MultipartOptions,
  type ParseBodyOptions,
  type ParsedMediaType,
  type TextBodyOptions,
  type UrlEncodedBodyOptions,
} from "@rovixjs/http";

export {
  createPaginationMeta,
  normalizePagination,
  paginate,
  parsePaginationQuery,
  redactSecrets,
  type NormalizedPagination,
  type PaginatedResult,
  type PaginationInput,
  type PaginationMeta,
} from "@rovixjs/http";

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
} from "@rovixjs/http";

export {
  MemoryRateLimitStore,
  RedisRateLimitStore,
  type MemoryRateLimitStoreOptions,
  type RateLimitFailureMode,
  type RateLimitOptions,
  type RateLimitResult,
  type RateLimitStore,
  type RedisClientLike,
  type RedisRateLimitStoreOptions,
} from "@rovixjs/security";
