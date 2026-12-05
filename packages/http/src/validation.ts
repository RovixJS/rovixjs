import { BadRequestError } from "./errors.js";

import type { HttpMiddleware, HttpRequest, HttpResponse } from "./index.js";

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
    readonly types?: { readonly input: TInput; readonly output: TOutput } | undefined;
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

export type InferSchemaOutput<TSchema> =
  TSchema extends StandardSchemaV1<unknown, infer TOutput>
    ? TOutput
    : TSchema extends ValidationSchema<unknown, infer TOutput>
      ? TOutput
      : TSchema extends ValidatorFunction<infer TOutput>
        ? TOutput
        : TSchema extends { readonly _output: infer TOutput }
          ? TOutput
          : unknown;

function formatDefaultValidationMessage(issues: readonly ValidationIssue[]): string {
  if (issues.length === 0) {
    return "Validation failed.";
  }
  const first = issues[0];
  if (first === undefined) {
    return "Validation failed.";
  }
  const path =
    first.path !== undefined && first.path.length > 0 ? ` at '${first.path.join(".")}'` : "";
  return `Validation failed${path}: ${first.message}`;
}

export class ValidationError extends BadRequestError {
  readonly issues: readonly ValidationIssue[];

  constructor(issues: readonly ValidationIssue[], message?: string) {
    super(message ?? formatDefaultValidationMessage(issues), {
      code: "ROVIX_VALIDATION_ERROR",
      expose: true,
      title: "Bad Request",
    });
    this.name = new.target.name;
    this.issues = Object.freeze([...issues]);
  }
}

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

export interface RequestValidationOptions<
  TBody = unknown,
  TQuery = unknown,
  TParams = unknown,
  THeaders = unknown,
> {
  readonly body?: SchemaValidator<unknown, TBody> | undefined;
  readonly getBody?: ((context: unknown) => unknown) | undefined;
  readonly headers?: SchemaValidator<unknown, THeaders> | undefined;
  readonly params?: SchemaValidator<unknown, TParams> | undefined;
  readonly query?: SchemaValidator<unknown, TQuery> | undefined;
}

export interface ValidatedRequestData<
  TBody = unknown,
  TQuery = unknown,
  TParams = unknown,
  THeaders = unknown,
> {
  readonly body: TBody;
  readonly headers: THeaders;
  readonly params: TParams;
  readonly query: TQuery;
}

export type ValidatedContext<TContext, TValidated> = TContext & {
  readonly validated: TValidated;
};

export interface ValidationMiddleware<
  TContext,
  TBody = unknown,
  TQuery = unknown,
  TParams = unknown,
  THeaders = unknown,
> extends HttpMiddleware<TContext> {
  readonly __validatedType?: ValidatedRequestData<TBody, TQuery, TParams, THeaders>;
}

export type InferValidatedFromOptions<TOptions> =
  TOptions extends RequestValidationOptions<
    infer TBody,
    infer TQuery,
    infer TParams,
    infer THeaders
  >
    ? ValidatedRequestData<TBody, TQuery, TParams, THeaders>
    : ValidatedRequestData;

const validatedStore = new WeakMap<object, ValidatedRequestData>();

export function setValidatedData(context: object, validated: ValidatedRequestData): void {
  validatedStore.set(context, validated);

  if (!Object.isFrozen(context)) {
    const descriptor = Object.getOwnPropertyDescriptor(context, "validated");
    if (descriptor === undefined || descriptor.writable === true) {
      try {
        Object.assign(context as Record<string, unknown>, { validated });
      } catch {
        // Context is not extensible; WeakMap remains authoritative.
      }
    }
  }
}

export function getValidatedData<
  TMiddleware extends {
    readonly __validatedType?: ValidatedRequestData;
  },
>(context: object, middleware: TMiddleware): NonNullable<TMiddleware["__validatedType"]>;
// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
export function getValidatedData<T = ValidatedRequestData>(context: object): T;
export function getValidatedData(context: object, middleware?: unknown): unknown {
  if (middleware === undefined && arguments.length > 1) {
    // Optional typed middleware marker is used purely for compile-time inference.
  }
  const direct = validatedStore.get(context);
  if (direct !== undefined) {
    return direct;
  }

  let proto: unknown = Object.getPrototypeOf(context);
  while (proto !== null && proto !== Object.prototype && typeof proto === "object") {
    const inherited = validatedStore.get(proto);
    if (inherited !== undefined) {
      return inherited;
    }
    proto = Object.getPrototypeOf(proto);
  }

  if (Object.hasOwn(context, "validated")) {
    const val = (context as { validated?: unknown }).validated;
    if (val !== undefined) {
      return val;
    }
  }

  throw new Error("No validated data found for this context.");
}

function parseRawQueryString(queryString: string): Record<string, string | readonly string[]> {
  const result: Record<string, string | readonly string[]> = Object.create(null) as Record<
    string,
    string | readonly string[]
  >;
  if (queryString.length === 0) {
    return result;
  }
  const clean = queryString.startsWith("?") ? queryString.slice(1) : queryString;
  const params = new URLSearchParams(clean);
  params.forEach((value, key) => {
    if (key === "__proto__" || key === "constructor" || key === "prototype") {
      return;
    }
    const existing = result[key];
    if (existing === undefined) {
      result[key] = value;
    } else if (Array.isArray(existing)) {
      result[key] = [...(existing as readonly string[]), value];
    } else {
      result[key] = [existing as string, value];
    }
  });
  return result;
}

function prefixIssues(
  prefix: string,
  issues: readonly ValidationIssue[],
): readonly ValidationIssue[] {
  return issues.map((issue) => ({
    ...issue,
    path: issue.path !== undefined && issue.path.length > 0 ? [prefix, ...issue.path] : [prefix],
  }));
}

export interface ValidationMiddlewareContext {
  readonly body?: unknown;
  readonly params?: Readonly<Record<string, unknown>> | undefined;
  readonly queryString?: string | undefined;
  readonly request?: HttpRequest | undefined;
}

export function createValidationMiddleware<
  TContext extends ValidationMiddlewareContext = ValidationMiddlewareContext,
  TBody = unknown,
  TQuery = unknown,
  TParams = unknown,
  THeaders = unknown,
>(
  options: RequestValidationOptions<TBody, TQuery, TParams, THeaders>,
): ValidationMiddleware<TContext, TBody, TQuery, TParams, THeaders> {
  const bodyValidator = options.body !== undefined ? compileValidator(options.body) : undefined;
  const queryValidator = options.query !== undefined ? compileValidator(options.query) : undefined;
  const paramsValidator =
    options.params !== undefined ? compileValidator(options.params) : undefined;
  const headersValidator =
    options.headers !== undefined ? compileValidator(options.headers) : undefined;

  return async (context, next): Promise<HttpResponse> => {
    const issues: ValidationIssue[] = [];
    let validatedBody = undefined as TBody;
    let validatedQuery = undefined as TQuery;
    let validatedParams = undefined as TParams;
    let validatedHeaders = undefined as THeaders;

    if (bodyValidator !== undefined) {
      let rawBody: unknown;
      if (options.getBody !== undefined) {
        rawBody = await options.getBody(context);
      } else if (context.body !== undefined) {
        rawBody = context.body;
      } else if (
        typeof (context as unknown as { parseBody?: () => Promise<unknown> }).parseBody ===
        "function"
      ) {
        rawBody = await (context as unknown as { parseBody: () => Promise<unknown> }).parseBody();
      }
      const result = await bodyValidator(rawBody);
      if (result.success) {
        validatedBody = result.data;
      } else {
        issues.push(...prefixIssues("body", result.issues));
      }
    }

    if (queryValidator !== undefined) {
      const rawQuery: unknown =
        context.queryString !== undefined
          ? parseRawQueryString(context.queryString)
          : (Object.create(null) as Record<string, unknown>);
      const result = await queryValidator(rawQuery);
      if (result.success) {
        validatedQuery = result.data;
      } else {
        issues.push(...prefixIssues("query", result.issues));
      }
    }

    if (paramsValidator !== undefined) {
      const rawParams: unknown = context.params ?? (Object.create(null) as Record<string, unknown>);
      const result = await paramsValidator(rawParams);
      if (result.success) {
        validatedParams = result.data;
      } else {
        issues.push(...prefixIssues("params", result.issues));
      }
    }

    if (headersValidator !== undefined) {
      const rawHeaders: unknown =
        context.request?.headers ?? (Object.create(null) as Record<string, unknown>);
      const result = await headersValidator(rawHeaders);
      if (result.success) {
        validatedHeaders = result.data;
      } else {
        issues.push(...prefixIssues("headers", result.issues));
      }
    }

    if (issues.length > 0) {
      throw new ValidationError(issues);
    }

    const validated: ValidatedRequestData<TBody, TQuery, TParams, THeaders> = Object.freeze({
      body: validatedBody,
      headers: validatedHeaders,
      params: validatedParams,
      query: validatedQuery,
    });

    setValidatedData(context, validated);

    return next();
  };
}

export async function validateRequest<TOutput>(
  value: unknown,
  validator: SchemaValidator<unknown, TOutput>,
): Promise<TOutput> {
  const compiled = compileValidator(validator);
  const result = await compiled(value);
  if (!result.success) {
    throw new ValidationError(result.issues);
  }
  return result.data;
}
