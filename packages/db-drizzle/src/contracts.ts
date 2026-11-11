import type { Token } from "@rovixjs-internal/core";
import type {
  DatabaseConnection,
  DatabaseConnectionOptions,
  DatabaseKind,
} from "@rovixjs-internal/database";

export interface DrizzleDatabaseLike {
  readonly $client?: unknown;
  readonly execute?: ((query: unknown) => Promise<unknown>) | undefined;
  readonly transaction?: ((...args: readonly unknown[]) => Promise<unknown>) | undefined;
}

export interface DrizzleConnectionOptions extends DatabaseConnectionOptions {
  readonly datasourceUrl?: string | undefined;
  readonly options?: Readonly<Record<string, unknown>> | undefined;
  readonly schema?: unknown;
}

export interface DrizzleInstanceDescriptor<
  TDatabase extends DrizzleDatabaseLike = DrizzleDatabaseLike,
> {
  readonly client?: unknown;
  readonly close?: ((signal?: AbortSignal) => Promise<void> | void) | undefined;
  readonly db: TDatabase;
}

export type DrizzleDatabaseFactory<TDatabase extends DrizzleDatabaseLike = DrizzleDatabaseLike> = (
  options?: DrizzleConnectionOptions,
) =>
  | Promise<TDatabase | DrizzleInstanceDescriptor<TDatabase>>
  | TDatabase
  | DrizzleInstanceDescriptor<TDatabase>;

export type DrizzleSource<TDatabase extends DrizzleDatabaseLike = DrizzleDatabaseLike> =
  TDatabase | DrizzleInstanceDescriptor<TDatabase> | DrizzleDatabaseFactory<TDatabase>;

export interface DrizzleAdapterOptions<
  TDatabase extends DrizzleDatabaseLike = DrizzleDatabaseLike,
> {
  readonly client?: unknown;
  readonly close?: ((signal?: AbortSignal) => Promise<void> | void) | undefined;
  readonly db: DrizzleSource<TDatabase>;
  readonly kind?: DatabaseKind | undefined;
  readonly name?: string | undefined;
  readonly ping?: ((db: TDatabase, signal?: AbortSignal) => unknown) | undefined;
}

export interface DrizzleFeatureOptions<
  TDatabase extends DrizzleDatabaseLike = DrizzleDatabaseLike,
> {
  readonly client?: unknown;
  readonly close?: ((signal?: AbortSignal) => Promise<void> | void) | undefined;
  readonly connectionToken?: Token<DatabaseConnection<TDatabase>> | undefined;
  readonly db: DrizzleSource<TDatabase>;
  readonly global?: boolean | undefined;
  readonly kind?: DatabaseKind | undefined;
  readonly name?: string | undefined;
  readonly optional?: boolean | undefined;
  readonly options?: DrizzleConnectionOptions | undefined;
  readonly ping?: ((db: TDatabase, signal?: AbortSignal) => unknown) | undefined;
  readonly token?: Token<TDatabase> | undefined;
}
