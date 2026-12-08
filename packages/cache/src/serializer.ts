import { CacheSerializationError } from "./errors.js";

import type { CacheSerializer } from "./contracts.js";

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/**
 * Strips prototype-pollution keys from deserialized JSON structures recursively.
 */
export function sanitizeDeserializedValue<T>(value: T): T {
  if (value === null || typeof value !== "object") {
    return value;
  }

  if (Array.isArray(value)) {
    const cleaned = value.map((item: unknown) => sanitizeDeserializedValue(item));
    return cleaned as unknown as T;
  }

  const cleanObj = Object.create(null) as Record<string, unknown>;
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.has(key)) {
      continue;
    }
    cleanObj[key] = sanitizeDeserializedValue(val);
  }
  return cleanObj as T;
}

function assertSerializable(value: unknown, seen = new WeakSet()): void {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    if (typeof value === "number" && !Number.isFinite(value)) {
      throw new CacheSerializationError(
        "Cannot cache non-finite numbers (NaN or Infinity) as JSON.",
      );
    }
    return;
  }

  if (
    value === undefined ||
    typeof value === "function" ||
    typeof value === "symbol" ||
    typeof value === "bigint"
  ) {
    throw new CacheSerializationError(
      `Cannot JSON-serialize cache value of type "${typeof value}".`,
    );
  }

  if (typeof value === "object") {
    if (seen.has(value)) {
      throw new CacheSerializationError("Cannot serialize circular object reference in cache.");
    }
    seen.add(value);
    if (Array.isArray(value)) {
      for (const item of value) {
        assertSerializable(item, seen);
      }
      return;
    }
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (FORBIDDEN_KEYS.has(k)) {
        throw new CacheSerializationError(
          `Refusing to serialize forbidden prototype key "${k}" into cache.`,
        );
      }
      if (v !== undefined) {
        assertSerializable(v, seen);
      }
    }
  }
}

export function createSafeJsonSerializer<T = unknown>(): CacheSerializer<T> {
  return Object.freeze({
    deserialize(raw: string): T {
      if (typeof raw !== "string" || raw.length === 0) {
        throw new CacheSerializationError("Cannot deserialize empty cache payload.");
      }
      try {
        const parsed: unknown = JSON.parse(raw);
        return sanitizeDeserializedValue(parsed) as T;
      } catch (cause) {
        if (cause instanceof CacheSerializationError) {
          throw cause;
        }
        throw new CacheSerializationError("Failed to deserialize cached JSON payload.", cause);
      }
    },

    serialize(value: T): string {
      assertSerializable(value);
      try {
        const encoded = JSON.stringify(value);
        if (typeof encoded !== "string") {
          throw new CacheSerializationError("JSON serialization produced no output.");
        }
        return encoded;
      } catch (cause) {
        if (cause instanceof CacheSerializationError) {
          throw cause;
        }
        throw new CacheSerializationError("Failed to serialize cache value as JSON.", cause);
      }
    },
  });
}
