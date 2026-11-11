import { DatabaseDisposalError } from "./errors.js";
import { redactDatabaseError, redactDatabaseSecrets } from "./redact.js";
import { normalizeConnectionName } from "./tokens.js";

import type {
  DatabaseConnection,
  DatabaseHealthStatus,
  DatabaseKind,
  DatabaseLifecycleState,
} from "./contracts.js";

export interface CreateDatabaseConnectionOptions<TClient> {
  readonly client: TClient;
  readonly close: (signal?: AbortSignal) => Promise<void> | void;
  readonly initialState?: DatabaseLifecycleState | undefined;
  readonly kind: DatabaseKind;
  readonly name: string;
  readonly ping?:
    ((signal?: AbortSignal) => Promise<DatabaseHealthStatus> | DatabaseHealthStatus) | undefined;
}

export function createDatabaseConnection<TClient>(
  options: CreateDatabaseConnectionOptions<TClient>,
): DatabaseConnection<TClient> {
  const name = normalizeConnectionName(options.name);
  let state: DatabaseLifecycleState = options.initialState ?? "connected";
  let closePromise: Promise<void> | undefined;

  const connection: DatabaseConnection<TClient> = {
    get client(): TClient {
      return options.client;
    },

    get kind(): DatabaseKind {
      return options.kind;
    },

    get name(): string {
      return name;
    },

    get state(): DatabaseLifecycleState {
      return state;
    },

    close(signal?: AbortSignal): Promise<void> {
      if (closePromise !== undefined) {
        return closePromise;
      }

      if (state === "disconnected") {
        return Promise.resolve();
      }

      state = "disconnecting";

      closePromise = (async () => {
        try {
          await options.close(signal);
          state = "disconnected";
        } catch (cause) {
          state = "failed";
          throw new DatabaseDisposalError(
            `Failed to close database connection "${name}": ${redactDatabaseError(cause)}`,
            {
              cause,
              connectionName: name,
            },
          );
        }
      })();

      return closePromise;
    },

    async ping(signal?: AbortSignal): Promise<DatabaseHealthStatus> {
      const timestamp = Date.now();

      if (state === "disconnected") {
        return Object.freeze({
          latencyMs: 0,
          message: `Database connection "${name}" is disconnected.`,
          name,
          status: "unavailable" as const,
          timestamp,
        });
      }

      if (state === "failed") {
        return Object.freeze({
          latencyMs: 0,
          message: `Database connection "${name}" is in a failed state.`,
          name,
          status: "unavailable" as const,
          timestamp,
        });
      }

      if (signal?.aborted === true) {
        return Object.freeze({
          error: "AbortError",
          latencyMs: 0,
          message: `Health check aborted for database connection "${name}".`,
          name,
          status: "unhealthy" as const,
          timestamp,
        });
      }

      const start = performance.now();

      if (options.ping === undefined) {
        const latencyMs = Math.max(0, Math.round((performance.now() - start) * 100) / 100);
        return Object.freeze({
          latencyMs,
          message: "Database connection is ready (default ping).",
          name,
          status: "healthy" as const,
          timestamp,
        });
      }

      try {
        const customStatus = await options.ping(signal);
        const latencyMs = Math.max(0, Math.round((performance.now() - start) * 100) / 100);

        return Object.freeze({
          details: customStatus.details,
          error: customStatus.error,
          latencyMs: customStatus.latencyMs > 0 ? customStatus.latencyMs : latencyMs,
          message:
            customStatus.message === undefined
              ? undefined
              : redactDatabaseSecrets(customStatus.message),
          name,
          status: customStatus.status,
          timestamp: customStatus.timestamp > 0 ? customStatus.timestamp : timestamp,
        });
      } catch (cause) {
        const latencyMs = Math.max(0, Math.round((performance.now() - start) * 100) / 100);
        const message = redactDatabaseError(cause);
        const error = cause instanceof Error ? cause.name : "DatabasePingError";

        return Object.freeze({
          error,
          latencyMs,
          message,
          name,
          status: "unhealthy" as const,
          timestamp,
        });
      }
    },
  };

  return connection;
}

export interface CreateUnavailableConnectionOptions {
  readonly adapterName?: string | undefined;
  readonly cause?: unknown;
  readonly kind: DatabaseKind;
  readonly name: string;
}

export function createUnavailableConnection<TClient = unknown>(
  options: CreateUnavailableConnectionOptions,
): DatabaseConnection<TClient> {
  const name = normalizeConnectionName(options.name);
  const errorMessage = redactDatabaseError(options.cause);

  return Object.freeze({
    client: undefined as unknown as TClient,
    close: () => Promise.resolve(),
    kind: options.kind,
    name,
    ping: () =>
      Promise.resolve(
        Object.freeze({
          error: "ConnectionUnavailable",
          latencyMs: 0,
          message: `Database connection "${name}" is unavailable: ${errorMessage}`,
          name,
          status: "unavailable" as const,
          timestamp: Date.now(),
        }),
      ),
    state: "failed" as const,
  });
}
