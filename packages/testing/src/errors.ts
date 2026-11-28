/**
 * Base error thrown by `@rovixjs-internal/testing` harnesses when test setup,
 * request construction, or lifecycle preconditions are invalid.
 */
export class TestHarnessError extends Error {
  readonly code: string;

  constructor(code: string, message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = new.target.name;
    this.code = code;
  }
}

/**
 * Error thrown when a test application or server is accessed in an invalid
 * lifecycle state (for example, resolving providers before initialization).
 */
export class TestLifecycleError extends TestHarnessError {
  constructor(message: string, cause?: unknown) {
    super("ROVIX_TESTING_LIFECYCLE_ERROR", message, cause);
  }
}
