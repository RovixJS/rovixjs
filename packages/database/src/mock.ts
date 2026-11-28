import { createDatabaseConnection } from "./connection.js";
import { DatabaseConnectionError } from "./errors.js";

import type {
  DatabaseAdapter,
  DatabaseConnection,
  DatabaseConnectionOptions,
  DatabaseHealthStatus,
  DatabaseKind,
} from "./contracts.js";

export interface MockDatabaseClient {
  readonly isMock: true;
  readonly name: string;
  readonly queries: readonly string[];
  query(sql: string): Promise<{ readonly rows: readonly unknown[]; readonly rowCount: number }>;
}

export interface MockDatabaseAdapterOptions<TClient = MockDatabaseClient> {
  readonly client?: TClient | undefined;
  readonly closeError?: Error | undefined;
  readonly connectDelayMs?: number | undefined;
  readonly connectError?: Error | undefined;
  readonly kind?: DatabaseKind | undefined;
  readonly name?: string | undefined;
  readonly pingDelayMs?: number | undefined;
  readonly pingError?: Error | undefined;
  readonly shouldFailClose?: boolean | undefined;
  readonly shouldFailConnect?: boolean | undefined;
  readonly shouldFailPing?: boolean | undefined;
}

export interface MockDatabaseAdapter<
  TClient = MockDatabaseClient,
  TOptions extends DatabaseConnectionOptions = DatabaseConnectionOptions,
> extends DatabaseAdapter<TClient, TOptions> {
  readonly closeCalls: number;
  readonly connectCalls: number;
  readonly lastConnectedOptions: TOptions | undefined;
  readonly pingCalls: number;
}

export function createMockDatabaseAdapter<
  TClient = MockDatabaseClient,
  TOptions extends DatabaseConnectionOptions = DatabaseConnectionOptions,
>(
  adapterOptions: MockDatabaseAdapterOptions<TClient> = {},
): MockDatabaseAdapter<TClient, TOptions> {
  const adapterName = adapterOptions.name ?? "mock";
  const kind = adapterOptions.kind ?? "sql";

  let connectCalls = 0;
  let closeCalls = 0;
  let pingCalls = 0;
  let lastConnectedOptions: TOptions | undefined;

  const recordedQueries: string[] = [];

  const defaultClient: MockDatabaseClient = {
    isMock: true,
    name: adapterName,
    get queries() {
      return Object.freeze([...recordedQueries]);
    },
    query(sql: string) {
      recordedQueries.push(sql);
      return Promise.resolve({ rowCount: 1, rows: [{ result: 1 }] });
    },
  };

  const client = adapterOptions.client ?? (defaultClient as unknown as TClient);

  const adapter: MockDatabaseAdapter<TClient, TOptions> = {
    get closeCalls(): number {
      return closeCalls;
    },

    get connectCalls(): number {
      return connectCalls;
    },

    get kind(): DatabaseKind {
      return kind;
    },

    get lastConnectedOptions(): TOptions | undefined {
      return lastConnectedOptions;
    },

    get name(): string {
      return adapterName;
    },

    get pingCalls(): number {
      return pingCalls;
    },

    async connect(options: TOptions, signal?: AbortSignal): Promise<DatabaseConnection<TClient>> {
      connectCalls += 1;
      lastConnectedOptions = options;

      if (signal?.aborted === true) {
        throw new DatabaseConnectionError("Connection aborted by signal.", {
          connectionName: options.name ?? "default",
        });
      }

      if (adapterOptions.connectDelayMs !== undefined && adapterOptions.connectDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, adapterOptions.connectDelayMs));
      }

      if (adapterOptions.shouldFailConnect === true) {
        throw (
          adapterOptions.connectError ??
          new DatabaseConnectionError(
            `Mock connection failure for "${options.name ?? "default"}"`,
            {
              connectionName: options.name ?? "default",
            },
          )
        );
      }

      const connectionName = options.name ?? "default";

      return createDatabaseConnection<TClient>({
        client,
        close: () => {
          closeCalls += 1;
          if (adapterOptions.shouldFailClose === true) {
            return Promise.reject(
              adapterOptions.closeError ?? new Error(`Mock close error for "${connectionName}"`),
            );
          }
          return Promise.resolve();
        },
        kind,
        name: connectionName,
        ping: async (): Promise<DatabaseHealthStatus> => {
          pingCalls += 1;

          if (adapterOptions.pingDelayMs !== undefined && adapterOptions.pingDelayMs > 0) {
            await new Promise((resolve) => setTimeout(resolve, adapterOptions.pingDelayMs));
          }

          if (adapterOptions.shouldFailPing === true) {
            throw adapterOptions.pingError ?? new Error(`Mock ping error for "${connectionName}"`);
          }

          return {
            latencyMs: 1,
            message: `Mock connection "${connectionName}" healthy.`,
            name: connectionName,
            status: "healthy",
            timestamp: Date.now(),
          };
        },
      });
    },
  };

  return adapter;
}
