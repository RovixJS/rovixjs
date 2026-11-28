import assert, { AssertionError } from "node:assert/strict";

import { createTestResponse, type TestResponse } from "./request.js";

import type { ApplicationState } from "@rovixjs-internal/core";
import type {
  HttpResponse,
  HttpServerAddress,
  HttpServerState,
  ProblemDetails,
} from "@rovixjs-internal/http";
import type { RouteInfo } from "@rovixjs-internal/router";

function asTestResponse(response: TestResponse | HttpResponse): TestResponse {
  if ("statusCode" in response && "json" in response && typeof response.json === "function") {
    return response;
  }
  return createTestResponse(response);
}

/**
 * Assert that a response has the expected HTTP status code.
 */
export function assertHttpStatus(
  response: TestResponse | HttpResponse,
  expectedStatus: number,
  message?: string,
): void {
  const res = asTestResponse(response);
  if (res.statusCode !== expectedStatus) {
    throw new AssertionError({
      actual: res.statusCode,
      expected: expectedStatus,
      message:
        message ??
        `Expected HTTP status ${String(expectedStatus)}, received ${String(res.statusCode)} (body: ${res.text().slice(0, 200)}).`,
      operator: "strictEqual",
    });
  }
}

/**
 * Parse a JSON response, assert its HTTP status (default 200), and optionally
 * assert deep equality against `expectedBody`.
 */
export function assertJsonResponse<T = unknown>(
  response: TestResponse | HttpResponse,
  expectedStatus = 200,
  expectedBody?: T,
): T {
  const res = asTestResponse(response);
  assertHttpStatus(res, expectedStatus);
  const parsed = res.json<T>();
  if (expectedBody !== undefined) {
    assert.deepStrictEqual(parsed, expectedBody);
  }
  return parsed;
}

/**
 * Expectations for {@link assertProblemDetails}.
 */
export interface ProblemDetailsAssertion {
  readonly code?: string | undefined;
  readonly forbidStack?: boolean | undefined;
  readonly status: number;
  readonly title?: string | undefined;
  readonly type?: string | undefined;
}

/**
 * Assert that a response conforms to RFC 7807 `application/problem+json` Problem Details.
 */
export function assertProblemDetails(
  response: TestResponse | HttpResponse,
  expected: ProblemDetailsAssertion,
): ProblemDetails {
  const res = asTestResponse(response);
  assertHttpStatus(res, expected.status);

  const contentType = res.headerText("content-type") ?? "";
  if (!contentType.includes("application/problem+json")) {
    throw new AssertionError({
      actual: contentType,
      expected: "application/problem+json",
      message: `Expected Problem Details Content-Type to include "application/problem+json", received "${contentType}".`,
      operator: "includes",
    });
  }

  const body = res.problem();
  assert.strictEqual(body.status, expected.status);
  assert.strictEqual(typeof body.title, "string");
  assert.strictEqual(typeof body.type, "string");

  if (expected.code !== undefined) {
    assert.strictEqual(body.code, expected.code);
  }

  if (expected.title !== undefined) {
    assert.strictEqual(body.title, expected.title);
  }

  if (expected.type !== undefined) {
    assert.strictEqual(body.type, expected.type);
  }

  if (expected.forbidStack === true && body.stack !== undefined) {
    throw new AssertionError({
      actual: body.stack,
      expected: undefined,
      message: "Expected Problem Details response not to expose stack trace.",
      operator: "strictEqual",
    });
  }

  return body;
}

/**
 * Assert that a router or test application registered a route matching `method` and `path`.
 */
export function assertRouteRegistered(
  target: { readonly routes: readonly RouteInfo[] },
  method: string,
  path: string,
): RouteInfo {
  const upperMethod = method.toUpperCase();
  const found = target.routes.find(
    (route) => route.path === path && route.methods.includes(upperMethod),
  );

  if (found === undefined) {
    const available = target.routes.map((r) => `${r.methods.join("|")} ${r.path}`).join(", ");
    throw new AssertionError({
      actual: available,
      expected: `${upperMethod} ${path}`,
      message: `Expected route "${upperMethod} ${path}" to be registered. Available routes: [${available}].`,
      operator: "includes",
    });
  }

  return found;
}

/**
 * Assert that an application and its optional HTTP server completed shutdown cleanly
 * without failures or open addresses.
 */
export function assertCleanShutdown(app: {
  readonly failure: unknown;
  readonly server?:
    | {
        readonly address: HttpServerAddress | undefined;
        readonly state: HttpServerState;
      }
    | undefined;
  readonly state: ApplicationState;
}): void {
  if (app.state !== "stopped") {
    throw new AssertionError({
      actual: app.state,
      expected: "stopped",
      message: `Expected application state to be "stopped" after shutdown, got "${app.state}".`,
      operator: "strictEqual",
    });
  }

  if (app.failure !== undefined) {
    const failureText =
      app.failure instanceof Error ? app.failure.message : JSON.stringify(app.failure);
    throw new AssertionError({
      actual: app.failure,
      expected: undefined,
      message: `Expected no application failure after shutdown, got: ${failureText}`,
      operator: "strictEqual",
    });
  }

  if (app.server !== undefined) {
    if (app.server.state !== "closed" && app.server.state !== "idle") {
      throw new AssertionError({
        actual: app.server.state,
        expected: "closed",
        message: `Expected HTTP server to be closed or idle after shutdown, got "${app.server.state}".`,
        operator: "strictEqual",
      });
    }

    if (app.server.address !== undefined) {
      throw new AssertionError({
        actual: app.server.address,
        expected: undefined,
        message: "Expected HTTP server address to be cleared after shutdown.",
        operator: "strictEqual",
      });
    }
  }
}
