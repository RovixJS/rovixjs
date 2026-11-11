# Security package

`@rovixjs-internal/security` provides production-grade security headers, CORS, CSRF protection, trusted proxy resolution, request body streaming limits, and rate limiting for RovixJS applications.

## Responsibilities

1. **Security headers**: `securityHeaders` middleware configuring defensive defaults (`nosniff`, `DENY`, `no-referrer`, `same-origin`, CSP, HSTS).
2. **CORS**: `cors` middleware with explicit origin allowlists, preflight `OPTIONS` interception, and credential safety enforcement (wildcard origin prohibited with credentials).
3. **CSRF protection**: `csrf` middleware implementing the Double Submit Cookie pattern with constant-time token comparison (`timingSafeEqual`) for browser-authenticated applications.
4. **Proxy trust**: `createProxyTrust` resolver preventing IP/protocol spoofing by verifying reverse proxy hops from right to left.
5. **Request limits & safe body parsing**: Streaming byte limits enforcing max payload size chunk-by-chunk with immediate abort (`413 Payload Too Large`), `readJsonBody` with prototype pollution defense, and `requestTimeout`.
6. **Rate limiting**: `rateLimit` middleware with standard rate limit headers, automatic-sweep `MemoryRateLimitStore` for single-process deployments, and a clean `RateLimitStore` contract for external distributed storage.
7. **Security preset**: `securityPreset` combining headers, CORS, limits, and proxy trust into one convenient middleware.
