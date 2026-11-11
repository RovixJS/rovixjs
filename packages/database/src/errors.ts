import { redactDatabaseSecrets } from "./redact.js";

export interface DatabaseErrorOptions {
  readonly cause?: unknown;
  readonly code?: string | undefined;
  readonly connectionName?: string | undefined;
  readonly diagnostic?: Readonly<Record<string, unknown>> | undefined;
}

export class DatabaseError extends Error {
  readonly code: string;
  readonly connectionName?: string | undefined;
  readonly diagnostic?: Readonly<Record<string, unknown>> | undefined;

  constructor(message: string, options?: DatabaseErrorOptions) {
    const redactedMessage = redactDatabaseSecrets(message);
    super(redactedMessage, options?.cause === undefined ? undefined : { cause: options.cause });
    this.name = new.target.name;
    this.code = options?.code ?? "DATABASE_ERROR";
    this.connectionName = options?.connectionName;
    this.diagnostic =
      options?.diagnostic === undefined ? undefined : Object.freeze({ ...options.diagnostic });
  }

  toDiagnostic(): Readonly<Record<string, unknown>> {
    return Object.freeze({
      code: this.code,
      connectionName: this.connectionName,
      diagnostic: this.diagnostic,
      message: this.message,
      name: this.name,
    });
  }
}

export class DatabaseConnectionError extends DatabaseError {
  constructor(message: string, options?: Omit<DatabaseErrorOptions, "code">) {
    super(message, {
      ...options,
      code: "DATABASE_CONNECTION_ERROR",
    });
  }
}

export class DatabaseInitializationError extends DatabaseError {
  constructor(message: string, options?: Omit<DatabaseErrorOptions, "code">) {
    super(message, {
      ...options,
      code: "DATABASE_INITIALIZATION_ERROR",
    });
  }
}

export class DatabaseDisposalError extends DatabaseError {
  constructor(message: string, options?: Omit<DatabaseErrorOptions, "code">) {
    super(message, {
      ...options,
      code: "DATABASE_DISPOSAL_ERROR",
    });
  }
}

export class DatabaseDuplicateConnectionError extends DatabaseError {
  constructor(connectionName: string) {
    super(`Database connection "${connectionName}" is already registered.`, {
      code: "DATABASE_DUPLICATE_CONNECTION",
      connectionName,
    });
  }
}

export class DatabaseNotFoundError extends DatabaseError {
  constructor(connectionName: string) {
    super(`Database connection "${connectionName}" was not found.`, {
      code: "DATABASE_NOT_FOUND",
      connectionName,
    });
  }
}
