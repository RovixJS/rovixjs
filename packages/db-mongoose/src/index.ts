export type {
  MongooseAdapterOptions,
  MongooseClientSessionLike,
  MongooseConnectionFactory,
  MongooseConnectionLike,
  MongooseConnectionOptions,
  MongooseFeatureOptions,
  MongooseInstanceDescriptor,
  MongooseModelDefinition,
  MongooseModelLike,
  MongooseSchemaLike,
  MongooseSource,
} from "./contracts.js";

export { createMongooseAdapter } from "./adapter.js";

export { registerMongooseModel, registerMongooseModels } from "./models.js";

export {
  createMongooseFeature,
  createUnavailableMongooseClient,
  createUnavailableMongooseModel,
  defineMongooseFeature,
  getMongooseClient,
  getMongooseModel,
  isMongooseClientAvailable,
  isMongooseModelAvailable,
} from "./feature.js";

export { getMongooseConnectionToken, getMongooseModelToken, getMongooseToken } from "./tokens.js";
