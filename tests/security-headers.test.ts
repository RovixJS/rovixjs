import {
  compileSecurityHeaders,
  defaultSecurityHeaders,
  securityHeaders,
} from "@rovixjs-internal/security";
import { describe, expect, it } from "vitest";

describe("compileSecurityHeaders", () => {
  it("provides hardened default security headers", () => {
    expect(defaultSecurityHeaders).toMatchObject({
      "cross-origin-opener-policy": "same-origin",
      "cross-origin-resource-policy": "same-origin",
      "origin-agent-cluster": "?1",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
      "x-dns-prefetch-control": "off",
      "x-download-options": "noopen",
      "x-frame-options": "DENY",
      "x-permitted-cross-domain-policies": "none",
    });
  });

  it("allows disabling specific headers with false", () => {
    const headers = compileSecurityHeaders({
      frameOptions: false,
      xContentTypeOptions: false,
    });

    expect(headers["x-frame-options"]).toBeUndefined();
    expect(headers["x-content-type-options"]).toBeUndefined();
    expect(headers["referrer-policy"]).toBe("no-referrer");
  });

  it("supports custom frameOptions and referrerPolicy values", () => {
    const headers = compileSecurityHeaders({
      frameOptions: "SAMEORIGIN",
      referrerPolicy: "strict-origin-when-cross-origin",
    });

    expect(headers["x-frame-options"]).toBe("SAMEORIGIN");
    expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
  });

  it("compiles Content Security Policy directives", () => {
    const headers = compileSecurityHeaders({
      contentSecurityPolicy: {
        directives: {
          "default-src": ["'self'"],
          "script-src": ["'self'", "https://trusted.cdn.com"],
        },
      },
    });

    expect(headers["content-security-policy"]).toBe(
      "default-src 'self'; script-src 'self' https://trusted.cdn.com",
    );
  });

  it("compiles Content Security Policy Report-Only header", () => {
    const headers = compileSecurityHeaders({
      contentSecurityPolicy: {
        directives: { "default-src": ["'self'"] },
        reportOnly: true,
      },
    });

    expect(headers["content-security-policy"]).toBeUndefined();
    expect(headers["content-security-policy-report-only"]).toBe("default-src 'self'");
  });

  it("compiles Strict-Transport-Security (HSTS) options", () => {
    const headers = compileSecurityHeaders({
      strictTransportSecurity: {
        includeSubDomains: true,
        maxAge: 31_536_000,
        preload: true,
      },
    });

    expect(headers["strict-transport-security"]).toBe(
      "max-age=31536000; includeSubDomains; preload",
    );
  });
});

describe("securityHeaders middleware", () => {
  it("injects security headers into responses", async () => {
    const middleware = securityHeaders();
    const response = await middleware({}, () =>
      Promise.resolve({
        body: "Hello Secure World",
        statusCode: 200,
      }),
    );

    expect(response.statusCode).toBe(200);
    expect(response.headers?.["x-content-type-options"]).toBe("nosniff");
    expect(response.headers?.["x-frame-options"]).toBe("DENY");
  });

  it("preserves pre-existing response headers set by downstream handlers", async () => {
    const middleware = securityHeaders();
    const response = await middleware({}, () =>
      Promise.resolve({
        headers: {
          "content-type": "application/json",
          "x-frame-options": "SAMEORIGIN",
        },
        statusCode: 200,
      }),
    );

    expect(response.headers?.["content-type"]).toBe("application/json");
    expect(response.headers?.["x-frame-options"]).toBe("SAMEORIGIN");
    expect(response.headers?.["x-content-type-options"]).toBe("nosniff");
  });
});
