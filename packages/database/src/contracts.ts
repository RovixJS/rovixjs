export type DatabaseKind = "sql" | "mongodb" | "custom";

export type DatabaseLifecycleState =
  "disconnected" | "connecting" | "connected" | "disconnecting" | "failed";

export type DatabaseHealthStatusType = "healthy" | "unhealthy" | "unavailable" | "degraded";

export interface DatabaseConnectionOptions {
  readonly connectTimeoutMs?: number | undefined;
  readonly disconnectTimeoutMs?: number | undefined;
  readonly name?: string | undefined;
  readonly optional?: boolean | undefined;
  readonly url?: string | undefined;
}

export interface DatabaseHealthStatus {
  readonly details?: Readonly<Record<string, unknown>> | undefined;
  readonly error?: string | undefined;
  readonly latencyMs: number;
  readonly message?: string | undefined;
  readonly name: string;
  readonly status: DatabaseHealthStatusType;
  readonly timestamp: number;
}

export interface DatabaseHealthCheck {
  readonly name: string;
  check(signal?: AbortSignal): Promise<DatabaseHealthStatus>;
}

export interface DatabaseConnection<TClient = unknown> {
  readonly client: TClient;
  readonly kind: DatabaseKind;
  readonly name: string;
  readonly state: DatabaseLifecycleState;
  close(signal?: AbortSignal): Promise<void>;
  ping(signal?: AbortSignal): Promise<DatabaseHealthStatus>;
}

export interface DatabaseAdapter<TClient = unknown, TOptions = DatabaseConnectionOptions> {
  readonly kind: DatabaseKind;
  readonly name: string;
  connect(options: TOptions, signal?: AbortSignal): Promise<DatabaseConnection<TClient>>;
}

export type IsolationLevel =
  "read-uncommitted" | "read-committed" | "repeatable-read" | "serializable" | "snapshot";

export interface TransactionOptions {
  readonly isolationLevel?: IsolationLevel | undefined;
  readonly maxWaitMs?: number | undefined;
  readonly readOnly?: boolean | undefined;
  readonly timeoutMs?: number | undefined;
}

export interface DatabaseTransactionContext<TTransactionClient = unknown> {
  readonly transaction: TTransactionClient;
}

export interface DatabaseTransactional<TClient = unknown, TResult = unknown> {
  transaction<R = TResult>(
    handler: (tx: TClient) => Promise<R>,
    options?: TransactionOptions,
  ): Promise<R>;
}
