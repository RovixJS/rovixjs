import { type FeatureDefinition } from "@rovixjs/core";
import { createDrizzleFeature, getDrizzleClient, getDrizzleToken } from "@rovixjs/db-drizzle";

import {
  createPostgresDrizzleDescriptor,
  InMemoryPostgresStore,
  type PostgresDrizzleClient,
  type PostgresPoolOptions,
} from "./postgres-store.js";

export const TODO_DB_TOKEN = getDrizzleToken<PostgresDrizzleClient>("default");

export function createTodoDatabaseFeature(
  options: PostgresPoolOptions & {
    readonly optional?: boolean | undefined;
    readonly store?: InMemoryPostgresStore | undefined;
  },
): { readonly feature: FeatureDefinition; readonly store: InMemoryPostgresStore } {
  const store = options.store ?? new InMemoryPostgresStore();
  const { factory } = createPostgresDrizzleDescriptor(options, store);

  const feature = createDrizzleFeature<PostgresDrizzleClient>({
    db: factory,
    name: "default",
    optional: options.optional,
    options: {
      datasourceUrl: options.connectionString,
      optional: options.optional,
    },
  });

  return { feature, store };
}

export { getDrizzleClient };
