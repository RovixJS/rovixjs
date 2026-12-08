import { RovixError } from "@rovixjs/core";

export class CacheError extends RovixError {
  constructor(code: string, message: string, cause?: unknown) {
    super(code, message, {
      category: "resource",
      cause,
    });
  }
}

export class CacheConfigurationError extends CacheError {}

export class CacheSerializationError extends CacheError {
  constructor(message: string, cause?: unknown) {
    super("ROVIX_CACHE_SERIALIZATION_ERROR", message, cause);
  }
}

export class CacheBackendUnavailableError extends CacheError {
  constructor(message: string, cause?: unknown) {
    super("ROVIX_CACHE_BACKEND_UNAVAILABLE", message, cause);
  }
}
