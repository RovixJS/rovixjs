import { DatabaseInitializationError } from "@rovixjs-internal/database";

import type {
  MongooseConnectionLike,
  MongooseModelDefinition,
  MongooseModelLike,
} from "./contracts.js";

// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
export function registerMongooseModel<TModel extends MongooseModelLike = MongooseModelLike>(
  connection: MongooseConnectionLike,
  definition: MongooseModelDefinition,
): TModel {
  if (definition.name in connection.models) {
    return connection.models[definition.name] as TModel;
  }

  if (typeof connection.model === "function") {
    return connection.model(definition.name, definition.schema, definition.collection) as TModel;
  }

  throw new DatabaseInitializationError(
    `Failed to register Mongoose model "${definition.name}": provided connection does not expose a model() method.`,
  );
}

export function registerMongooseModels(
  connection: MongooseConnectionLike,
  definitions?: readonly MongooseModelDefinition[],
): void {
  if (!definitions || definitions.length === 0) {
    return;
  }

  for (const def of definitions) {
    registerMongooseModel(connection, def);
  }
}
