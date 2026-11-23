import { compileValidator, type SchemaValidator, type ValidationIssue } from "./contracts.js";
import { ValidationError } from "./errors.js";

import type { HttpMiddleware, HttpRequest } from "@rovixjs-internal/http";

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

const validatedStore = new WeakMap<object, ValidatedRequestData>();

// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
export function getValidatedData<T = ValidatedRequestData>(context: object): T {
  if ("validated" in context) {
    const val = (context as { validated?: unknown }).validated;
    if (val !== undefined) {
      return val as T;
    }
  }
  const stored = validatedStore.get(context);
  if (stored !== undefined) {
    return stored as T;
  }
  throw new Error("No validated data found for this context.");
}

function parseQueryString(queryString: string): Record<string, string | readonly string[]> {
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

export function createValidationMiddleware<
  TContext extends {
    readonly body?: unknown;
    readonly params?: Readonly<Record<string, unknown>> | undefined;
    readonly queryString?: string | undefined;
    readonly request?: HttpRequest | undefined;
  },
  TBody = unknown,
  TQuery = unknown,
  TParams = unknown,
  THeaders = unknown,
>(options: RequestValidationOptions<TBody, TQuery, TParams, THeaders>): HttpMiddleware<TContext> {
  const bodyValidator = options.body !== undefined ? compileValidator(options.body) : undefined;
  const queryValidator = options.query !== undefined ? compileValidator(options.query) : undefined;
  const paramsValidator =
    options.params !== undefined ? compileValidator(options.params) : undefined;
  const headersValidator =
    options.headers !== undefined ? compileValidator(options.headers) : undefined;

  return async (context, next) => {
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
          ? parseQueryString(context.queryString)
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

    validatedStore.set(context, validated);

    if (!Object.isFrozen(context)) {
      try {
        Object.assign(context as Record<string, unknown>, { validated });
      } catch {
        // Context is not extensible, use getValidatedData(context)
      }
    }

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
