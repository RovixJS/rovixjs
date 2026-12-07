export class JobError extends Error {
  readonly code: string;
  readonly retryable: boolean;

  constructor(
    code: string,
    message: string,
    options: { readonly cause?: unknown; readonly retryable?: boolean | undefined } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = new.target.name;
    this.code = code;
    this.retryable = options.retryable ?? true;
  }
}

export class RetryableError extends JobError {
  constructor(message: string, cause?: unknown) {
    super("ROVIX_JOB_RETRYABLE_ERROR", message, { cause, retryable: true });
  }
}

export class NonRetryableError extends JobError {
  constructor(message: string, cause?: unknown) {
    super("ROVIX_JOB_NON_RETRYABLE_ERROR", message, { cause, retryable: false });
  }
}

export class JobTimeoutError extends JobError {
  readonly timeoutMs: number;

  constructor(jobId: string, timeoutMs: number) {
    super("ROVIX_JOB_TIMEOUT", `Job "${jobId}" exceeded timeout of ${String(timeoutMs)}ms.`, {
      retryable: true,
    });
    this.timeoutMs = timeoutMs;
  }
}

export class JobCancelledError extends JobError {
  constructor(jobId: string, reason = "Job was cancelled.") {
    super("ROVIX_JOB_CANCELLED", `Job "${jobId}": ${reason}`, { retryable: false });
  }
}

export class JobValidationError extends JobError {
  readonly issues: readonly { readonly message: string }[];

  constructor(jobName: string, issues: readonly { readonly message: string }[], cause?: unknown) {
    super(
      "ROVIX_JOB_VALIDATION_FAILED",
      `Payload validation failed for job "${jobName}": ${issues.map((i) => i.message).join("; ")}`,
      { cause, retryable: false },
    );
    this.issues = Object.freeze([...issues]);
  }
}

export class JobConfigurationError extends JobError {
  constructor(message: string, cause?: unknown) {
    super("ROVIX_JOB_CONFIGURATION_INVALID", message, { cause, retryable: false });
  }
}

export class JobNotFoundError extends JobError {
  constructor(identifier: string) {
    super("ROVIX_JOB_NOT_FOUND", `Job or definition "${identifier}" was not found.`, {
      retryable: false,
    });
  }
}

export class QueueError extends JobError {
  constructor(message: string, cause?: unknown, retryable = true) {
    super("ROVIX_QUEUE_ERROR", message, { cause, retryable });
  }
}

export class SchedulerError extends JobError {
  constructor(message: string, cause?: unknown) {
    super("ROVIX_SCHEDULER_ERROR", message, { cause, retryable: false });
  }
}
