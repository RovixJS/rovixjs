import { ConfigurationValidationError, ConfigurationValueError } from "./errors.js";

export type ConfigurationPathSegment = number | string;
export type ConfigurationPath = readonly ConfigurationPathSegment[];

export type DeepReadonly<T> = T extends (...arguments_: never[]) => unknown
  ? T
  : T extends readonly (infer Element)[]
    ? readonly DeepReadonly<Element>[]
    : T extends object
      ? { readonly [Key in keyof T]: DeepReadonly<T[Key]> }
      : T;

export interface ConfigurationDefinition<T> {
  readonly defaults?: unknown;
  readonly input?: unknown;
  readonly secretPaths?: readonly ConfigurationPath[];
  readonly validate: (input: unknown) => Promise<T> | T;
}

const redactedValue = "[REDACTED]";
const forbiddenKeys = new Set(["__proto__", "constructor", "prototype"]);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }

  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function formatPath(path: ConfigurationPath): string {
  if (path.length === 0) {
    return "<root>";
  }

  return path
    .map((segment, index) =>
      typeof segment === "number" ? `[${String(segment)}]` : `${index === 0 ? "" : "."}${segment}`,
    )
    .join("");
}

function readDataEntries(
  value: Record<string, unknown>,
  path: ConfigurationPath,
): [string, unknown][] {
  const descriptors = Object.getOwnPropertyDescriptors(value);
  const entries: [string, unknown][] = [];

  for (const key of Object.keys(descriptors)) {
    if (forbiddenKeys.has(key)) {
      throw new ConfigurationValueError(formatPath([...path, key]), "uses a forbidden key");
    }

    const descriptor = descriptors[key];

    if (descriptor === undefined || !("value" in descriptor)) {
      throw new ConfigurationValueError(formatPath([...path, key]), "must be a data property");
    }

    entries.push([key, descriptor.value]);
  }

  return entries;
}

function cloneConfigurationValue(
  value: unknown,
  path: ConfigurationPath,
  ancestors: WeakSet<object>,
): unknown {
  if (
    value === null ||
    value === undefined ||
    typeof value === "boolean" ||
    typeof value === "number" ||
    typeof value === "string"
  ) {
    return value;
  }

  if (typeof value !== "object") {
    throw new ConfigurationValueError(formatPath(path), "must contain only data values");
  }

  if (ancestors.has(value)) {
    throw new ConfigurationValueError(formatPath(path), "must not contain cycles");
  }

  ancestors.add(value);

  try {
    if (Array.isArray(value)) {
      return value.map((item, index) => cloneConfigurationValue(item, [...path, index], ancestors));
    }

    if (!isPlainRecord(value)) {
      throw new ConfigurationValueError(
        formatPath(path),
        "must contain only plain objects and arrays",
      );
    }

    const result: Record<string, unknown> = {};

    for (const [key, child] of readDataEntries(value, path)) {
      Object.defineProperty(result, key, {
        configurable: true,
        enumerable: true,
        value: cloneConfigurationValue(child, [...path, key], ancestors),
        writable: true,
      });
    }

    return result;
  } finally {
    ancestors.delete(value);
  }
}

function mergeConfigurationValues(
  defaults: unknown,
  input: unknown,
  path: ConfigurationPath,
): unknown {
  if (input === undefined) {
    return cloneConfigurationValue(defaults, path, new WeakSet());
  }

  if (!isPlainRecord(defaults) || !isPlainRecord(input)) {
    return cloneConfigurationValue(input, path, new WeakSet());
  }

  const result = cloneConfigurationValue(defaults, path, new WeakSet());

  if (!isPlainRecord(result)) {
    return cloneConfigurationValue(input, path, new WeakSet());
  }

  for (const [key, inputValue] of readDataEntries(input, path)) {
    const childPath = [...path, key];
    const defaultValue = Object.hasOwn(result, key) ? result[key] : undefined;
    const mergedValue = mergeConfigurationValues(defaultValue, inputValue, childPath);
    Object.defineProperty(result, key, {
      configurable: true,
      enumerable: true,
      value: mergedValue,
      writable: true,
    });
  }

  return result;
}

function deepFreeze(value: unknown, visited: WeakSet<object>): void {
  if (typeof value !== "object" || value === null || visited.has(value)) {
    return;
  }

  visited.add(value);

  for (const child of Object.values(value)) {
    deepFreeze(child, visited);
  }

  Object.freeze(value);
}

function validateSecretPaths(paths: readonly ConfigurationPath[]): readonly ConfigurationPath[] {
  return Object.freeze(
    paths.map((path) => {
      if (path.length === 0) {
        throw new ConfigurationValueError("<secret path>", "must not target the root");
      }

      for (const segment of path) {
        if (
          (typeof segment === "number" && (!Number.isInteger(segment) || segment < 0)) ||
          (typeof segment === "string" && forbiddenKeys.has(segment))
        ) {
          throw new ConfigurationValueError("<secret path>", "contains an invalid segment");
        }
      }

      return Object.freeze([...path]);
    }),
  );
}

function redactAtPath(root: unknown, path: ConfigurationPath): void {
  let current = root;

  for (let index = 0; index < path.length - 1; index += 1) {
    const segment = path[index];

    if (segment === undefined || typeof current !== "object" || current === null) {
      return;
    }

    current = (current as Record<ConfigurationPathSegment, unknown>)[segment];
  }

  const finalSegment = path.at(-1);

  if (finalSegment === undefined || typeof current !== "object" || current === null) {
    return;
  }

  if (Object.hasOwn(current, finalSegment)) {
    Object.defineProperty(current, finalSegment, {
      configurable: true,
      enumerable: true,
      value: redactedValue,
      writable: true,
    });
  }
}

export class ConfigurationSnapshot<T> {
  readonly #secretPaths: readonly ConfigurationPath[];
  readonly #value: DeepReadonly<T>;

  constructor(value: T, secretPaths: readonly ConfigurationPath[] = []) {
    const cloned = cloneConfigurationValue(value, [], new WeakSet()) as DeepReadonly<T>;
    deepFreeze(cloned, new WeakSet());
    this.#value = cloned;
    this.#secretPaths = validateSecretPaths(secretPaths);
    Object.freeze(this);
  }

  get(): DeepReadonly<T> {
    return this.#value;
  }

  redacted(): unknown {
    const result = cloneConfigurationValue(this.#value, [], new WeakSet());

    for (const path of this.#secretPaths) {
      redactAtPath(result, path);
    }

    deepFreeze(result, new WeakSet());
    return result;
  }

  toJSON(): unknown {
    return this.redacted();
  }
}

export async function createConfigurationSnapshot<T>(
  definition: ConfigurationDefinition<T>,
): Promise<ConfigurationSnapshot<T>> {
  let merged: unknown;

  try {
    merged = mergeConfigurationValues(definition.defaults, definition.input, []);
  } catch (error) {
    if (error instanceof ConfigurationValueError) {
      throw error;
    }

    throw new ConfigurationValueError("<root>", "could not be read safely", error);
  }

  let validated: T;

  try {
    validated = await definition.validate(merged);
  } catch (error) {
    throw new ConfigurationValidationError(error);
  }

  try {
    return new ConfigurationSnapshot(validated, definition.secretPaths);
  } catch (error) {
    if (error instanceof ConfigurationValueError) {
      throw error;
    }

    throw new ConfigurationValueError("<root>", "could not be snapshotted safely", error);
  }
}
