import { createToken, type ConfigurationDefinition } from "@rovixjs/core";

export interface TodoAppConfig {
  readonly authSecret: string;
  readonly corsOrigin: string;
  readonly databaseUrl: string;
  readonly environment: "development" | "production" | "test";
  readonly host: string;
  readonly port: number;
  readonly rateLimitMaxRequests: number;
  readonly rateLimitWindowMs: number;
}

export const CONFIG_TOKEN = createToken<TodoAppConfig>("TodoAppConfig");

function parsePort(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim().length === 0) {
    return fallback;
  }
  const num = Number(raw);
  if (!Number.isInteger(num) || num < 0 || num > 65_535) {
    throw new Error(`Invalid PORT configuration: "${raw}".`);
  }
  return num;
}

function parsePositiveInt(raw: string | undefined, fallback: number, name: string): number {
  if (raw === undefined || raw.trim().length === 0) {
    return fallback;
  }
  const num = Number(raw);
  if (!Number.isInteger(num) || num <= 0) {
    throw new Error(`Invalid ${name} configuration: "${raw}".`);
  }
  return num;
}

export function resolveTodoConfig(
  env: NodeJS.ProcessEnv = process.env,
  overrides: Partial<TodoAppConfig> = {},
): {
  readonly config: TodoAppConfig;
  readonly definition: ConfigurationDefinition<TodoAppConfig>;
} {
  const rawEnv = overrides.environment ?? env["NODE_ENV"] ?? "test";
  const environment: TodoAppConfig["environment"] =
    rawEnv === "production" || rawEnv === "development" || rawEnv === "test"
      ? rawEnv
      : "development";

  const input = {
    authSecret:
      overrides.authSecret ?? env["AUTH_SECRET"] ?? "rovix-phase13-dev-secret-minimum-32-chars",
    corsOrigin: overrides.corsOrigin ?? env["CORS_ORIGIN"] ?? "http://localhost:3000",
    databaseUrl:
      overrides.databaseUrl ??
      env["DATABASE_URL"] ??
      "postgresql://postgres:postgres@localhost:5432/rovix_todos?schema=public",
    environment,
    host: overrides.host ?? env["HOST"] ?? "127.0.0.1",
    port: overrides.port ?? parsePort(env["PORT"], 0),
    rateLimitMaxRequests:
      overrides.rateLimitMaxRequests ??
      parsePositiveInt(env["RATE_LIMIT_MAX_REQUESTS"], 100, "RATE_LIMIT_MAX_REQUESTS"),
    rateLimitWindowMs:
      overrides.rateLimitWindowMs ??
      parsePositiveInt(env["RATE_LIMIT_WINDOW_MS"], 60_000, "RATE_LIMIT_WINDOW_MS"),
  };

  const validate = (raw: unknown): TodoAppConfig => {
    const record = raw as Record<string, unknown>;
    const authSecret = record["authSecret"];
    const databaseUrl = record["databaseUrl"];
    const host = record["host"];
    const port = record["port"];
    const corsOrigin = record["corsOrigin"];
    const rateLimitMaxRequests = record["rateLimitMaxRequests"];
    const rateLimitWindowMs = record["rateLimitWindowMs"];

    if (typeof authSecret !== "string" || authSecret.length < 16) {
      throw new Error("AUTH_SECRET must be at least 16 characters long.");
    }
    if (typeof databaseUrl !== "string" || !databaseUrl.includes("://")) {
      throw new Error("DATABASE_URL must be a valid connection URI.");
    }
    if (typeof host !== "string" || host.trim().length === 0) {
      throw new Error("HOST must be a non-empty string.");
    }
    if (typeof port !== "number" || !Number.isInteger(port) || port < 0 || port > 65_535) {
      throw new Error("PORT must be an integer between 0 and 65535.");
    }
    if (typeof corsOrigin !== "string" || corsOrigin.trim().length === 0) {
      throw new Error("CORS_ORIGIN must be a non-empty string.");
    }
    if (typeof rateLimitMaxRequests !== "number" || rateLimitMaxRequests < 1) {
      throw new Error("RATE_LIMIT_MAX_REQUESTS must be >= 1.");
    }
    if (typeof rateLimitWindowMs !== "number" || rateLimitWindowMs < 1) {
      throw new Error("RATE_LIMIT_WINDOW_MS must be >= 1.");
    }

    return {
      authSecret,
      corsOrigin,
      databaseUrl,
      environment,
      host,
      port,
      rateLimitMaxRequests,
      rateLimitWindowMs,
    };
  };

  return {
    config: validate(input),
    definition: {
      input,
      secretPaths: [["authSecret"], ["databaseUrl"]],
      validate,
    },
  };
}

export function createTodoConfigDefinition(
  env: NodeJS.ProcessEnv = process.env,
  overrides: Partial<TodoAppConfig> = {},
): ConfigurationDefinition<TodoAppConfig> {
  return resolveTodoConfig(env, overrides).definition;
}
