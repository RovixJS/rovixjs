import { describe, expect, it } from "vitest";

import {
  composeMiddleware,
  MiddlewareContinuationError,
  type MiddlewareNext,
} from "../packages/http/src/index.js";

describe("HTTP middleware composition", () => {
  it("executes asynchronous middleware in deterministic enter and unwind order", async () => {
    const events: string[] = [];
    const execute = composeMiddleware<string[]>(
      [
        async (context, next) => {
          context.push("global:before");
          const response = await next();
          await Promise.resolve();
          context.push("global:after");
          return response;
        },
        async (context, next) => {
          context.push("route:before");
          const response = await next();
          context.push("route:after");
          return response;
        },
      ],
      (context) => {
        context.push("handler");
        return { statusCode: 204 };
      },
    );

    await expect(execute(events)).resolves.toEqual({ statusCode: 204 });
    expect(events).toEqual([
      "global:before",
      "route:before",
      "handler",
      "route:after",
      "global:after",
    ]);
  });

  it("supports short-circuit responses without invoking the remaining chain", async () => {
    let terminalCalls = 0;
    const execute = composeMiddleware([() => ({ body: "short", statusCode: 401 })], () => {
      terminalCalls += 1;
      return { statusCode: 204 };
    });

    await expect(execute(undefined)).resolves.toEqual({ body: "short", statusCode: 401 });
    expect(terminalCalls).toBe(0);
  });

  it("allows middleware to handle a downstream error", async () => {
    const execute = composeMiddleware(
      [
        async (_context, next) => {
          try {
            return await next();
          } catch {
            return { body: "recovered", statusCode: 503 };
          }
        },
      ],
      () => {
        throw new Error("downstream failed");
      },
    );

    await expect(execute(undefined)).resolves.toEqual({ body: "recovered", statusCode: 503 });
  });

  it("propagates unhandled middleware errors", async () => {
    const failure = new Error("middleware failed");
    const execute = composeMiddleware(
      [
        () => {
          throw failure;
        },
      ],
      () => ({ statusCode: 204 }),
    );

    await expect(execute(undefined)).rejects.toBe(failure);
  });

  it("rejects repeated continuation calls with a stable error", async () => {
    const execute = composeMiddleware(
      [
        async (_context, next) => {
          await next();
          return next();
        },
      ],
      () => ({ statusCode: 204 }),
    );

    await expect(execute(undefined)).rejects.toMatchObject({
      code: "ROVIX_HTTP_MIDDLEWARE_NEXT_REPEATED",
      failure: "repeated",
    });
  });

  it("rejects continuation calls made after middleware completion", async () => {
    let savedNext: MiddlewareNext<{ readonly statusCode: number }> | undefined;
    const execute = composeMiddleware(
      [
        (_context, next) => {
          savedNext = next;
          return { statusCode: 202 };
        },
      ],
      () => ({ statusCode: 204 }),
    );

    await expect(execute(undefined)).resolves.toEqual({ statusCode: 202 });
    expect(savedNext).toBeDefined();
    await expect(savedNext?.()).rejects.toBeInstanceOf(MiddlewareContinuationError);
    await expect(savedNext?.()).rejects.toMatchObject({
      code: "ROVIX_HTTP_MIDDLEWARE_NEXT_INACTIVE",
      failure: "inactive",
    });
  });

  it("handles empty middleware array by directly invoking terminal handler", async () => {
    let invoked = false;
    const execute = composeMiddleware<string>([], (context) => {
      invoked = true;
      return { body: context, statusCode: 200 };
    });

    const response = await execute("direct");
    expect(invoked).toBe(true);
    expect(response).toEqual({ body: "direct", statusCode: 200 });
  });

  it("supports synchronous and asynchronous middleware returns in a pipeline", async () => {
    const events: number[] = [];
    const execute = composeMiddleware<number[]>(
      [
        (ctx, next) => {
          ctx.push(1);
          return next();
        },
        async (ctx, next) => {
          ctx.push(2);
          const res = await next();
          ctx.push(4);
          return res;
        },
      ],
      (ctx) => {
        ctx.push(3);
        return { statusCode: 200 };
      },
    );

    await expect(execute(events)).resolves.toEqual({ statusCode: 200 });
    expect(events).toEqual([1, 2, 3, 4]);
  });

  it("allows middleware to catch downstream error and return recovery response", async () => {
    const execute = composeMiddleware(
      [
        async (_ctx, next) => {
          try {
            return await next();
          } catch (error) {
            return {
              body: error instanceof Error ? error.message : "recovered",
              statusCode: 500,
            };
          }
        },
      ],
      () => {
        throw new Error("handler crashed");
      },
    );

    const response = await execute(undefined);
    expect(response).toEqual({ body: "handler crashed", statusCode: 500 });
  });
});
