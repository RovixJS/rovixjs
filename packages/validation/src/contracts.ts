export interface ValidationIssue {
  readonly code?: string | undefined;
  readonly message: string;
  readonly path?: readonly (string | number)[] | undefined;
}

export type ValidationResult<T> =
  | { readonly data: T; readonly issues?: undefined; readonly success: true }
  | {
      readonly data?: undefined;
      readonly issues: readonly ValidationIssue[];
      readonly success: false;
    };

export interface StandardSchemaV1Issue {
  readonly message: string;
  readonly path?:
    | ReadonlyArray<string | number | symbol | { readonly key: string | number | symbol }>
    | undefined;
}

export type StandardSchemaV1Result<T> =
  | { readonly issues?: undefined; readonly value: T }
  | { readonly issues: readonly StandardSchemaV1Issue[]; readonly value?: undefined };

export interface StandardSchemaV1<TInput = unknown, TOutput = TInput> {
  readonly "~standard": {
    readonly validate: (
      value: unknown,
    ) => Promise<StandardSchemaV1Result<TOutput>> | StandardSchemaV1Result<TOutput>;
    readonly vendor: string;
    readonly version: 1;
  };
}

export interface ValidationSchema<TInput = unknown, TOutput = TInput> {
  validate(value: unknown): Promise<ValidationResult<TOutput>> | ValidationResult<TOutput>;
}

export type ValidatorFunction<TOutput> = (value: unknown) => Promise<TOutput> | TOutput;

export type SchemaValidator<TInput = unknown, TOutput = TInput> =
  | StandardSchemaV1<TInput, TOutput>
  | ValidationSchema<TInput, TOutput>
  | ValidatorFunction<TOutput>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isStandardSchema(value: unknown): value is StandardSchemaV1 {
  return (
    isRecord(value) &&
    isRecord(value["~standard"]) &&
    typeof value["~standard"]["validate"] === "function"
  );
}

function normalizeStandardPath(
  rawPath: StandardSchemaV1Issue["path"],
): readonly (string | number)[] | undefined {
  if (rawPath === undefined || rawPath.length === 0) {
    return undefined;
  }
  return rawPath.map((segment) => {
    if (typeof segment === "object") {
      return String(segment.key);
    }
    return typeof segment === "number" ? segment : String(segment);
  });
}

export function compileValidator<TOutput>(
  validator: SchemaValidator<unknown, TOutput>,
): (value: unknown) => Promise<ValidationResult<TOutput>> {
  if (isStandardSchema(validator)) {
    return async (value: unknown): Promise<ValidationResult<TOutput>> => {
      const result = await validator["~standard"].validate(value);
      if (result.issues !== undefined && result.issues.length > 0) {
        const issues: ValidationIssue[] = result.issues.map((issue) => ({
          message: issue.message,
          path: normalizeStandardPath(issue.path),
        }));
        return { issues: Object.freeze(issues), success: false };
      }
      return { data: result.value as TOutput, success: true };
    };
  }

  if (isRecord(validator) && typeof validator["validate"] === "function") {
    const schema = validator as unknown as ValidationSchema<unknown, TOutput>;
    return async (value: unknown): Promise<ValidationResult<TOutput>> => {
      return await schema.validate(value);
    };
  }

  if (typeof validator === "function") {
    const fn = validator;
    return async (value: unknown): Promise<ValidationResult<TOutput>> => {
      try {
        const data = await fn(value);
        return { data, success: true };
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : "Validation failed";
        return {
          issues: Object.freeze([{ message }]),
          success: false,
        };
      }
    };
  }

  throw new TypeError(
    "Invalid validator: must be a Standard Schema, a ValidationSchema, or a function.",
  );
}
