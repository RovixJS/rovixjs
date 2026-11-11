import type { Token } from "@rovixjs-internal/core";
import type {
  DatabaseConnection,
  DatabaseConnectionOptions,
  DatabaseKind,
} from "@rovixjs-internal/database";

export interface PrismaClientLike {
  $connect(): Promise<void>;
  $disconnect(): Promise<void>;
  $executeRawUnsafe?:
    ((query: string, ...values: readonly unknown[]) => Promise<number>) | undefined;
  $queryRawUnsafe?:
    ((query: string, ...values: readonly unknown[]) => Promise<unknown>) | undefined;
  $runCommandRaw?: ((command: Record<string, unknown>) => Promise<unknown>) | undefined;
  $transaction?: ((...args: readonly unknown[]) => Promise<unknown>) | undefined;
}

export type PrismaClientConstructor<TClient extends PrismaClientLike = PrismaClientLike> = new (
  options?: Record<string, unknown>,
) => TClient;

export type PrismaClientFactory<TClient extends PrismaClientLike = PrismaClientLike> = (
  options?: Record<string, unknown>,
) => Promise<TClient> | TClient;

export type PrismaClientSource<TClient extends PrismaClientLike = PrismaClientLike> =
  TClient | PrismaClientConstructor<TClient> | PrismaClientFactory<TClient>;

export interface PrismaConnectionOptions extends DatabaseConnectionOptions {
  readonly datasourceUrl?: string | undefined;
  readonly log?: readonly ("error" | "info" | "query" | "warn")[] | undefined;
  readonly options?: Readonly<Record<string, unknown>> | undefined;
}

export interface PrismaAdapterOptions<TClient extends PrismaClientLike = PrismaClientLike> {
  readonly client: PrismaClientSource<TClient>;
  readonly kind?: DatabaseKind | undefined;
  readonly name?: string | undefined;
  readonly ping?: ((client: TClient, signal?: AbortSignal) => unknown) | undefined;
}

export interface PrismaFeatureOptions<TClient extends PrismaClientLike = PrismaClientLike> {
  readonly client: PrismaClientSource<TClient>;
  readonly connectionToken?: Token<DatabaseConnection<TClient>> | undefined;
  readonly global?: boolean | undefined;
  readonly kind?: DatabaseKind | undefined;
  readonly name?: string | undefined;
  readonly optional?: boolean | undefined;
  readonly options?: PrismaConnectionOptions | undefined;
  readonly ping?: ((client: TClient, signal?: AbortSignal) => unknown) | undefined;
  readonly token?: Token<TClient> | undefined;
}
