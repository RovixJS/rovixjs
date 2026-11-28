import type { Token } from "@rovixjs-internal/core";
import type {
  DatabaseConnectionOptions,
  DatabaseHealthStatus,
  DatabaseKind,
} from "@rovixjs-internal/database";

export interface MongooseClientSessionLike {
  abortTransaction?(): Promise<unknown>;
  commitTransaction?(): Promise<unknown>;
  endSession?(): Promise<void> | void;
  startTransaction?(options?: unknown): void;
  withTransaction?<T>(fn: (session: this) => Promise<T>): Promise<T>;
}

export interface MongooseModelLike {
  aggregate?(pipeline?: unknown, options?: unknown): unknown;
  countDocuments?(filter?: unknown, options?: unknown): Promise<number>;
  create?(docs: unknown, options?: unknown): Promise<unknown>;
  deleteMany?(filter?: unknown, options?: unknown): Promise<unknown>;
  deleteOne?(filter?: unknown, options?: unknown): Promise<unknown>;
  find?(filter?: unknown, projection?: unknown, options?: unknown): unknown;
  findById?(id: unknown, projection?: unknown, options?: unknown): unknown;
  findOne?(filter?: unknown, projection?: unknown, options?: unknown): unknown;
  readonly modelName: string;
  readonly schema?: unknown;
  updateMany?(filter?: unknown, update?: unknown, options?: unknown): Promise<unknown>;
  updateOne?(filter?: unknown, update?: unknown, options?: unknown): Promise<unknown>;
  readonly [key: string]: unknown;
}

export type MongooseSchemaLike = unknown;

export interface MongooseModelDefinition<TModel extends MongooseModelLike = MongooseModelLike> {
  readonly collection?: string | undefined;
  readonly name: string;
  readonly schema: MongooseSchemaLike;
  readonly token?: Token<TModel> | undefined;
}

export interface MongooseConnectionLike {
  asPromise?(): Promise<this>;
  close(force?: boolean): Promise<void>;
  readonly db?:
    | {
        admin?(): { ping?(): Promise<unknown> };
        command?(cmd: Readonly<Record<string, unknown>>): Promise<unknown>;
      }
    | undefined;
  destroy?(): Promise<void> | void;
  model(name: string, schema?: unknown, collection?: string): MongooseModelLike;
  readonly models: Record<string, MongooseModelLike>;
  on?(event: string, listener: (...args: unknown[]) => void): this;
  once?(event: string, listener: (...args: unknown[]) => void): this;
  readonly readyState: number;
  startSession?(options?: unknown): Promise<MongooseClientSessionLike>;
  readonly [key: string]: unknown;
}

export interface MongooseConnectionOptions extends DatabaseConnectionOptions {
  readonly authSource?: string | undefined;
  readonly autoIndex?: boolean | undefined;
  readonly connectTimeoutMS?: number | undefined;
  readonly dbName?: string | undefined;
  readonly maxPoolSize?: number | undefined;
  readonly minPoolSize?: number | undefined;
  readonly pass?: string | undefined;
  readonly serverSelectionTimeoutMS?: number | undefined;
  readonly socketTimeoutMS?: number | undefined;
  readonly uri?: string | undefined;
  readonly user?: string | undefined;
  readonly [key: string]: unknown;
}

export interface MongooseInstanceDescriptor<
  TConnection extends MongooseConnectionLike = MongooseConnectionLike,
> {
  readonly close?: ((signal?: AbortSignal) => Promise<void> | void) | undefined;
  readonly connection: TConnection;
  readonly manageConnection?: boolean | undefined;
}

export type MongooseConnectionFactory<
  TConnection extends MongooseConnectionLike = MongooseConnectionLike,
> = (
  options?: MongooseConnectionOptions,
) =>
  | Promise<TConnection | MongooseInstanceDescriptor<TConnection>>
  | TConnection
  | MongooseInstanceDescriptor<TConnection>;

export type MongooseSource<TConnection extends MongooseConnectionLike = MongooseConnectionLike> =
  | string
  | TConnection
  | MongooseInstanceDescriptor<TConnection>
  | MongooseConnectionFactory<TConnection>;

export interface MongooseAdapterOptions<
  TConnection extends MongooseConnectionLike = MongooseConnectionLike,
> {
  readonly connection?: MongooseSource<TConnection> | undefined;
  readonly kind?: DatabaseKind | undefined;
  readonly manageConnection?: boolean | undefined;
  readonly models?: readonly MongooseModelDefinition[] | undefined;
  readonly name?: string | undefined;
  readonly options?: MongooseConnectionOptions | undefined;
  readonly ping?:
    | ((
        connection: TConnection,
        signal?: AbortSignal,
      ) => Promise<DatabaseHealthStatus | undefined> | undefined)
    | undefined;
  readonly uri?: string | undefined;
}

export interface MongooseFeatureOptions<
  TConnection extends MongooseConnectionLike = MongooseConnectionLike,
> extends MongooseAdapterOptions<TConnection> {
  readonly connectionToken?: Token | undefined;
  readonly global?: boolean | undefined;
  readonly optional?: boolean | undefined;
  readonly token?: Token<TConnection> | undefined;
}
