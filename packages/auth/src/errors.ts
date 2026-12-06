import { ForbiddenError, UnauthorizedError, type HttpErrorOptions } from "@rovixjs/http";

export class AuthConfigurationError extends Error {
  readonly code: string;

  constructor(code: string, message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = new.target.name;
    this.code = code;
  }
}

export class AuthenticationError extends UnauthorizedError {
  constructor(
    message = "Authentication required.",
    options?: Omit<HttpErrorOptions, "code"> & { readonly code?: string | undefined },
  ) {
    super(message, {
      ...options,
      code: options?.code ?? "ROVIX_AUTH_UNAUTHENTICATED",
    });
  }
}

export class AuthorizationError extends ForbiddenError {
  constructor(
    message = "Insufficient permissions.",
    options?: Omit<HttpErrorOptions, "code"> & { readonly code?: string | undefined },
  ) {
    super(message, {
      ...options,
      code: options?.code ?? "ROVIX_AUTH_FORBIDDEN",
    });
  }
}
