import {
  createApplication as createCoreApplication,
  LifecycleStateError,
  type ApplicationContainer,
  type ApplicationInitializationContext,
  type ApplicationOverride,
  type ApplicationState,
  type CompiledProviderGraph,
  type ConfigurationDefinition,
  type ConfigurationSnapshot,
  type CoreApplication,
  type CoreLogger,
  type FeatureDefinition,
  type FeatureOverride,
  type ProviderOverride,
  type ProviderToken,
  type RequestScopeContainer,
} from "@rovixjs/core";
import {
  bodyParser,
  createHttpErrorHandler,
  type BodyParserOptions,
  type HttpErrorHandler,
  type HttpHandler,
  type HttpMiddleware,
  type HttpResponse,
  type HttpServerAddress,
  type HttpServerConfigurationInput,
} from "@rovixjs/http";
import {
  createNodeHttpServer,
  mountApplicationFeatures,
  type NodeHttpApplication,
  type NodeHttpApplicationOptions,
  type NodeHttpHandler,
  type NodeHttpRequest,
  type NodeHttpServerAdapter,
} from "@rovixjs/node";
import {
  createRouter,
  registerController,
  type ControllerDefinition,
  type ControllerOptions,
  type HttpRouter,
  type RouteContext,
  type RouteGroupOptions,
  type RouteHandler,
  type RouteInfo,
  type RouteMiddleware,
  type RouteRegistrationOptions,
  type RouteRegistry,
} from "@rovixjs/router";

import { assertCleanShutdown } from "./assertions.js";
import { createTestClient, type TestClient } from "./client.js";
import { TestHarnessError, TestLifecycleError } from "./errors.js";
import {
  createTestLogger,
  disableFeature,
  overrideValue,
  replaceFeature,
  type TestLogger,
} from "./fakes.js";
import { injectRequest, type InjectRequestOptions, type TestResponse } from "./request.js";

/**
 * Configuration options for {@link createTestApplication}.
 */
export interface TestApplicationOptions<T = unknown> extends NodeHttpApplicationOptions<T> {
  readonly autoInitialize?: boolean | undefined;
  readonly captureLogs?: boolean | undefined;
  readonly environment?: "development" | "production" | "test" | undefined;
}

/**
 * Read-only diagnostic snapshot returned by {@link TestApplication.inspect}.
 */
export interface TestApplicationInspection {
  readonly address: HttpServerAddress | undefined;
  readonly configuration: unknown;
  readonly initializationOrder: readonly string[];
  readonly isDisposed: boolean;
  readonly isListening: boolean;
  readonly routes: readonly RouteInfo[];
  readonly state: ApplicationState;
}

/**
 * Isolated test application preserving full parity with {@link NodeHttpApplication}
 * while supporting socket-free request injection, typed provider overrides,
 * log capture, manifest inspection, and deterministic cleanup verification.
 */
export interface TestApplication<T = unknown> extends NodeHttpApplication<T> {
  readonly client: TestClient;
  readonly isDisposed: boolean;
  readonly logs: TestLogger;

  assertCleanShutdown(): void;
  createRequestScope(): RequestScopeContainer;
  disableFeature(featureName: string): this;
  hasProvider(token: ProviderToken): boolean;
  inject(optionsOrUrl?: InjectRequestOptions | string): Promise<TestResponse>;
  inspect(): TestApplicationInspection;
  overrideFeature(override: FeatureOverride): this;
  overrideProvider(override: ProviderOverride): this;
  overrideValue<TValue>(token: ProviderToken<TValue>, value: TValue): this;
  replaceFeature(featureName: string, replacement: FeatureDefinition): this;
  resolve<TService>(token: ProviderToken<TService>): TService;
  url(path?: string): string;
}

const defaultConfigurationDefinition: ConfigurationDefinition<unknown> = Object.freeze({
  input: Object.freeze(Object.create(null) as Record<string, unknown>),
  validate: (value: unknown) => value,
});

function validateTimeoutOption(name: string, value: number | undefined): void {
  if (value !== undefined && (!Number.isFinite(value) || value < 0)) {
    throw new RangeError(`${name} must be a finite non-negative number.`);
  }
}

/**
 * Create an isolated {@link TestApplication} backed by real RovixJS Core, Router,
 * HTTP, and Node primitives without opening a TCP socket unless `.listen()` is called.
 */
export function createTestApplication<T = unknown>(
  options: TestApplicationOptions<T> = {},
): TestApplication<T> {
  validateTimeoutOption("rollbackTimeoutMs", options.rollbackTimeoutMs);
  validateTimeoutOption("shutdownTimeoutMs", options.shutdownTimeoutMs);

  const autoInitialize = options.autoInitialize ?? true;
  const captureLogs = options.captureLogs ?? true;
  const environment = options.environment ?? "test";
  const testLogger = createTestLogger(
    options.logger !== undefined ? { forwardTo: options.logger } : {},
  );
  const effectiveLogger: CoreLogger | undefined = captureLogs ? testLogger : options.logger;

  let coreApp: CoreApplication<T> | undefined;
  let compiledRouter: HttpRouter<NodeHttpRequest> | undefined;
  let pendingListenOverride: HttpServerConfigurationInput | undefined;
  let listenRequested = false;

  const pendingOverrides: ApplicationOverride[] = [...(options.overrides ?? [])];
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

  const defaultErrorHandler: HttpErrorHandler<NodeHttpRequest> =
    options.http?.handleRequestError ??
    createHttpErrorHandler<NodeHttpRequest>({
      environment,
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

        mountApplicationFeatures(routes, coreApp?.features ?? [], coreApp?.routes ?? [], container);

        for (const action of routeActions) {
          action(routes, container);
        }
      },
      {
        autoHead: options.router?.autoHead ?? true,
        ...options.router,
        container: container ?? coreApp?.container,
        logger: effectiveLogger,
      },
    );

    return compiledRouter;
  };

  const dispatchHandler: NodeHttpHandler = async (request) => {
    if (options.handler !== undefined) {
      return options.handler(request);
    }
    const router = compileAppRouter(coreApp?.container);
    return router.handle(request);
  };

  const server: NodeHttpServerAdapter = createNodeHttpServer({
    ...options.http,
    handleRequestError: defaultErrorHandler,
    handler: dispatchHandler,
  });

  const resolvedConfiguration = (options.configuration ??
    defaultConfigurationDefinition) as ConfigurationDefinition<T>;

  const ensureCoreApp = (): CoreApplication<T> => {
    if (coreApp !== undefined) {
      return coreApp;
    }

    coreApp = createCoreApplication<T>({
      configuration: resolvedConfiguration,
      ...(options.features === undefined ? {} : { features: options.features }),
      initialize: async (context: ApplicationInitializationContext<T>) => {
        compileAppRouter(context.container);
        await options.initialize?.(context);
        context.registerResource({
          dispose: async (signal) => {
            if (server.state !== "idle" && server.state !== "closed") {
              await server.close(signal);
            }
          },
          name: "http:node-server",
        });
        if (listenRequested) {
          await server.listen(pendingListenOverride);
        }
      },
      ...(effectiveLogger === undefined ? {} : { logger: effectiveLogger }),
      ...(pendingOverrides.length > 0 ? { overrides: Object.freeze([...pendingOverrides]) } : {}),
      ...(options.providers === undefined ? {} : { providers: options.providers }),
      ...(options.rollbackTimeoutMs === undefined
        ? {}
        : { rollbackTimeoutMs: options.rollbackTimeoutMs }),
      ...(options.shutdownTimeoutMs === undefined
        ? {}
        : { shutdownTimeoutMs: options.shutdownTimeoutMs }),
    });

    return coreApp;
  };

  const assertNotStarted = (action: string): void => {
    const currentState = coreApp?.state ?? "created";
    if (currentState !== "created") {
      throw new LifecycleStateError(action, currentState);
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

  const inject = async (
    optionsOrUrl: InjectRequestOptions | string = {},
  ): Promise<TestResponse> => {
    const app = ensureCoreApp();
    if (app.state === "created" && autoInitialize) {
      await app.initialize();
    } else if (app.state !== "ready") {
      throw new TestLifecycleError(
        `Cannot inject request while application is in state "${app.state}".`,
      );
    }

    const requestOptions: InjectRequestOptions =
      typeof optionsOrUrl === "string" ? { method: "GET", url: optionsOrUrl } : optionsOrUrl;

    return injectRequest(dispatchHandler, {
      errorHandler: defaultErrorHandler,
      ...requestOptions,
      environment: requestOptions.environment ?? environment,
    });
  };

  const client = createTestClient(
    {
      get address(): HttpServerAddress | undefined {
        return server.address;
      },
      handle: async (request: NodeHttpRequest): Promise<HttpResponse> => {
        const app = ensureCoreApp();
        if (app.state === "created" && autoInitialize) {
          await app.initialize();
        } else if (app.state !== "ready") {
          throw new TestLifecycleError(
            `Cannot handle request while application is in state "${app.state}".`,
          );
        }
        return dispatchHandler(request);
      },
    },
    {
      environment,
    },
  );

  const testApp: TestApplication<T> = Object.freeze({
    get address(): HttpServerAddress | undefined {
      return server.address;
    },
    get client(): TestClient {
      return client;
    },
    get configuration(): ConfigurationSnapshot<T> | undefined {
      return coreApp?.configuration;
    },
    get container(): ApplicationContainer | undefined {
      return coreApp?.container;
    },
    get failure(): CoreApplication<T>["failure"] {
      return coreApp?.failure;
    },
    get features(): CoreApplication<T>["features"] {
      return coreApp?.features ?? Object.freeze([]);
    },
    get isDisposed(): boolean {
      return (
        coreApp?.state === "stopped" &&
        coreApp.failure === undefined &&
        (server.state === "idle" || server.state === "closed")
      );
    },
    get logs(): TestLogger {
      return testLogger;
    },
    get router(): HttpRouter<NodeHttpRequest> {
      return compileAppRouter(coreApp?.container);
    },
    get routes(): CoreApplication<T>["routes"] {
      return coreApp?.routes ?? Object.freeze([]);
    },
    server,
    get state(): ApplicationState {
      return coreApp?.state ?? "created";
    },

    initialize: () => ensureCoreApp().initialize(),
    shutdown: () => ensureCoreApp().shutdown(),

    async close(signal?: AbortSignal): Promise<void> {
      await ensureCoreApp().shutdown();
      if (signal?.aborted === true && server.state !== "idle" && server.state !== "closed") {
        await server.close(signal);
      }
    },

    handle: async (request: NodeHttpRequest): Promise<HttpResponse> => {
      const app = ensureCoreApp();
      if (app.state === "created" && autoInitialize) {
        await app.initialize();
      }
      return dispatchHandler(request);
    },

    inject,

    async listen(port = 0, host = "127.0.0.1"): Promise<HttpServerAddress> {
      const override: HttpServerConfigurationInput = { host, port };
      const app = ensureCoreApp();
      if (app.state === "created") {
        listenRequested = true;
        pendingListenOverride = override;
        await app.initialize();
      }
      return server.listen(override);
    },

    async start(port = 0, host = "127.0.0.1"): Promise<HttpServerAddress> {
      return testApp.listen(port, host);
    },

    url(path = "/"): string {
      const addr = server.address;
      if (addr === undefined) {
        throw new TestLifecycleError(
          "Cannot construct server URL before listen() has bound an address.",
        );
      }
      const normalizedPath = path.startsWith("/") ? path : `/${path}`;
      return `http://${addr.host}:${String(addr.port)}${normalizedPath}`;
    },

    resolve<TService>(token: ProviderToken<TService>): TService {
      const container = coreApp?.container;
      if (container === undefined || coreApp?.state !== "ready") {
        throw new TestLifecycleError(
          `Cannot resolve provider while application is in state "${coreApp?.state ?? "created"}". Call initialize() first.`,
        );
      }
      return container.get(token);
    },

    hasProvider(token: ProviderToken): boolean {
      return coreApp?.container?.has(token) ?? false;
    },

    createRequestScope(): RequestScopeContainer {
      const container = coreApp?.container;
      if (container === undefined || coreApp?.state !== "ready") {
        throw new TestLifecycleError(
          `Cannot create request scope while application is in state "${coreApp?.state ?? "created"}". Call initialize() first.`,
        );
      }
      return container.createRequestScope();
    },

    overrideProvider(override: ProviderOverride): TestApplication<T> {
      assertNotStarted("register provider override");
      pendingOverrides.push(override);
      return testApp;
    },

    overrideFeature(override: FeatureOverride): TestApplication<T> {
      assertNotStarted("register feature override");
      pendingOverrides.push(override);
      return testApp;
    },

    overrideValue<TValue>(token: ProviderToken<TValue>, value: TValue): TestApplication<T> {
      return testApp.overrideProvider(overrideValue(token, value));
    },

    disableFeature(featureName: string): TestApplication<T> {
      return testApp.overrideFeature(disableFeature(featureName));
    },

    replaceFeature(featureName: string, replacement: FeatureDefinition): TestApplication<T> {
      return testApp.overrideFeature(replaceFeature(featureName, replacement));
    },

    inspect(): TestApplicationInspection {
      const graph = coreApp?.container as CompiledProviderGraph | undefined;
      const order =
        graph !== undefined && "initializationOrder" in graph
          ? graph.initializationOrder
          : Object.freeze([]);
      const routerRoutes = compiledRouter !== undefined ? compiledRouter.routes : Object.freeze([]);

      return Object.freeze({
        address: server.address,
        configuration: coreApp?.configuration?.redacted(),
        initializationOrder: order,
        isDisposed: testApp.isDisposed,
        isListening: server.state === "listening",
        routes: routerRoutes,
        state: testApp.state,
      });
    },

    assertCleanShutdown(): void {
      assertCleanShutdown(testApp);
    },

    use(
      ...middleware: readonly (
        RouteMiddleware<NodeHttpRequest> | HttpMiddleware<RouteContext<NodeHttpRequest>>
      )[]
    ): TestApplication<T> {
      assertNotStarted("register middleware");
      globalMiddleware.push(...middleware);
      return testApp;
    },

    all(path: string, optionsOrHandler: unknown, handler?: unknown): TestApplication<T> {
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
      return testApp;
    },

    controller(controller: unknown, ctrlOptions?: unknown): TestApplication<T> {
      return testApp.registerController(
        controller as ControllerDefinition<NodeHttpRequest>,
        ctrlOptions as ControllerOptions<NodeHttpRequest> | undefined,
      );
    },

    delete(path: string, optionsOrHandler: unknown, handler?: unknown): TestApplication<T> {
      registerMethod("DELETE", path, optionsOrHandler, handler);
      return testApp;
    },

    get(path: string, optionsOrHandler: unknown, handler?: unknown): TestApplication<T> {
      registerMethod("GET", path, optionsOrHandler, handler);
      return testApp;
    },

    group(prefix: string, optionsOrConfigure: unknown, configure?: unknown): TestApplication<T> {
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
      return testApp;
    },

    head(path: string, optionsOrHandler: unknown, handler?: unknown): TestApplication<T> {
      registerMethod("HEAD", path, optionsOrHandler, handler);
      return testApp;
    },

    on(
      methods: string | readonly string[],
      path: string,
      optionsOrHandler: unknown,
      handler?: unknown,
    ): TestApplication<T> {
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
      return testApp;
    },

    options(path: string, optionsOrHandler: unknown, handler?: unknown): TestApplication<T> {
      registerMethod("OPTIONS", path, optionsOrHandler, handler);
      return testApp;
    },

    patch(path: string, optionsOrHandler: unknown, handler?: unknown): TestApplication<T> {
      registerMethod("PATCH", path, optionsOrHandler, handler);
      return testApp;
    },

    post(path: string, optionsOrHandler: unknown, handler?: unknown): TestApplication<T> {
      registerMethod("POST", path, optionsOrHandler, handler);
      return testApp;
    },

    put(path: string, optionsOrHandler: unknown, handler?: unknown): TestApplication<T> {
      registerMethod("PUT", path, optionsOrHandler, handler);
      return testApp;
    },

    registerController(controller: unknown, ctrlOptions?: unknown): TestApplication<T> {
      assertNotStarted("register controllers");
      routeActions.push((routes, container) => {
        const opts = (ctrlOptions ?? {}) as ControllerOptions<NodeHttpRequest>;
        registerController(routes, controller as ControllerDefinition<NodeHttpRequest>, {
          ...opts,
          container: opts.container ?? container,
        });
      });
      return testApp;
    },
  });

  return testApp;
}

/**
 * Context passed to {@link withTestApplication} callbacks.
 */
export interface WithTestApplicationContext<T = unknown> {
  readonly app: TestApplication<T>;
  readonly client: TestClient;
  readonly container: ApplicationContainer;
  readonly logs: TestLogger;
  readonly url: (path?: string) => string;
}

/**
 * Options controlling {@link withTestApplication} lifecycle and transport mode.
 */
export interface WithTestApplicationOptions {
  readonly assertCleanShutdown?: boolean | undefined;
  readonly host?: string | undefined;
  readonly listen?: boolean | undefined;
  readonly port?: number | undefined;
}

/**
 * Execute a test callback with an isolated {@link TestApplication} and guarantee
 * deterministic shutdown and cleanup verification even when the callback throws.
 */
export async function withTestApplication<T = unknown, TResult = void>(
  appOptions: TestApplicationOptions<T>,
  fn: (context: WithTestApplicationContext<T>) => Promise<TResult> | TResult,
  runOptions: WithTestApplicationOptions = {},
): Promise<TResult> {
  const app = createTestApplication<T>(appOptions);
  let testError: unknown;
  let hasTestError = false;

  try {
    if (runOptions.listen === true) {
      await app.listen(runOptions.port ?? 0, runOptions.host ?? "127.0.0.1");
    } else {
      await app.initialize();
    }

    const container = app.container;
    if (container === undefined) {
      throw new TestHarnessError(
        "ROVIX_TESTING_LIFECYCLE_ERROR",
        "Application container was not initialized.",
      );
    }

    return await fn({
      app,
      client: app.client,
      container,
      logs: app.logs,
      url: (path) => app.url(path),
    });
  } catch (error) {
    testError = error;
    hasTestError = true;
    throw error;
  } finally {
    let shutdownError: unknown;
    let hasShutdownError = false;

    try {
      await app.shutdown();
      if (runOptions.assertCleanShutdown !== false && !hasTestError) {
        app.assertCleanShutdown();
      }
    } catch (error) {
      shutdownError = error;
      hasShutdownError = true;
    }

    if (hasShutdownError) {
      if (hasTestError) {
        // eslint-disable-next-line no-unsafe-finally
        throw new AggregateError(
          [testError, shutdownError],
          "Test callback failed and application shutdown also threw an error.",
        );
      }
      // eslint-disable-next-line no-unsafe-finally
      throw shutdownError;
    }
  }
}

/**
 * Context passed to {@link withTestServer} callbacks.
 */
export interface WithTestServerContext<T = unknown> {
  readonly address: HttpServerAddress;
  readonly app: NodeHttpApplication<T>;
  readonly baseUrl: string;
  readonly client: TestClient;
  readonly url: (path?: string) => string;
}

/**
 * Boot an existing {@link NodeHttpApplication} on an ephemeral OS port (`127.0.0.1:0` by default),
 * execute `fn` against the real HTTP socket, and guarantee clean shutdown in `finally`.
 */
export async function withTestServer<T = unknown, TResult = void>(
  app: NodeHttpApplication<T>,
  fn: (context: WithTestServerContext<T>) => Promise<TResult> | TResult,
  options: {
    readonly assertCleanShutdown?: boolean | undefined;
    readonly host?: string | undefined;
    readonly port?: number | undefined;
  } = {},
): Promise<TResult> {
  let testError: unknown;
  let hasTestError = false;

  try {
    const address = await app.listen(options.port ?? 0, options.host ?? "127.0.0.1");
    const baseUrl = `http://${address.host}:${String(address.port)}`;
    const client = createTestClient(app, { baseUrl, mode: "http" });

    return await fn({
      address,
      app,
      baseUrl,
      client,
      url: (path = "/") => `${baseUrl}${path.startsWith("/") ? path : `/${path}`}`,
    });
  } catch (error) {
    testError = error;
    hasTestError = true;
    throw error;
  } finally {
    let shutdownError: unknown;
    let hasShutdownError = false;

    try {
      await app.shutdown();
      if (options.assertCleanShutdown !== false && !hasTestError) {
        assertCleanShutdown(app);
      }
    } catch (error) {
      shutdownError = error;
      hasShutdownError = true;
    }

    if (hasShutdownError) {
      if (hasTestError) {
        // eslint-disable-next-line no-unsafe-finally
        throw new AggregateError(
          [testError, shutdownError],
          "Test callback failed and server shutdown also threw an error.",
        );
      }
      // eslint-disable-next-line no-unsafe-finally
      throw shutdownError;
    }
  }
}

export type { BodyParserOptions, HttpHandler, HttpMiddleware };
