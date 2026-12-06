import { AuthenticationError } from "@rovixjs/auth";

import type { HttpErrorOptions } from "@rovixjs/http";

export class JwtVerificationError extends AuthenticationError {
  constructor(
    message = "Invalid or expired authentication token.",
    options?: Omit<HttpErrorOptions, "code"> & { readonly code?: string | undefined },
  ) {
    super(message, {
      ...options,
      code: options?.code ?? "ROVIX_AUTH_JWT_INVALID",
    });
  }
}

export class RefreshTokenError extends AuthenticationError {
  constructor(
    message = "Invalid or expired refresh token.",
    options?: Omit<HttpErrorOptions, "code"> & { readonly code?: string | undefined },
  ) {
    super(message, {
      ...options,
      code: options?.code ?? "ROVIX_AUTH_REFRESH_INVALID",
    });
  }
}

export class RefreshTokenReuseError extends RefreshTokenError {
  constructor(
    message = "Refresh token reuse detected; token family has been revoked.",
    options?: Omit<HttpErrorOptions, "code"> & { readonly code?: string | undefined },
  ) {
    super(message, {
      ...options,
      code: options?.code ?? "ROVIX_AUTH_REFRESH_REUSE_DETECTED",
    });
  }
}
