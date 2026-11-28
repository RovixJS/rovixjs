import { AssertionError } from "node:assert/strict";

import { describe, expect, it } from "vitest";

import {
  createApplication as createCoreApplication,
  createToken,
  defineFeature,
} from "../packages/core/src/index.js";
import { BadRequestError, InternalServerError, NotFoundError } from "../packages/http/src/index.js";
import { createRouter } from "../packages/router/src/index.js";
import {
  assertCleanShutdown,
  assertHttpStatus,
  assertJsonResponse,
  assertProblemDetails,
  assertRouteRegistered,
  createFakeClock,
  createLeakDetector,
  createResourceTracker,
  createTestLogger,
  createTestRequest,
  createTestResponse,
  disableFeature,
  injectRequest,
  overrideClass,
  overrideFactory,
  overrideValue,
  replaceFeature,
  TestHarnessError,
} from "../packages/testing/src/index.js";

async function collectBody(stream: AsyncIterable<Uint8Array>): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  for await (const chunk of stream) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

describe("@rovixjs-internal/testing unit suite", () => {
  describe("createTestRequest and createTestResponse", () => {
    it("constructs frozen null-prototype headers, query parameters, and json body", async () => {
      const req = createTestRequest({
        headers: { "X-Custom": "alpha" },
        json: { hello: "world" },
        method: "post",
        query: { filter: "active", tag: ["a", "b"] },
        remoteAddress: "10.0.0.5",
        url: "/items",
      });

      expect(req.method).toBe("POST");
      expect(req.url).toBe("/items?filter=active&tag=a&tag=b");
      expect(Object.getPrototypeOf(req.headers)).toBeNull();
      expect(req.headers["x-custom"]).toBe("alpha");
      expect(req.headers["content-type"]).toBe("application/json; charset=utf-8");
      expect(
        (req.raw as unknown as { socket: { remoteAddress: string } }).socket.remoteAddress,
      ).toBe("10.0.0.5");

      const body = await collectBody(req.body);
      expect(JSON.parse(body.toString("utf8"))).toEqual({ hello: "world" });
    });

    it("supports form, text, Uint8Array, chunked streaming, and abort signals", async () => {
      const formReq = createTestRequest({
        form: { name: "Rovix", role: ["admin", "dev"] },
        method: "POST",
        url: "/submit",
      });
      expect(formReq.headers["content-type"]).toBe(
        "application/x-www-form-urlencoded; charset=utf-8",
      );
      expect((await collectBody(formReq.body)).toString("utf8")).toBe(
        "name=Rovix&role=admin&role=dev",
      );

      const chunkedReq = createTestRequest({
        chunkSize: 3,
        method: "POST",
        text: "abcdefgh",
        url: "/chunks",
      });
      const chunks: string[] = [];
      for await (const chunk of chunkedReq.body) {
        chunks.push(Buffer.from(chunk).toString("utf8"));
      }
      expect(chunks).toEqual(["abc", "def", "gh"]);

      const controller = new AbortController();
      controller.abort();
      const abortedReq = createTestRequest({ signal: controller.signal, text: "data" });
      await expect(collectBody(abortedReq.body)).rejects.toThrow(TestHarnessError);
    });

    it("rejects invalid body combinations, invalid chunkSize, and CRLF headers", () => {
      expect(() => createTestRequest({ json: { a: 1 }, text: "hi" })).toThrow(TestHarnessError);
      expect(() => createTestRequest({ chunkSize: 0, text: "hi" })).toThrow(TestHarnessError);
      expect(() => createTestRequest({ headers: { "x-bad": "a\r\nb" } })).toThrow(TestHarnessError);
    });

    it("wraps HttpResponse with case-insensitive header and JSON/bytes/problem helpers", () => {
      const res = createTestResponse({
        body: JSON.stringify({ status: "ok" }),
        headers: { "Content-Type": "application/json", "X-Tag": ["one", "two"] },
        statusCode: 201,
      });

      expect(res.statusCode).toBe(201);
      expect(res.status).toBe(201);
      expect(res.header("content-type")).toBe("application/json");
      expect(res.headerText("x-tag")).toBe("one, two");
      expect(res.json<{ status: string }>()).toEqual({ status: "ok" });
      expect(Buffer.from(res.bytes()).toString("utf8")).toBe('{"status":"ok"}');

      const empty = createTestResponse({ statusCode: 204 });
      expect(empty.text()).toBe("");
      expect(() => empty.json()).toThrow(TestHarnessError);
    });
  });

  describe("injectRequest", () => {
    it("injects into an HttpRouter with RFC 7807 error boundary and HEAD stripping", async () => {
      const router = createRouter((routes) => {
        routes.get("/users/:id", (ctx) => {
          if (ctx.params.id === "missing") {
            throw new NotFoundError("User not found");
          }
          if (ctx.params.id === "boom") {
            throw new InternalServerError("Sensitive internal detail");
          }
          return ctx.json({ id: ctx.params.id });
        });
        routes.head("/ping", (ctx) => ctx.text("should-be-stripped", 200));
      });

      const okRes = await injectRequest(router, { method: "GET", url: "/users/42" });
      assertJsonResponse(okRes, 200, { id: "42" });

      const notFoundRes = await injectRequest(router, { method: "GET", url: "/users/missing" });
      assertProblemDetails(notFoundRes, {
        code: "ROVIX_HTTP_NOT_FOUND",
        status: 404,
      });

      const prodBoomRes = await injectRequest(router, {
        environment: "production",
        method: "GET",
        url: "/users/boom",
      });
      assertProblemDetails(prodBoomRes, {
        code: "ROVIX_HTTP_INTERNAL_SERVER_ERROR",
        forbidStack: true,
        status: 500,
      });

      const headRes = await injectRequest(router, { method: "HEAD", url: "/ping" });
      expect(headRes.statusCode).toBe(200);
      expect(headRes.rawBody).toBeUndefined();

      await expect(
        injectRequest(router, { catchErrors: false, method: "GET", url: "/users/missing" }),
      ).rejects.toThrow(NotFoundError);
    });

    it("supports direct HttpHandler injection", async () => {
      const res = await injectRequest(
        (req) => ({
          body: JSON.stringify({ method: req.method, url: req.url }),
          headers: { "content-type": "application/json" },
          statusCode: 200,
        }),
        { method: "PUT", query: { v: 2 }, url: "/direct" },
      );

      assertJsonResponse(res, 200, { method: "PUT", url: "/direct?v=2" });
    });
  });

  describe("FakeClock, TestLogger, and typed overrides", () => {
    it("advances, sets, and resets FakeClock without mutating global Date", () => {
      const beforeSystemNow = Date.now();
      const clock = createFakeClock(Date.UTC(2026, 0, 1, 0, 0, 0));

      expect(clock.isoString()).toBe("2026-01-01T00:00:00.000Z");
      clock.advanceBy(5_500);
      expect(clock.isoString()).toBe("2026-01-01T00:00:05.500Z");
      clock.setTime(new Date("2026-06-15T12:30:00.000Z"));
      expect(clock.date().getUTCMonth()).toBe(5);
      clock.reset();
      expect(clock.isoString()).toBe("2026-01-01T00:00:00.000Z");

      expect(Date.now()).toBeGreaterThanOrEqual(beforeSystemNow);
      expect(() => clock.advanceBy(-1)).toThrow(RangeError);
    });

    it("captures CoreApplication lifecycle events in TestLogger", async () => {
      const forwarded: string[] = [];
      const logClock = createFakeClock(1_000);
      const logger = createTestLogger({
        clock: () => logClock.now(),
        forwardTo: {
          info: (ev) => {
            forwarded.push(ev.event);
          },
        },
      });

      const app = createCoreApplication({
        configuration: { input: {}, validate: (v) => v },
        logger,
      });

      await app.initialize();
      await app.shutdown();

      expect(logger.hasEvent("core.lifecycle.initialization.started")).toBe(true);
      expect(logger.hasEvent("core.lifecycle.initialization.ready")).toBe(true);
      expect(logger.hasEvent("core.lifecycle.shutdown.stopped")).toBe(true);
      expect(logger.byLevel("info").length).toBeGreaterThanOrEqual(4);
      expect(forwarded.length).toBe(logger.byLevel("info").length);

      logger.clear();
      expect(logger.entries).toHaveLength(0);
    });

    it("builds type-safe provider and feature overrides", () => {
      const TOKEN = createToken<{ value: number }>("Config");
      const DEP = createToken<string>("Dep");

      class CustomImpl {
        static readonly inject = [DEP] as const;
        readonly dep: string;
        constructor(dep: string) {
          this.dep = dep;
        }
        get value(): number {
          return this.dep.length;
        }
      }

      const v = overrideValue(TOKEN, { value: 42 });
      const c = overrideClass(TOKEN, CustomImpl);
      const f = overrideFactory(TOKEN, (d) => ({ value: Number(d) }), { inject: [DEP] });
      const d = disableFeature("telemetry");
      const r = replaceFeature("telemetry", defineFeature({ name: "telemetry" }));

      expect(v.action).toBe("replace");
      expect(c).toMatchObject({ action: "replace", inject: [DEP], useClass: CustomImpl });
      expect(f).toMatchObject({ action: "replace", inject: [DEP] });
      expect(d).toEqual({ action: "disable", feature: "telemetry" });
      expect(r.action).toBe("replace");
    });
  });

  describe("ResourceTracker, LeakDetector, and Assertions", () => {
    it("tracks and disposes resources in reverse registration order", async () => {
      const order: string[] = [];
      const tracker = createResourceTracker();

      tracker.track("first", { id: 1 }, () => {
        order.push("first");
      });
      tracker.track("second", { id: 2 }, () => {
        order.push("second");
      });

      expect(tracker.activeCount).toBe(2);
      expect(() => {
        tracker.assertAllDisposed();
      }).toThrow(AssertionError);

      await tracker.disposeAll();
      tracker.assertAllDisposed();
      expect(order).toEqual(["second", "first"]);
      expect(tracker.disposedNames).toEqual(["second", "first"]);
    });

    it("detects leaked process listeners and passes when cleaned up", () => {
      const detector = createLeakDetector();
      const listener = () => undefined;

      process.on("SIGUSR2", listener);
      const customDetector = createLeakDetector({ events: ["SIGUSR2"] });
      process.on("SIGUSR2", listener);
      expect(customDetector.check().hasLeaks).toBe(true);
      expect(() => {
        customDetector.assertNoLeaks();
      }).toThrow(AssertionError);

      process.off("SIGUSR2", listener);
      expect(customDetector.check().hasLeaks).toBe(false);
      customDetector.assertNoLeaks();

      process.off("SIGUSR2", listener);
      detector.assertNoLeaks();
    });

    it("validates assertion helper failure messages", async () => {
      const router = createRouter((routes) => {
        routes.get("/health", (ctx) => ctx.json({ ok: true }));
      });
      assertRouteRegistered(router, "GET", "/health");
      expect(() => assertRouteRegistered(router, "POST", "/missing")).toThrow(AssertionError);

      const errRes = await injectRequest(() => {
        throw new BadRequestError("Invalid input");
      });
      assertProblemDetails(errRes, { code: "ROVIX_HTTP_BAD_REQUEST", status: 400 });
      expect(() => {
        assertHttpStatus(errRes, 200);
      }).toThrow(AssertionError);

      const app = createCoreApplication({
        configuration: { input: {}, validate: (v) => v },
      });
      expect(() => {
        assertCleanShutdown(app);
      }).toThrow(AssertionError);
      await app.initialize();
      await app.shutdown();
      assertCleanShutdown(app);
    });
  });
});
