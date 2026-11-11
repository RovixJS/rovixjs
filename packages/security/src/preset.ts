import { composeMiddleware, type HttpMiddleware } from "@rovixjs-internal/http";

import { cors, type CorsOptions } from "./cors.js";
import { securityHeaders, type SecurityHeadersOptions } from "./headers.js";
import { rateLimit, type RateLimitOptions } from "./rate-limit.js";

export interface SecurityPresetOptions<TContext = unknown> {
  readonly cors?: CorsOptions | false | undefined;
  readonly headers?: SecurityHeadersOptions | false | undefined;
  readonly rateLimit?: RateLimitOptions<TContext> | false | undefined;
}

export function securityPreset<TContext>(
  options: SecurityPresetOptions<TContext> = {},
): HttpMiddleware<TContext> {
  const middleware: HttpMiddleware<TContext>[] = [];

  if (options.headers !== false) {
    middleware.push(securityHeaders(options.headers ?? {}));
  }

  if (options.cors !== false && options.cors !== undefined) {
    middleware.push(cors(options.cors));
  }

  if (options.rateLimit !== false && options.rateLimit !== undefined) {
    middleware.push(rateLimit(options.rateLimit));
  }

  return (context, next) => {
    const pipeline = composeMiddleware(middleware, () => next());
    return pipeline(context);
  };
}
