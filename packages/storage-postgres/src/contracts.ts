import type { CoreLogger } from "@rovixjs/core";
import type { DatabaseHealthCheck, DatabaseHealthStatus } from "@rovixjs/database";

export interface PostgresQueryResult<
  TRow extends Record<string, unknown> = Record<string, unknown>,
> {
  readonly rowCount: number | null;
  readonly rows: readonly TRow[];
}

export interface PostgresQueryable {
  query<TRow extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    values?: readonly unknown[],
  ): Promise<PostgresQueryResult<TRow>>;
}

export interface PostgresPoolClientLike extends PostgresQueryable {
  release(err?: Error | boolean): void;
}

export interface PostgresPoolLike extends PostgresQueryable {
  connect(): Promise<PostgresPoolClientLike>;
  end?(): Promise<void>;
}

export interface PostgresStorageOptions {
  readonly connectionString?: string | undefined;
  readonly connectTimeoutMs?: number | undefined;
  readonly host?: string | undefined;
  readonly idleTimeoutMs?: number | undefined;
  readonly logger?: CoreLogger | undefined;
  readonly managePool?: boolean | undefined;
  readonly maxConnections?: number | undefined;
  readonly name?: string | undefined;
  readonly password?: string | undefined;
  readonly pool?: PostgresPoolLike | undefined;
  readonly port?: number | undefined;
  readonly queryTimeoutMs?: number | undefined;
  readonly ssl?: boolean | Readonly<Record<string, unknown>> | undefined;
  readonly tablePrefix?: string | undefined;
  readonly user?: string | undefined;
}

export type PostgresHealthCheck = DatabaseHealthCheck;
export type PostgresHealthStatus = DatabaseHealthStatus;
