import {
  defineFeature,
  defineProvider,
  type Container,
  type FeatureDefinition,
  type ProviderDefinition,
  type Token,
} from "@rovixjs-internal/core";
import {
  createUnavailableConnection,
  DatabaseConnectionError,
  DatabaseInitializationError,
  normalizeConnectionName,
  redactDatabaseError,
  type DatabaseConnection,
} from "@rovixjs-internal/database";

import { createMongooseAdapter } from "./adapter.js";
import { registerMongooseModel } from "./models.js";
import { getMongooseConnectionToken, getMongooseModelToken, getMongooseToken } from "./tokens.js";

import type {
  MongooseConnectionLike,
  MongooseFeatureOptions,
  MongooseModelDefinition,
  MongooseModelLike,
} from "./contracts.js";

const unavailableSymbol = Symbol.for("rovix.mongoose.unavailable");

export function isMongooseClientAvailable(client: unknown): boolean {
  if (client === null || client === undefined) {
    return false;
  }
  return (client as Record<symbol, unknown>)[unavailableSymbol] !== true;
}

export function isMongooseModelAvailable(model: unknown): boolean {
  if (model === null || model === undefined) {
    return false;
  }
  return (model as Record<symbol, unknown>)[unavailableSymbol] !== true;
}

export function createUnavailableMongooseClient(name: string, cause?: unknown): unknown {
  const message = redactDatabaseError(cause);

  const errorFactory = (): never => {
    throw new DatabaseConnectionError(
      `Mongoose client "${name}" is unavailable because the database connection failed to initialize. Cause: ${message}`,
      { cause, connectionName: name },
    );
  };

  const target = Object.assign(
    () => {
      return errorFactory();
    },
    {
      [unavailableSymbol]: true,
      toString: () => `UnavailableMongooseClient(${name})`,
    },
  );

  return new Proxy(target, {
    apply() {
      return errorFactory();
    },
    get(_t, prop) {
      if (prop === unavailableSymbol) {
        return true;
      }
      if (prop === "then" || prop === "catch" || prop === "finally") {
        return undefined;
      }
      if (prop === "toString") {
        return () => `UnavailableMongooseClient(${name})`;
      }
      if (prop === "toJSON") {
        return () => ({ name, unavailable: true });
      }
      if (typeof prop === "symbol") {
        return undefined;
      }
      return errorFactory();
    },
  });
}

export function createUnavailableMongooseModel(
  modelName: string,
  connectionName: string,
  cause?: unknown,
): unknown {
  const message = redactDatabaseError(cause);

  const errorFactory = (): never => {
    throw new DatabaseConnectionError(
      `Mongoose model "${modelName}" on connection "${connectionName}" is unavailable because the database connection failed to initialize. Cause: ${message}`,
      { cause, connectionName },
    );
  };

  const target = Object.assign(
    () => {
      return errorFactory();
    },
    {
      [unavailableSymbol]: true,
      modelName,
      toString: () => `UnavailableMongooseModel(${connectionName}.${modelName})`,
    },
  );

  return new Proxy(target, {
    apply() {
      return errorFactory();
    },
    get(_t, prop) {
      if (prop === unavailableSymbol) {
        return true;
      }
      if (prop === "then" || prop === "catch" || prop === "finally") {
        return undefined;
      }
      if (prop === "modelName") {
        return modelName;
      }
      if (prop === "toString") {
        return () => `UnavailableMongooseModel(${connectionName}.${modelName})`;
      }
      if (prop === "toJSON") {
        return () => ({ connectionName, modelName, unavailable: true });
      }
      if (typeof prop === "symbol") {
        return undefined;
      }
      return errorFactory();
    },
  });
}

/* eslint-disable @typescript-eslint/no-unnecessary-type-parameters */
export function getMongooseClient<
  TConnection extends MongooseConnectionLike = MongooseConnectionLike,
>(container: Container, name = "default"): TConnection {
  const token = getMongooseToken<TConnection>(name);
  const client = container.get(token);

  if (!isMongooseClientAvailable(client)) {
    throw new DatabaseConnectionError(
      `Mongoose client "${name}" is unavailable because the database connection failed to initialize.`,
      { connectionName: name },
    );
  }

  return client;
}

export function getMongooseModel<TModel extends MongooseModelLike = MongooseModelLike>(
  container: Container,
  modelName: string,
  connectionName = "default",
): TModel {
  const token = getMongooseModelToken<TModel>(modelName, connectionName);
  const model = container.get(token);

  if (!isMongooseModelAvailable(model)) {
    throw new DatabaseConnectionError(
      `Mongoose model "${modelName}" on connection "${connectionName}" is unavailable because the database connection failed to initialize.`,
      { connectionName },
    );
  }

  return model;
}
/* eslint-enable @typescript-eslint/no-unnecessary-type-parameters */

export function createMongooseFeature<
  TConnection extends MongooseConnectionLike = MongooseConnectionLike,
>(options: MongooseFeatureOptions<TConnection>): FeatureDefinition {
  const connectionName = normalizeConnectionName(
    options.name ?? options.options?.name ?? "default",
  );
  const clientToken = options.token ?? getMongooseToken<TConnection>(connectionName);
  const connectionToken =
    options.connectionToken ?? getMongooseConnectionToken<TConnection>(connectionName);
  const isOptional = options.optional === true || options.options?.optional === true;
  const isGlobal = options.global ?? true;

  const adapter = createMongooseAdapter<TConnection>({
    connection: options.connection,
    kind: options.kind,
    manageConnection: options.manageConnection,
    models: options.models,
    name: options.name ?? "mongoose",
    options: options.options,
    ping: options.ping,
    uri: options.uri,
  });

  const connectionOptions = {
    ...(options.options ?? {}),
    name: connectionName,
    optional: isOptional,
  };

  let connectionError: unknown;

  const connectionProvider = defineProvider({
    dispose: async (conn: unknown, signal: AbortSignal) => {
      await (conn as DatabaseConnection<TConnection>).close(signal);
    },
    factory: async () => {
      try {
        return await adapter.connect(connectionOptions);
      } catch (cause) {
        connectionError = cause;
        if (isOptional) {
          return createUnavailableConnection<TConnection>({
            adapterName: adapter.name,
            cause,
            kind: adapter.kind,
            name: connectionName,
          });
        }

        throw new DatabaseInitializationError(
          `Failed to initialize Mongoose database connection "${connectionName}": ${redactDatabaseError(cause)}`,
          {
            cause,
            connectionName,
          },
        );
      }
    },
    provide: connectionToken,
    scope: "singleton",
  });

  const clientProvider = defineProvider({
    factory: (...dependencies: readonly unknown[]) => {
      const conn = dependencies[0] as DatabaseConnection<TConnection>;
      if (conn.state === "failed") {
        return createUnavailableMongooseClient(connectionName, connectionError) as TConnection;
      }
      return conn.client;
    },
    inject: [connectionToken],
    provide: clientToken,
    scope: "singleton",
  });

  const modelDefinitions: readonly MongooseModelDefinition[] = options.models ?? [];
  const modelProviders: ProviderDefinition[] = [];
  const modelExportTokens: Token[] = [];

  for (const def of modelDefinitions) {
    const modelToken = def.token ?? getMongooseModelToken(def.name, connectionName);
    modelExportTokens.push(modelToken);

    const provider = defineProvider({
      factory: (...dependencies: readonly unknown[]) => {
        const client = dependencies[0] as TConnection;
        if (!isMongooseClientAvailable(client)) {
          return createUnavailableMongooseModel(def.name, connectionName, connectionError);
        }
        return registerMongooseModel(client, def);
      },
      inject: [clientToken],
      provide: modelToken,
      scope: "singleton",
    });

    modelProviders.push(provider);
  }

  return defineFeature({
    exports: [clientToken, connectionToken, ...modelExportTokens],
    global: isGlobal,
    name: `database:mongoose:${connectionName}`,
    providers: [
      connectionProvider as unknown as ProviderDefinition,
      clientProvider as unknown as ProviderDefinition,
      ...modelProviders,
    ],
  });
}

export const defineMongooseFeature = createMongooseFeature;
