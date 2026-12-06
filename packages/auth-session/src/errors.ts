import { AuthenticationError } from "@rovixjs/auth";

import type { HttpErrorOptions } from "@rovixjs/http";

export class SessionError extends AuthenticationError {
  constructor(
    message = "Invalid or expired session.",
    options?: Omit<HttpErrorOptions, "code"> & { readonly code?: string | undefined },
  ) {
    super(message, {
      ...options,
      code: options?.code ?? "ROVIX_AUTH_SESSION_INVALID",
    });
  }
}
