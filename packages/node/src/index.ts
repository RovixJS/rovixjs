import {
  createServer,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";

import {
  createApplication as createCoreApplication,
  LifecycleStateError,
  type ApplicationInitializationContext,
  type ApplicationOverride,
  type ConfigurationDefinition,
  type ConfigurationSnapshot,
  type CoreApplication,
  type CoreLogger,
  type FeatureDefinition,
  type ProviderDefinition,
} from "@rovixjs-internal/core";
import {
  bodyParser,
  createHttpErrorHandler,
  HttpResponseError,
  HttpServerShutdownError,
  HttpServerStartupError,
  HttpServerStateError,
  resolveHttpServerConfiguration,
  type BodyParserOptions,
  type HttpErrorHandler,
  type HttpHandler,
  type HttpMiddleware,
  type HttpRequest,
  type HttpRequestHeaderValue,
  type HttpResponse,
  type HttpResponseHeaderValue,
  type HttpServerAdapter,
  type HttpServerAddress,
  type HttpServerConfiguration,
  type HttpServerConfigurationInput,
  type HttpServerState,
} from "@rovixjs-internal/http";
import {
  createRouter,
  registerController,
  type ClassConstructor,
  type ControllerDefinition,
  type ControllerOptions,
  type ExtractRouteParams,
  type HttpRouter,
  type RouteContext,
  type RouteGroupOptions,
  type RouteHandler,
  type RouteMiddleware,
  type RouteRegistrationOptions,
  type RouteRegistry,
  type RouterOptions,
} from "@rovixjs-internal/router";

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
}

export interface NodeHttpApplicationHttpOptions extends HttpServerConfigurationInput {
  readonly handleRequestError?: NodeHttpErrorHandler | undefined;
  readonly onError?: ((cause: unknown) => void) | undefined;
}

export interface NodeHttpApplicationOptions<T = unknown> {
  readonly bodyParser?: boolean | BodyParserOptions | undefined;
  readonly configuration?: ConfigurationDefinition<T> | undefined;
  readonly features?: readonly FeatureDefinition[] | undefined;
  readonly handler?: NodeHttpHandler | undefined;
  readonly http?: NodeHttpApplicationHttpOptions | undefined;
  readonly initialize?:
    ((context: ApplicationInitializationContext<T>) => Promise<void> | void) | undefined;
  readonly logger?: CoreLogger | undefined;
  readonly observability?: HttpMiddleware<RouteContext<NodeHttpRequest>> | undefined;
  readonly overrides?: readonly ApplicationOverride[] | undefined;
  readonly providers?: readonly (ClassConstructor | ProviderDefinition)[] | undefined;
  readonly rollbackTimeoutMs?: number | undefined;
  readonly router?: RouterOptions<NodeHttpRequest> | undefined;
  readonly routes?: ((routes: RouteRegistry<NodeHttpRequest>) => void) | undefined;
  readonly shutdownTimeoutMs?: number | undefined;
}

export interface NodeHttpApplication<T = unknown> extends CoreApplication<T> {
  readonly address: HttpServerAddress | undefined;
  readonly router: HttpRouter<NodeHttpRequest>;
  readonly server: NodeHttpServerAdapter;

  close(signal?: AbortSignal): Promise<void>;
  handle(request: NodeHttpRequest): Promise<HttpResponse>;
  listen(port?: number, host?: string): Promise<HttpServerAddress>;

  use(
    ...middleware: readonly (
      RouteMiddleware<NodeHttpRequest> | HttpMiddleware<RouteContext<NodeHttpRequest>>
    )[]
  ): this;

  all<TPath extends string = string>(
    path: TPath,
    handler: RouteHandler<NodeHttpRequest, ExtractRouteParams<TPath>>,
  ): this;
  all<TPath extends string = string>(
    path: TPath,
    options: RouteRegistrationOptions<NodeHttpRequest, ExtractRouteParams<TPath>>,
    handler: RouteHandler<NodeHttpRequest, ExtractRouteParams<TPath>>,
  ): this;

  controller(
    controller:
      | ControllerDefinition<NodeHttpRequest>
      | ClassConstructor
      | object
      | ((routes: RouteRegistry<NodeHttpRequest>) => void),
    options?: ControllerOptions<NodeHttpRequest>,
  ): this;

  delete<TPath extends string = string>(
    path: TPath,
    handler: RouteHandler<NodeHttpRequest, ExtractRouteParams<TPath>>,
  ): this;
  delete<TPath extends string = string>(
    path: TPath,
    options: RouteRegistrationOptions<NodeHttpRequest, ExtractRouteParams<TPath>>,
    handler: RouteHandler<NodeHttpRequest, ExtractRouteParams<TPath>>,
  ): this;

  get<TPath extends string = string>(
    path: TPath,
    handler: RouteHandler<NodeHttpRequest, ExtractRouteParams<TPath>>,
  ): this;
  get<TPath extends string = string>(
    path: TPath,
    options: RouteRegistrationOptions<NodeHttpRequest, ExtractRouteParams<TPath>>,
    handler: RouteHandler<NodeHttpRequest, ExtractRouteParams<TPath>>,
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
  head<TPath extends string = string>(
    path: TPath,
    options: RouteRegistrationOptions<NodeHttpRequest, ExtractRouteParams<TPath>>,
    handler: RouteHandler<NodeHttpRequest, ExtractRouteParams<TPath>>,
  ): this;

  on<TPath extends string = string>(
    methods: string | readonly string[],
    path: TPath,
    handler: RouteHandler<NodeHttpRequest, ExtractRouteParams<TPath>>,
  ): this;
  on<TPath extends string = string>(
    methods: string | readonly string[],
    path: TPath,
    options: RouteRegistrationOptions<NodeHttpRequest, ExtractRouteParams<TPath>>,
    handler: RouteHandler<NodeHttpRequest, ExtractRouteParams<TPath>>,
  ): this;

  options<TPath extends string = string>(
    path: TPath,
    handler: RouteHandler<NodeHttpRequest, ExtractRouteParams<TPath>>,
  ): this;
  options<TPath extends string = string>(
    path: TPath,
    options: RouteRegistrationOptions<NodeHttpRequest, ExtractRouteParams<TPath>>,
    handler: RouteHandler<NodeHttpRequest, ExtractRouteParams<TPath>>,
  ): this;

  patch<TPath extends string = string>(
    path: TPath,
    handler: RouteHandler<NodeHttpRequest, ExtractRouteParams<TPath>>,
  ): this;
  patch<TPath extends string = string>(
    path: TPath,
    options: RouteRegistrationOptions<NodeHttpRequest, ExtractRouteParams<TPath>>,
    handler: RouteHandler<NodeHttpRequest, ExtractRouteParams<TPath>>,
  ): this;

  post<TPath extends string = string>(
    path: TPath,
    handler: RouteHandler<NodeHttpRequest, ExtractRouteParams<TPath>>,
  ): this;
  post<TPath extends string = string>(
    path: TPath,
    options: RouteRegistrationOptions<NodeHttpRequest, ExtractRouteParams<TPath>>,
    handler: RouteHandler<NodeHttpRequest, ExtractRouteParams<TPath>>,
  ): this;

  put<TPath extends string = string>(
    path: TPath,
    handler: RouteHandler<NodeHttpRequest, ExtractRouteParams<TPath>>,
  ): this;
  put<TPath extends string = string>(
    path: TPath,
    options: RouteRegistrationOptions<NodeHttpRequest, ExtractRouteParams<TPath>>,
    handler: RouteHandler<NodeHttpRequest, ExtractRouteParams<TPath>>,
  ): this;

  registerController(
    controller:
      | ControllerDefinition<NodeHttpRequest>
      | ClassConstructor
      | object
      | ((routes: RouteRegistry<NodeHttpRequest>) => void),
    options?: ControllerOptions<NodeHttpRequest>,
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

class NodeHttpServerImplementation implements NodeHttpServerAdapter {
  #configuration: HttpServerConfiguration;
  readonly #handleRequestError: NodeHttpErrorHandler | undefined;
  readonly #handler: NodeHttpHandler;
  readonly #onError: ((cause: unknown) => void) | undefined;
  readonly #server: Server;
  #address: HttpServerAddress | undefined;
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
        this.#address = undefined;
        this.#state = "closed";
        return;
      }

      this.#state = "closing";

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

      if (request.method === "HEAD") {
        const headers = result.headers;
        writeResponse(response, {
          statusCode: result.statusCode,
          ...(headers !== undefined ? { headers } : {}),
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
      request.off("aborted", abort);
      response.off("close", abortOnPrematureClose);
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

export function createNodeHttpApplication<T = unknown>(
  options: NodeHttpApplicationOptions<T> = {},
): NodeHttpApplication<T> {
  let pendingListenOverride: HttpServerConfigurationInput | undefined;
  let compiledRouter: HttpRouter<NodeHttpRequest> | undefined;

  const routeActions: ((routes: RouteRegistry<NodeHttpRequest>, container?: unknown) => void)[] =
    [];
  const globalMiddleware: (
    RouteMiddleware<NodeHttpRequest> | HttpMiddleware<RouteContext<NodeHttpRequest>>
  )[] = [];

  if (options.routes !== undefined) {
    const customRoutes = options.routes;
    routeActions.push((routes) => {
      customRoutes(routes);
    });
  }

  const defaultErrorHandler = createHttpErrorHandler({
    environment:
      typeof process !== "undefined" && process.env["NODE_ENV"] === "production"
        ? "production"
        : "development",
  });

  const compileAppRouter = (container?: unknown): HttpRouter<NodeHttpRequest> => {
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

        for (const action of routeActions) {
          action(routes, container);
        }

        if (application.routes.length > 0) {
          for (const fRoute of application.routes) {
            const mws = fRoute.middleware as readonly RouteMiddleware<NodeHttpRequest>[];
            routes.on(
              fRoute.method,
              fRoute.path,
              { middleware: mws },
              fRoute.handler as RouteHandler<NodeHttpRequest>,
            );
          }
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

  const application = createCoreApplication<T>({
    configuration: resolvedConfiguration,
    ...(options.features === undefined ? {} : { features: options.features }),
    initialize: async (context: ApplicationInitializationContext<T>) => {
      compileAppRouter(context.container);
      await options.initialize?.(context);
      context.registerResource({
        dispose: (signal) => server.close(signal),
        name: "http:node-server",
      });
      await server.listen(pendingListenOverride);
    },
    ...(options.logger === undefined ? {} : { logger: options.logger }),
    ...(options.overrides === undefined ? {} : { overrides: options.overrides }),
    ...(options.providers === undefined ? {} : { providers: options.providers }),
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
      await application.shutdown();
      if (signal?.aborted) {
        await server.close(signal);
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

export {
  createRouter,
  defineController,
  registerController,
  type ClassConstructor,
  type ControllerActionDefinition,
  type ControllerActionMap,
  type ControllerActionOptions,
  type ControllerDefinition,
  type ControllerOptions,
  type ExtractParamNames,
  type ExtractRouteParams,
  type HandlerContext,
  type HttpRouter,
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
  type RouterOptions,
} from "@rovixjs-internal/router";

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
} from "@rovixjs-internal/http";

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
  text,
  textResponse,
  type HttpResponseInit,
} from "@rovixjs-internal/http";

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
} from "@rovixjs-internal/http";
