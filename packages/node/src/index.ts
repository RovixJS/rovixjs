import {
  createServer,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";

import {
  createApplication,
  type ApplicationInitializationContext,
  type ApplicationOptions,
  type ConfigurationSnapshot,
  type CoreApplication,
} from "@rovixjs-internal/core";
import {
  HttpResponseError,
  HttpServerShutdownError,
  HttpServerStartupError,
  HttpServerStateError,
  resolveHttpServerConfiguration,
  type HttpErrorHandler,
  type HttpHandler,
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

export interface NodeHttpRequest extends HttpRequest {
  readonly raw: IncomingMessage;
}

export type NodeHttpHandler = HttpHandler<NodeHttpRequest>;

export type NodeHttpErrorHandler = HttpErrorHandler<NodeHttpRequest>;

export interface NodeHttpServerOptions extends HttpServerConfigurationInput {
  readonly handleRequestError?: NodeHttpErrorHandler;
  readonly handler: NodeHttpHandler;
  readonly onError?: (cause: unknown) => void;
}

export interface NodeHttpServerAdapter extends HttpServerAdapter {
  readonly nativeServer: Server;
}

export interface NodeHttpApplicationHttpOptions extends HttpServerConfigurationInput {
  readonly handleRequestError?: NodeHttpErrorHandler;
  readonly onError?: (cause: unknown) => void;
}

export interface NodeHttpApplicationOptions<T> extends ApplicationOptions<T> {
  readonly handler: NodeHttpHandler;
  readonly http?: NodeHttpApplicationHttpOptions;
}

export interface NodeHttpApplication<T> extends CoreApplication<T> {
  readonly address: HttpServerAddress | undefined;
  readonly server: NodeHttpServerAdapter;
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
  readonly #configuration: HttpServerConfiguration;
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

  listen(): Promise<HttpServerAddress> {
    if (this.#listenPromise !== undefined) {
      return this.#listenPromise;
    }

    if (this.#state !== "idle") {
      return Promise.reject(new HttpServerStateError("start", this.#state));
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

      writeResponse(response, result);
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

function coreApplicationOptions<T>(
  options: NodeHttpApplicationOptions<T>,
  server: NodeHttpServerAdapter,
): ApplicationOptions<T> {
  return {
    configuration: options.configuration,
    ...(options.features === undefined ? {} : { features: options.features }),
    initialize: async (context: ApplicationInitializationContext<T>) => {
      await options.initialize?.(context);
      context.registerResource({
        dispose: (signal) => server.close(signal),
        name: "http:node-server",
      });
      await server.listen();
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
  };
}

export function createNodeHttpApplication<T>(
  options: NodeHttpApplicationOptions<T>,
): NodeHttpApplication<T> {
  const server = createNodeHttpServer({
    ...options.http,
    handler: options.handler,
  });
  const application = createApplication(coreApplicationOptions(options, server));

  return Object.freeze({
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
    get state(): CoreApplication<T>["state"] {
      return application.state;
    },
    initialize: () => application.initialize(),
    server,
    shutdown: () => application.shutdown(),
  });
}
