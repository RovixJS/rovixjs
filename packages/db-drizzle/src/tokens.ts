import {
  getDatabaseConnectionToken,
  getDatabaseToken,
  type DatabaseConnection,
} from "@rovixjs/database";

import type { DrizzleDatabaseLike } from "./contracts.js";
import type { Token } from "@rovixjs/core";

export function getDrizzleToken<TDatabase = DrizzleDatabaseLike>(
  name = "default",
): Token<TDatabase> {
  return getDatabaseToken<TDatabase>(name);
}

export function getDrizzleConnectionToken<TDatabase = DrizzleDatabaseLike>(
  name = "default",
): Token<DatabaseConnection<TDatabase>> {
  return getDatabaseConnectionToken<TDatabase>(name);
}
