import { ForbiddenError, type HttpRequest } from "@rovixjs-internal/http";
import { csrf, generateCsrfToken } from "@rovixjs-internal/security";
import { describe, expect, it } from "vitest";

function createMockRequest(
  options: {
    headers?: Record<string, string>;
    method?: string;
  } = {},
): HttpRequest {
  return {
    body: (async function* () {})(),
    headers: options.headers ?? {},
    method: options.method ?? "GET",
    signal: new AbortController().signal,
    url: "/api/submit",
  };
}

describe("CSRF Protection middleware", () => {
  it("generates 64-character hex tokens", () => {
    const token = generateCsrfToken();
    expect(typeof token).toBe("string");
    expect(token).toHaveLength(64);
  });

  it("issues a new cookie on initial safe GET request", async () => {
    const middleware = csrf();
    const request = createMockRequest({ method: "GET" });

    const response = await middleware({ request }, () => Promise.resolve({ statusCode: 200 }));
    expect(response.statusCode).toBe(200);

    const setCookie = response.headers?.["set-cookie"];
    expect(Array.isArray(setCookie)).toBe(true);
    expect((setCookie as string[])[0]).toMatch(
      /^rvx-csrf=[0-9a-f]{64}; Path=\/; SameSite=lax; Secure/,
    );
  });

  it("bypasses token verification on safe methods (GET, HEAD, OPTIONS)", async () => {
    const middleware = csrf();

    for (const method of ["GET", "HEAD", "OPTIONS"]) {
      const request = createMockRequest({ method });
      let called = false;
      const response = await middleware({ request }, () => {
        called = true;
        return Promise.resolve({ statusCode: 200 });
      });
      expect(called).toBe(true);
      expect(response.statusCode).toBe(200);
    }
  });

  it("rejects state-changing POST requests when CSRF token is missing", async () => {
    const middleware = csrf();
    const cookieToken = generateCsrfToken();
    const request = createMockRequest({
      headers: { cookie: `rvx-csrf=${cookieToken}` },
      method: "POST",
    });

    await expect(
      middleware({ request }, () => Promise.resolve({ statusCode: 200 })),
    ).rejects.toThrow(ForbiddenError);

    try {
      await middleware({ request }, () => Promise.resolve({ statusCode: 200 }));
    } catch (error) {
      expect((error as ForbiddenError).code).toBe("ROVIX_CSRF_MISSING");
    }
  });

  it("rejects state-changing POST requests when CSRF token does not match cookie", async () => {
    const middleware = csrf();
    const cookieToken = generateCsrfToken();
    const attackerToken = generateCsrfToken();

    const request = createMockRequest({
      headers: {
        cookie: `rvx-csrf=${cookieToken}`,
        "x-csrf-token": attackerToken,
      },
      method: "POST",
    });

    await expect(
      middleware({ request }, () => Promise.resolve({ statusCode: 200 })),
    ).rejects.toThrow(ForbiddenError);

    try {
      await middleware({ request }, () => Promise.resolve({ statusCode: 200 }));
    } catch (error) {
      expect((error as ForbiddenError).code).toBe("ROVIX_CSRF_INVALID");
    }
  });

  it("allows state-changing POST request when token matches cookie via x-csrf-token header", async () => {
    const middleware = csrf();
    const validToken = generateCsrfToken();

    const request = createMockRequest({
      headers: {
        cookie: `rvx-csrf=${validToken}`,
        "x-csrf-token": validToken,
      },
      method: "POST",
    });

    let executed = false;
    const response = await middleware({ request }, () => {
      executed = true;
      return Promise.resolve({ statusCode: 200 });
    });

    expect(executed).toBe(true);
    expect(response.statusCode).toBe(200);
  });

  it("accepts token via x-xsrf-token header", async () => {
    const middleware = csrf();
    const validToken = generateCsrfToken();

    const request = createMockRequest({
      headers: {
        cookie: `rvx-csrf=${validToken}`,
        "x-xsrf-token": validToken,
      },
      method: "POST",
    });

    const response = await middleware({ request }, () => Promise.resolve({ statusCode: 200 }));
    expect(response.statusCode).toBe(200);
  });

  it("supports custom getToken function", async () => {
    const validToken = generateCsrfToken();
    const middleware = csrf({
      getToken: (ctx: unknown) => (ctx as { customToken?: string }).customToken,
    });

    const request = createMockRequest({
      headers: { cookie: `rvx-csrf=${validToken}` },
      method: "PUT",
    });

    const response = await middleware({ customToken: validToken, request }, () =>
      Promise.resolve({ statusCode: 204 }),
    );
    expect(response.statusCode).toBe(204);
  });
});
