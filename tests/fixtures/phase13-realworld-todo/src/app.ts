import { defineProvider } from "@rovixjs/core";
import { createLogger, requestLogger, type Logger } from "@rovixjs/logger-pino";
import { createApp, type CreateAppOptions, type NodeHttpApplication } from "@rovixjs/node";
import {
  createObservabilityManager,
  InMemorySpanExporter,
  type ObservabilityManager,
} from "@rovixjs/observability";
import { type RateLimitOptions } from "@rovixjs/security";

import { CONFIG_TOKEN, resolveTodoConfig, type TodoAppConfig } from "./config.js";
import { createTodoDatabaseFeature } from "./database/connection.js";
import { InMemoryPostgresStore } from "./database/postgres-store.js";
import { createAuthFeature } from "./features/auth/auth.feature.js";
import { createHealthFeature } from "./features/health/health.feature.js";
import {
  createClassTodosFeature,
  createFunctionalTodosFeature,
} from "./features/todos/todos.feature.js";

export interface CreateTodoAppOptions {
  readonly bodyParserMaxBytes?: number | undefined;
  readonly configOverrides?: Partial<TodoAppConfig> | undefined;
  readonly cors?: CreateAppOptions["cors"] | undefined;
  readonly environment?: "development" | "production" | "test" | undefined;
  readonly failOnConnect?: boolean | undefined;
  readonly failOnPing?: boolean | undefined;
  readonly failSqlWithCredentials?: boolean | undefined;
  readonly gracefulShutdown?: boolean | undefined;
  readonly host?: string | undefined;
  readonly logger?: Logger | undefined;
  readonly loggerDestination?: unknown;
  readonly observabilityManager?: ObservabilityManager | undefined;
  readonly optionalDb?: boolean | undefined;
  readonly port?: number | undefined;
  readonly rateLimit?: RateLimitOptions | false | undefined;
  readonly requestTimeoutMs?: number | undefined;
  readonly store?: InMemoryPostgresStore | undefined;
  readonly style?: "class" | "functional" | undefined;
}

export interface CreatedTodoApp {
  readonly app: NodeHttpApplication<TodoAppConfig>;
  readonly config: TodoAppConfig;
  readonly logger: Logger;
  readonly observability: ObservabilityManager;
  readonly spanExporter: InMemorySpanExporter;
  readonly store: InMemoryPostgresStore;
}

export function createTodoApp(options: CreateTodoAppOptions = {}): CreatedTodoApp {
  const { config: validatedConfig, definition: configDef } = resolveTodoConfig(process.env, {
    ...(options.environment !== undefined ? { environment: options.environment } : {}),
    ...(options.host !== undefined ? { host: options.host } : {}),
    ...(options.port !== undefined ? { port: options.port } : {}),
    ...options.configOverrides,
  });

  const store = options.store ?? new InMemoryPostgresStore();

  const spanExporter = new InMemorySpanExporter();
  const obsManager =
    options.observabilityManager ??
    createObservabilityManager({
      serviceName: "phase13-realworld-todo",
      spanExporters: [spanExporter],
    });

  const logger =
    options.logger ??
    createLogger({
      destination: options.loggerDestination,
      level: validatedConfig.environment === "test" ? "silent" : "info",
      name: "todo-api",
      redact: {
        paths: ["password", "token", "authSecret", "databaseUrl", "req.headers.authorization"],
      },
    });

  const { feature: databaseFeature } = createTodoDatabaseFeature({
    connectionString: validatedConfig.databaseUrl,
    failOnConnect: options.failOnConnect,
    failOnPing: options.failOnPing,
    failSqlWithCredentials: options.failSqlWithCredentials,
    optional: options.optionalDb,
    store,
  });

  const authFeature = createAuthFeature();
  const todosFeature =
    options.style === "class"
      ? createClassTodosFeature(authFeature)
      : createFunctionalTodosFeature(authFeature);
  const healthFeature = createHealthFeature(obsManager);

  const app = createApp<TodoAppConfig>({
    bodyParser: {
      maxBytes: options.bodyParserMaxBytes ?? 1_048_576,
    },
    configuration: configDef,
    cors:
      options.cors !== undefined
        ? options.cors
        : {
            allowedHeaders: ["content-type", "authorization"],
            credentials: true,
            methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
            origin: validatedConfig.corsOrigin,
          },
    environment: validatedConfig.environment,
    features: [databaseFeature, healthFeature, authFeature, todosFeature],
    gracefulShutdown: options.gracefulShutdown,
    host: validatedConfig.host,
    initialize(ctx) {
      ctx.registerResource({
        dispose: () => logger.flush(),
        name: "pino:logger",
      });
    },
    logger: logger.asCoreLogger(),
    middleware: [requestLogger({ logger })],
    observability: obsManager,
    port: validatedConfig.port,
    providers: [
      defineProvider({
        provide: CONFIG_TOKEN,
        useValue: validatedConfig,
      }),
    ],
    rateLimit:
      options.rateLimit === false
        ? false
        : (options.rateLimit ?? {
            maxRequests: validatedConfig.rateLimitMaxRequests,
            windowMs: validatedConfig.rateLimitWindowMs,
          }),
    requestTimeoutMs: options.requestTimeoutMs ?? 30_000,
    router: {
      autoHead: true,
      autoOptions: true,
      methodNotAllowed: true,
    },
  });

  return {
    app,
    config: validatedConfig,
    logger,
    observability: obsManager,
    spanExporter,
    store,
  };
}
