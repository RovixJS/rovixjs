import { JobConfigurationError, JobValidationError } from "./errors.js";
import { sanitizeJobValue, validateIdentifier } from "./redact.js";

import type {
  JobDefinition,
  JobDefinitionOptions,
  JobExecutionContext,
  JobHandlerClass,
  JobPayloadValidator,
  StandardSchemaV1,
} from "./contracts.js";

export function isStandardSchema<T = unknown>(
  value: unknown,
): value is StandardSchemaV1<unknown, T> {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const std = (value as { readonly "~standard"?: unknown })["~standard"];
  return (
    typeof std === "object" &&
    std !== null &&
    (std as { readonly version?: unknown }).version === 1 &&
    typeof (std as { readonly validate?: unknown }).validate === "function"
  );
}

export function isJobClass(value: unknown): value is JobHandlerClass {
  if (typeof value !== "function") {
    return false;
  }
  const proto = value.prototype as { handle?: unknown } | undefined;
  return proto !== undefined && typeof proto.handle === "function";
}

export function defineJob<TPayload = unknown, TResult = unknown>(
  definition: JobDefinition<TPayload, TResult>,
): JobDefinition<TPayload, TResult> {
  const name = validateIdentifier("Job name", definition.name);
  if (typeof definition.handler !== "function") {
    throw new JobConfigurationError(`Job "${name}" must provide a handler function.`);
  }
  const queue =
    definition.queue !== undefined ? validateIdentifier("Queue name", definition.queue) : undefined;

  return Object.freeze({
    ...definition,
    name,
    ...(queue !== undefined ? { queue } : {}),
  });
}

export interface DefineJobClassOptions<TPayload = unknown> extends Omit<
  JobDefinitionOptions<TPayload>,
  "name"
> {
  readonly name: string;
}

export interface ClassJobRegistration<TPayload = unknown, TResult = unknown> {
  readonly handlerClass: JobHandlerClass<TPayload, TResult>;
  readonly options: JobDefinitionOptions<TPayload>;
}

export function defineJobClass<TPayload = unknown, TResult = unknown>(
  handlerClass: JobHandlerClass<TPayload, TResult>,
  options?: DefineJobClassOptions<TPayload>,
): ClassJobRegistration<TPayload, TResult> {
  if (!isJobClass(handlerClass)) {
    throw new JobConfigurationError(
      "Class-based job handler must be a constructor with a handle(payload, context) method.",
    );
  }

  const rawName = options?.name ?? handlerClass.jobName ?? handlerClass.name;
  const name = validateIdentifier("Job name", rawName);
  const mergedOptions: JobDefinitionOptions<TPayload> = Object.freeze({
    ...handlerClass.options,
    ...options,
    name,
    ...(options?.queue !== undefined
      ? { queue: validateIdentifier("Queue name", options.queue) }
      : handlerClass.options?.queue !== undefined
        ? { queue: validateIdentifier("Queue name", handlerClass.options.queue) }
        : {}),
  });

  return Object.freeze({
    handlerClass,
    options: mergedOptions,
  });
}

export async function validateJobPayload<TPayload>(
  jobName: string,
  rawPayload: unknown,
  validator: JobPayloadValidator<TPayload> | undefined,
): Promise<TPayload> {
  const sanitized = sanitizeJobValue(rawPayload);

  if (validator === undefined) {
    return sanitized as TPayload;
  }

  if (isStandardSchema<TPayload>(validator)) {
    const result = await validator["~standard"].validate(sanitized);
    if ("issues" in result) {
      throw new JobValidationError(
        jobName,
        result.issues.map((issue) => ({ message: issue.message })),
      );
    }
    return sanitizeJobValue(result.value);
  }

  if (typeof validator === "function") {
    try {
      const validated = await validator(sanitized);
      return sanitizeJobValue(validated);
    } catch (cause) {
      if (cause instanceof JobValidationError) {
        throw cause;
      }
      const message = cause instanceof Error ? cause.message : "Payload validation failed.";
      throw new JobValidationError(jobName, [{ message }], cause);
    }
  }

  throw new JobConfigurationError(`Job "${jobName}" has an invalid validator/schema.`);
}

export type AnyJobExecutionContext = JobExecutionContext;
