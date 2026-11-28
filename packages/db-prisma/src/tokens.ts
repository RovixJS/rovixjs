import {
  getDatabaseConnectionToken,
  getDatabaseToken,
  type DatabaseConnection,
} from "@rovixjs-internal/database";

import type { PrismaClientLike } from "./contracts.js";
import type { Token } from "@rovixjs-internal/core";

export function getPrismaToken<TClient = PrismaClientLike>(name = "default"): Token<TClient> {
  return getDatabaseToken<TClient>(name);
}

export function getPrismaConnectionToken<TClient = PrismaClientLike>(
  name = "default",
): Token<DatabaseConnection<TClient>> {
  return getDatabaseConnectionToken<TClient>(name);
}
