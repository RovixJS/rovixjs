import { DatabaseError } from "@rovixjs/database";

export class PostgresStorageError extends DatabaseError {
  constructor(
    code: string,
    message: string,
    options?: { cause?: unknown; connectionName?: string },
  ) {
    super(message, {
      cause: options?.cause,
      code,
      connectionName: options?.connectionName ?? "default",
    });
  }
}

export class PostgresConfigurationError extends PostgresStorageError {}

export class PostgresQueryError extends PostgresStorageError {
  constructor(message: string, options?: { cause?: unknown; connectionName?: string }) {
    super("ROVIX_POSTGRES_QUERY_ERROR", message, options);
  }
}
