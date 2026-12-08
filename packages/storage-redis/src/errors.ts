import { RovixError } from "@rovixjs/core";

export class RedisError extends RovixError {
  readonly connectionName: string;

  constructor(
    code: string,
    message: string,
    options?: { cause?: unknown; connectionName?: string },
  ) {
    super(code, message, {
      category: "resource",
      cause: options?.cause,
      context: { connectionName: options?.connectionName ?? "default" },
    });
    this.connectionName = options?.connectionName ?? "default";
  }
}

export class RedisConfigurationError extends RedisError {}

export class RedisConnectionError extends RedisError {
  constructor(message: string, options?: { cause?: unknown; connectionName?: string }) {
    super("ROVIX_REDIS_CONNECTION_ERROR", message, options);
  }
}

export class RedisCommandError extends RedisError {
  constructor(message: string, options?: { cause?: unknown; connectionName?: string }) {
    super("ROVIX_REDIS_COMMAND_ERROR", message, options);
  }
}

export class RedisSerializationError extends RedisError {
  constructor(message: string, options?: { cause?: unknown; connectionName?: string }) {
    super("ROVIX_REDIS_SERIALIZATION_ERROR", message, options);
  }
}

export class RedisLockError extends RedisError {}
