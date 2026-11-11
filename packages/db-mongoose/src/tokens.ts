import { createToken, type Token } from "@rovixjs-internal/core";
import {
  getDatabaseConnectionToken,
  getDatabaseToken,
  normalizeConnectionName,
  type DatabaseConnection,
} from "@rovixjs-internal/database";

import type { MongooseConnectionLike, MongooseModelLike } from "./contracts.js";

const modelTokenCache = new Map<string, Token>();

export function getMongooseToken<
  TConnection extends MongooseConnectionLike = MongooseConnectionLike,
>(name = "default"): Token<TConnection> {
  return getDatabaseToken<TConnection>(name);
}

export function getMongooseConnectionToken<
  TConnection extends MongooseConnectionLike = MongooseConnectionLike,
>(name = "default"): Token<DatabaseConnection<TConnection>> {
  return getDatabaseConnectionToken<TConnection>(name);
}

export function getMongooseModelToken<TModel extends MongooseModelLike = MongooseModelLike>(
  modelName: string,
  connectionName = "default",
): Token<TModel> {
  const normalizedConn = normalizeConnectionName(connectionName);
  const normalizedModel = modelName.trim();
  const description = `database.mongoose.model.${normalizedConn}.${normalizedModel}`;
  const existing = modelTokenCache.get(description);
  if (existing !== undefined) {
    return existing as Token<TModel>;
  }
  const token = createToken<TModel>(description);
  modelTokenCache.set(description, token);
  return token;
}
