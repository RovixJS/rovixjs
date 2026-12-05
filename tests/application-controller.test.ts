import { request as sendNodeRequest, type IncomingHttpHeaders } from "node:http";

import { afterEach, describe, expect, it } from "vitest";

import { defineFeature, LifecycleStateError } from "../packages/core/src/index.js";
import {
  BadRequestError,
  createApplication,
  createNodeHttpApplication,
  createNodeHttpServer,
  defineController,
  empty,
  emptyResponse,
  html,
  htmlResponse,
  HttpResponse,
  HttpResponseError,
  json,
  jsonResponse,
  NotFoundError,
  parseQueryString,
  redirect,
  redirectResponse,
  text,
  textResponse,
  UnauthorizedError,
  type HandlerContext,
  type NodeHttpApplication,
  type NodeHttpRequest,
} from "../packages/node/src/index.js";
import { RouteDefinitionError } from "../packages/router/src/index.js";

interface HttpResponseInfo {
  readonly body: string;
  readonly headers: IncomingHttpHeaders;
  readonly statusCode: number;
}

const openApps: NodeHttpApplication[] = [];

afterEach(async () => {
  while (openApps.length > 0) {
    const app = openApps.pop();
    if (app && app.state !== "stopped") {
      try {
        await app.close();
      } catch {
        // Cleanup errors ignored
      }
    }
  }
});

async function sendRequest(
  port: number,
  path: string,
  options: {
    readonly headers?: Record<string, string>;
    readonly method?: string;
  } = {},
): Promise<HttpResponseInfo> {
  return new Promise<HttpResponseInfo>((resolve, reject) => {
    const req = sendNodeRequest(
      {
        agent: false,
        headers: options.headers ?? {},
        host: "127.0.0.1",
        method: options.method ?? "GET",
        path,
        port,
      },
      (res) => {
        const chunks: Uint8Array[] = [];
        res.on("data", (chunk: Uint8Array) => chunks.push(chunk));
        res.once("end", () => {
          resolve({
            body: Buffer.concat(chunks).toString("utf8"),
            headers: res.headers,
            statusCode: res.statusCode ?? 0,
          });
        });
      },
    );
    req.once("error", reject);
    req.end();
  });
}

const emptyBody: AsyncIterable<Uint8Array> = Object.freeze({
  async *[Symbol.asyncIterator]() {
    // Empty request body
  },
});

function mockRequest(
  method: string,
  url: string,
  headers: Record<string, string> = {},
): NodeHttpRequest {
  return Object.freeze({
    body: emptyBody,
    headers: Object.freeze({ ...headers }),
    method,
    raw: {} as unknown as NodeHttpRequest["raw"],
    signal: new AbortController().signal,
    url,
  });
}

describe("Phase 06: Application API Foundation", () => {
  it("creates application with zero arguments and sensible defaults", () => {
    const app = createApplication();
    openApps.push(app);

    expect(app.state).toBe("created");
    expect(app.address).toBeUndefined();
    expect(app.router).toBeDefined();
    expect(app.server).toBeDefined();
    expect(createNodeHttpApplication).toBe(createApplication);
    expect(typeof createNodeHttpServer).toBe("function");
  });

  it("supports fluent method chaining for route registration", () => {
    const app = createApplication();
    openApps.push(app);

    const chained = app
      .use(async (_ctx, next) => next())
      .get("/users", (ctx) => ctx.json({ users: [] }))
      .post("/users", (ctx) => ctx.json({ created: true }, 201))
      .put("/users/:id", (ctx) => ctx.json({ updated: ctx.params.id }))
      .delete("/users/:id", (ctx) => ctx.empty())
      .patch("/users/:id", (ctx) => ctx.text("patched"))
      .head("/users", (ctx) => ctx.empty(200))
      .options("/users", (ctx) => ctx.empty(204))
      .all("/any", (ctx) => ctx.text("all"));

    expect(chained).toBe(app);
  });

  it("prevents route or middleware registration after application has initialized", async () => {
    const app = createApplication({ http: { port: 0 } });
    openApps.push(app);

    app.get("/before", (ctx) => ctx.text("ok"));
    await app.listen();

    expect(app.state).toBe("ready");
    expect(() => app.get("/after", (ctx) => ctx.text("fail"))).toThrow(LifecycleStateError);
    expect(() => app.use(async (_ctx, next) => next())).toThrow(LifecycleStateError);
    expect(() => app.group("/group", () => {})).toThrow(LifecycleStateError);
    expect(() =>
      app.registerController(
        class Controller {
          readonly name = "test";
        },
      ),
    ).toThrow(LifecycleStateError);
  });

  it("executes lifecycle cleanly from created -> ready -> stopped", async () => {
    const events: string[] = [];
    const app = createApplication({
      http: { port: 0 },
      initialize: () => {
        events.push("init");
      },
    });
    openApps.push(app);

    app.get("/ping", (ctx) => ctx.text("pong"));

    expect(app.state).toBe("created");
    const address = await app.listen();
    expect(events).toEqual(["init"]);
    expect(app.state).toBe("ready");
    expect(address.port).toBeGreaterThan(0);

    const res = await sendRequest(address.port, "/ping");
    expect(res.body).toBe("pong");
    expect(res.statusCode).toBe(200);

    await app.close();
    expect(app.state).toBe("stopped");
  });

  it("allows port and host overrides in app.listen(port, host)", async () => {
    const app = createApplication({ http: { port: 0, host: "127.0.0.1" } });
    openApps.push(app);

    app.get("/override", (ctx) => ctx.text("override-ok"));
    const address = await app.listen(0, "127.0.0.1");

    expect(address.host).toBe("127.0.0.1");
    expect(address.port).toBeGreaterThan(0);

    const res = await sendRequest(address.port, "/override");
    expect(res.body).toBe("override-ok");
  });

  it("supports in-memory request dispatch via app.handle(request) without TCP listen", async () => {
    const app = createApplication();
    openApps.push(app);

    app.get("/in-memory/:val", (ctx) =>
      ctx.json({ received: ctx.params.val, query: ctx.getQuery("q") }),
    );

    const req = mockRequest("GET", "/in-memory/test-item?q=rovix");
    const res = await app.handle(req);

    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body as string)).toEqual({
      query: "rovix",
      received: "test-item",
    });
  });

  it("automatically compiles routes declared in feature definitions", async () => {
    const feature = defineFeature({
      name: "items",
      routes: {
        prefix: "/items",
        routes: {
          "GET /": () => jsonResponse({ items: ["a", "b"] }),
          "GET /:id": (ctx: HandlerContext<NodeHttpRequest, { id: string }>) =>
            textResponse(`item:${ctx.params.id}`),
        },
      },
    });

    const app = createApplication({
      features: [feature],
      http: { port: 0 },
    });
    openApps.push(app);

    const address = await app.listen();

    const listRes = await sendRequest(address.port, "/items");
    expect(listRes.statusCode).toBe(200);
    expect(JSON.parse(listRes.body)).toEqual({ items: ["a", "b"] });

    const itemRes = await sendRequest(address.port, "/items/42");
    expect(itemRes.statusCode).toBe(200);
    expect(itemRes.body).toBe("item:42");
  });
});

describe("Phase 06: Response API & Helpers", () => {
  it("produces standard JSON responses with proper content-type", () => {
    const res1 = jsonResponse({ hello: "world" });
    expect(res1.statusCode).toBe(200);
    expect(res1.headers?.["content-type"]).toBe("application/json; charset=utf-8");
    expect(JSON.parse(res1.body as string)).toEqual({ hello: "world" });

    const res2 = HttpResponse.json({ status: "created" }, 201);
    expect(res2.statusCode).toBe(201);
    expect(res2.headers?.["content-type"]).toBe("application/json; charset=utf-8");

    const res3 = json({ custom: true }, { headers: { "x-custom": "header" }, statusCode: 202 });
    expect(res3.statusCode).toBe(202);
    expect(res3.headers?.["x-custom"]).toBe("header");
    expect(res3.headers?.["content-type"]).toBe("application/json; charset=utf-8");
  });

  it("produces standard text responses with proper content-type", () => {
    const res1 = textResponse("plain text content");
    expect(res1.statusCode).toBe(200);
    expect(res1.body).toBe("plain text content");
    expect(res1.headers?.["content-type"]).toBe("text/plain; charset=utf-8");

    const res2 = HttpResponse.text("custom text", 201);
    expect(res2.statusCode).toBe(201);
    expect(res2.body).toBe("custom text");

    const res3 = text("with headers", { headers: { "x-tag": "test" } });
    expect(res3.headers?.["x-tag"]).toBe("test");
  });

  it("produces html responses with proper content-type", () => {
    const res = htmlResponse("<h1>RovixJS</h1>");
    expect(res.statusCode).toBe(200);
    expect(res.body).toBe("<h1>RovixJS</h1>");
    expect(res.headers?.["content-type"]).toBe("text/html; charset=utf-8");

    const res2 = HttpResponse.html("<div>Custom</div>", 200);
    expect(res2.body).toBe("<div>Custom</div>");
    expect(html("<span>test</span>").body).toBe("<span>test</span>");
  });

  it("produces empty responses with 204 status code and no body", () => {
    const res1 = emptyResponse();
    expect(res1.statusCode).toBe(204);
    expect(res1.body).toBeUndefined();

    const res2 = HttpResponse.empty(304);
    expect(res2.statusCode).toBe(304);

    const res3 = empty({ headers: { "x-custom": "val" }, statusCode: 204 });
    expect(res3.headers?.["x-custom"]).toBe("val");
  });

  it("produces safe redirect responses and validates redirect codes", () => {
    const res1 = redirectResponse("/login");
    expect(res1.statusCode).toBe(302);
    expect(res1.headers?.["location"]).toBe("/login");
    expect(res1.headers?.["content-type"]).toBe("text/plain; charset=utf-8");

    const res2 = HttpResponse.redirect("/home", 301);
    expect(res2.statusCode).toBe(301);
    expect(res2.headers?.["location"]).toBe("/home");
    expect(redirect("/fallback").headers?.["location"]).toBe("/fallback");

    // Invalid redirect status codes rejected
    expect(() => redirectResponse("/fail", 200)).toThrow(HttpResponseError);
    expect(() => redirectResponse("/fail", 404)).toThrow(HttpResponseError);
    expect(() => redirectResponse("")).toThrow(HttpResponseError);
  });

  it("prevents CRLF header injection in headers and redirect location", () => {
    expect(() => redirectResponse("/evil\r\nSet-Cookie: admin=true")).toThrow(HttpResponseError);
    expect(() =>
      jsonResponse({ evil: true }, { headers: { "x-bad": "evil\r\ninjected" } }),
    ).toThrow(HttpResponseError);
    expect(() =>
      textResponse("evil", { headers: { "x-bad": ["clean", "evil\ninjected"] } }),
    ).toThrow(HttpResponseError);
  });

  it("safely parses query strings and prevents prototype pollution", () => {
    const emptyQuery = parseQueryString("");
    expect(emptyQuery).toEqual({});

    const query = parseQueryString("foo=bar&tag=one&tag=two&num=42");
    expect(query["foo"]).toBe("bar");
    expect(query["tag"]).toEqual(["one", "two"]);
    expect(query["num"]).toBe("42");

    // Prototype pollution keys ignored
    const polluted = parseQueryString(
      "__proto__[polluted]=true&constructor=evil&prototype=hack&valid=yes",
    );
    expect(polluted["valid"]).toBe("yes");
    expect(Object.prototype.hasOwnProperty.call(polluted, "__proto__")).toBe(false);
    expect((polluted as Record<string, unknown>)["polluted"]).toBeUndefined();
  });
});

describe("Phase 06: Request API & Handler Execution Context", () => {
  it("provides rich request properties on context", async () => {
    let capturedCtx: HandlerContext<NodeHttpRequest> | undefined;

    const app = createApplication();
    openApps.push(app);

    app.get("/inspect/:category/:id", (ctx) => {
      capturedCtx = ctx;
      return ctx.json({ ok: true });
    });

    const req = mockRequest("GET", "/inspect/electronics/999?sort=desc&tag=a&tag=b", {
      "x-api-version": "2.0",
      accept: "application/json",
    });

    await app.handle(req);

    expect(capturedCtx).toBeDefined();
    expect(capturedCtx?.method).toBe("GET");
    expect(capturedCtx?.pathname).toBe("/inspect/electronics/999");
    expect(capturedCtx?.queryString).toBe("sort=desc&tag=a&tag=b");
    expect(capturedCtx?.params).toEqual({ category: "electronics", id: "999" });
    expect(capturedCtx?.getParam("id")).toBe("999");
    expect(capturedCtx?.getParam("category")).toBe("electronics");
    expect(capturedCtx?.getParam("missing")).toBeUndefined();

    // Query parameters
    expect(capturedCtx?.query["sort"]).toBe("desc");
    expect(capturedCtx?.query["tag"]).toEqual(["a", "b"]);
    expect(capturedCtx?.getQuery("sort")).toBe("desc");
    expect(capturedCtx?.getQuery("tag")).toBe("a");
    expect(capturedCtx?.getQueryAll("tag")).toEqual(["a", "b"]);
    expect(capturedCtx?.getQueryAll("sort")).toEqual(["desc"]);
    expect(capturedCtx?.getQuery("missing")).toBeUndefined();
    expect(capturedCtx?.getQueryAll("missing")).toEqual([]);

    // Headers
    expect(capturedCtx?.getHeader("x-api-version")).toBe("2.0");
    expect(capturedCtx?.getHeader("X-API-VERSION")).toBe("2.0");
    expect(capturedCtx?.getHeader("Accept")).toBe("application/json");
    expect(capturedCtx?.getHeader("missing")).toBeUndefined();

    // Signal and request
    expect(capturedCtx?.signal).toBeDefined();
    expect(capturedCtx?.request).toBe(req);
  });

  it("strictly isolates request-scoped state across requests", async () => {
    const statesSeen: Record<string, unknown>[] = [];

    const app = createApplication();
    openApps.push(app);

    app.use(async (ctx, next) => {
      ctx.state["reqId"] = ctx.getQuery("reqId");
      return next();
    });

    app.get("/state-test", (ctx) => {
      statesSeen.push({ ...ctx.state });
      return ctx.text("ok");
    });

    await app.handle(mockRequest("GET", "/state-test?reqId=req-1"));
    await app.handle(mockRequest("GET", "/state-test?reqId=req-2"));

    expect(statesSeen).toHaveLength(2);
    expect(statesSeen[0]).toEqual({ reqId: "req-1" });
    expect(statesSeen[1]).toEqual({ reqId: "req-2" });
    expect(statesSeen[0]).not.toBe(statesSeen[1]);
  });
});

describe("Phase 06: Controller Foundation", () => {
  it("supports functional controllers defined via defineController", async () => {
    const userController = defineController<NodeHttpRequest>({
      prefix: "/users",
      middleware: [
        async (ctx, next) => {
          ctx.state["auth"] = "admin";
          return next();
        },
      ],
      routes(routes) {
        routes.get("/", (ctx) => ctx.json({ auth: ctx.state["auth"], list: [1, 2] }));
        routes.get("/:id", (ctx) => ctx.json({ auth: ctx.state["auth"], user: ctx.params.id }));
      },
    });

    const app = createApplication({ http: { port: 0 } });
    openApps.push(app);

    app.registerController(userController);
    const address = await app.listen();

    const listRes = await sendRequest(address.port, "/users");
    expect(listRes.statusCode).toBe(200);
    expect(JSON.parse(listRes.body)).toEqual({ auth: "admin", list: [1, 2] });

    const getRes = await sendRequest(address.port, "/users/100");
    expect(getRes.statusCode).toBe(200);
    expect(JSON.parse(getRes.body)).toEqual({ auth: "admin", user: "100" });
  });

  it("supports class-based controllers with bound method actions and this context", async () => {
    class GreetingController {
      private readonly greeting = "Hello";

      greet(ctx: HandlerContext<NodeHttpRequest>): HttpResponse {
        const name = ctx.params["name"] ?? "World";
        return ctx.json({ message: `${this.greeting}, ${name}!` });
      }

      customGreet(ctx: HandlerContext<NodeHttpRequest>): HttpResponse {
        const lang = ctx.getQuery("lang") ?? "en";
        return ctx.text(`${this.greeting} in ${lang}`);
      }
    }

    const app = createApplication({ http: { port: 0 } });
    openApps.push(app);

    app.registerController(GreetingController, {
      prefix: "/greet",
      routes: {
        "GET /:name": "greet",
        "GET /custom": "customGreet",
      },
    });

    const address = await app.listen();

    const res1 = await sendRequest(address.port, "/greet/Alice");
    expect(res1.statusCode).toBe(200);
    expect(JSON.parse(res1.body)).toEqual({ message: "Hello, Alice!" });

    const res2 = await sendRequest(address.port, "/greet/custom?lang=es");
    expect(res2.statusCode).toBe(200);
    expect(res2.body).toBe("Hello in es");
  });

  it("supports class controllers with static routes declaration", async () => {
    class HealthController {
      static readonly prefix = "/health";
      static readonly routes = {
        "GET /live": "live",
        "GET /ready": "ready",
      } as const;

      live(ctx: HandlerContext<NodeHttpRequest>): HttpResponse {
        return ctx.json({ status: "alive" });
      }

      ready(ctx: HandlerContext<NodeHttpRequest>): HttpResponse {
        return ctx.json({ status: "ready" });
      }
    }

    const app = createApplication({ http: { port: 0 } });
    openApps.push(app);

    app.registerController(HealthController);
    const address = await app.listen();

    const liveRes = await sendRequest(address.port, "/health/live");
    expect(JSON.parse(liveRes.body)).toEqual({ status: "alive" });

    const readyRes = await sendRequest(address.port, "/health/ready");
    expect(JSON.parse(readyRes.body)).toEqual({ status: "ready" });
  });

  it("supports controller instances directly in registerController", async () => {
    class CounterService {
      count = 0;
      increment() {
        return ++this.count;
      }
    }

    class CounterController {
      constructor(private readonly service: CounterService) {}

      tick(ctx: HandlerContext<NodeHttpRequest>): HttpResponse {
        return ctx.json({ count: this.service.increment() });
      }
    }

    const service = new CounterService();
    const controller = new CounterController(service);

    const app = createApplication({ http: { port: 0 } });
    openApps.push(app);

    app.controller(controller, {
      prefix: "/counter",
      routes: { "POST /tick": "tick" },
    });

    const address = await app.listen();

    const tick1 = await sendRequest(address.port, "/counter/tick", { method: "POST" });
    expect(JSON.parse(tick1.body)).toEqual({ count: 1 });

    const tick2 = await sendRequest(address.port, "/counter/tick", { method: "POST" });
    expect(JSON.parse(tick2.body)).toEqual({ count: 2 });
  });

  it("supports route-specific middleware on individual controller actions", async () => {
    const auditLog: string[] = [];

    class AccountController {
      static readonly prefix = "/account";

      profile(ctx: HandlerContext<NodeHttpRequest>): HttpResponse {
        return ctx.json({ role: ctx.state["role"] });
      }

      adminSettings(ctx: HandlerContext<NodeHttpRequest>): HttpResponse {
        return ctx.json({ role: ctx.state["role"], secret: "vip" });
      }
    }

    const app = createApplication({ http: { port: 0 } });
    openApps.push(app);

    app.registerController(AccountController, {
      middleware: [
        async (ctx, next) => {
          auditLog.push(`controller:${ctx.pathname}`);
          ctx.state["role"] = "user";
          return next();
        },
      ],
      routes: {
        "GET /profile": "profile",
        "GET /admin": {
          action: "adminSettings",
          middleware: [
            async (ctx, next) => {
              auditLog.push("action:admin");
              ctx.state["role"] = "superadmin";
              return next();
            },
          ],
        },
      },
    });

    const address = await app.listen();

    const profileRes = await sendRequest(address.port, "/account/profile");
    expect(JSON.parse(profileRes.body)).toEqual({ role: "user" });
    expect(auditLog).toEqual(["controller:/account/profile"]);

    auditLog.length = 0;
    const adminRes = await sendRequest(address.port, "/account/admin");
    expect(JSON.parse(adminRes.body)).toEqual({ role: "superadmin", secret: "vip" });
    expect(auditLog).toEqual(["controller:/account/admin", "action:admin"]);
  });

  it("throws RouteDefinitionError at registration when controller action method does not exist", () => {
    class IncompleteController {
      readonly empty = true;
    }

    const app = createApplication();
    openApps.push(app);

    expect(() => {
      app.registerController(IncompleteController, {
        // @ts-expect-error Intentional invalid action name to verify runtime guard
        routes: { "GET /missing": "doesNotExist" },
      });
      // Accessing app.router triggers compilation and validates action maps
      const _router = app.router;
      expect(_router).toBeDefined();
    }).toThrow(RouteDefinitionError);
  });

  it("resolves class controllers using application DI container when available", async () => {
    class DatabaseService {
      getData() {
        return ["row1", "row2"];
      }
    }

    class ReportController {
      static readonly inject = [DatabaseService] as const;
      constructor(private readonly db: DatabaseService) {}

      list(ctx: HandlerContext<NodeHttpRequest>): HttpResponse {
        return ctx.json({ data: this.db.getData() });
      }
    }

    const app = createApplication({
      http: { port: 0 },
      providers: [DatabaseService, ReportController],
    });
    openApps.push(app);

    app.registerController(ReportController, {
      prefix: "/reports",
      routes: { "GET /": "list" },
    });

    const address = await app.listen();

    const res = await sendRequest(address.port, "/reports");
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ data: ["row1", "row2"] });
  });
});

describe("Phase 06: Error Handling Integration", () => {
  it("formats unhandled controller errors as RFC 7807 Problem Details", async () => {
    const app = createApplication({ http: { port: 0 } });
    openApps.push(app);

    app.get("/crash", () => {
      throw new Error("Database connection lost");
    });

    const address = await app.listen();

    const res = await sendRequest(address.port, "/crash");
    expect(res.statusCode).toBe(500);
    expect(res.headers["content-type"]).toContain("application/problem+json");

    const problem = JSON.parse(res.body) as Record<string, unknown>;
    expect(problem["status"]).toBe(500);
    expect(problem["title"]).toBe("Internal Server Error");
    expect(problem["type"]).toBe("https://rovixjs.dev/errors/500");
  });

  it("properly propagates typed HttpError classes to client responses", async () => {
    const app = createApplication({ http: { port: 0 } });
    openApps.push(app);

    app.get("/bad-req", () => {
      throw new BadRequestError("Invalid payload identifier");
    });
    app.get("/unauthorized", () => {
      throw new UnauthorizedError("Bearer token missing");
    });
    app.get("/not-found", () => {
      throw new NotFoundError("Resource not located");
    });

    const address = await app.listen();

    const r1 = await sendRequest(address.port, "/bad-req");
    expect(r1.statusCode).toBe(400);
    const p1 = JSON.parse(r1.body) as Record<string, unknown>;
    expect(p1["status"]).toBe(400);
    expect(p1["detail"]).toBe("Invalid payload identifier");

    const r2 = await sendRequest(address.port, "/unauthorized");
    expect(r2.statusCode).toBe(401);
    const p2 = JSON.parse(r2.body) as Record<string, unknown>;
    expect(p2["status"]).toBe(401);
    expect(p2["detail"]).toBe("Bearer token missing");

    const r3 = await sendRequest(address.port, "/not-found");
    expect(r3.statusCode).toBe(404);
    const p3 = JSON.parse(r3.body) as Record<string, unknown>;
    expect(p3["status"]).toBe(404);
    expect(p3["detail"]).toBe("Resource not located");
  });

  it("catches and handles async promise rejections in route handlers and middleware", async () => {
    const app = createApplication({ http: { port: 0 } });
    openApps.push(app);

    app.use(async (ctx, next) => {
      if (ctx.getQuery("failMw") === "true") {
        throw new BadRequestError("Middleware failure triggered");
      }
      return next();
    });

    app.get("/async-reject", async () => {
      await new Promise((r) => setTimeout(r, 5));
      throw new Error("Async failure");
    });

    const address = await app.listen();

    const mwRes = await sendRequest(address.port, "/async-reject?failMw=true");
    expect(mwRes.statusCode).toBe(400);

    const asyncRes = await sendRequest(address.port, "/async-reject");
    expect(asyncRes.statusCode).toBe(500);
  });
});

describe("Phase 06: End-to-End Real HTTP Verification & Edge Cases", () => {
  it("handles HEAD requests without transmitting body bytes while preserving GET headers", async () => {
    const app = createApplication({ http: { port: 0 } });
    openApps.push(app);

    app.get("/head-test", (ctx) =>
      ctx.json(
        { payload: "large data content that should not be transmitted in HEAD" },
        {
          headers: { "x-custom-meta": "rovix-head-v1" },
        },
      ),
    );

    const address = await app.listen();

    // GET request receives full body
    const getRes = await sendRequest(address.port, "/head-test", { method: "GET" });
    expect(getRes.statusCode).toBe(200);
    expect(getRes.headers["x-custom-meta"]).toBe("rovix-head-v1");
    expect(getRes.headers["content-type"]).toBe("application/json; charset=utf-8");
    expect(getRes.body.length).toBeGreaterThan(0);

    // HEAD request receives headers but empty body
    const headRes = await sendRequest(address.port, "/head-test", { method: "HEAD" });
    expect(headRes.statusCode).toBe(200);
    expect(headRes.headers["x-custom-meta"]).toBe("rovix-head-v1");
    expect(headRes.headers["content-type"]).toBe("application/json; charset=utf-8");
    expect(headRes.body).toBe("");
  });

  it("handles complex route groups and nested middleware execution order", async () => {
    const trace: string[] = [];

    const app = createApplication({ http: { port: 0 } });
    openApps.push(app);

    app.use(async (_ctx, next) => {
      trace.push("app-in");
      const res = await next();
      trace.push("app-out");
      return res;
    });

    app.group(
      "/api",
      {
        middleware: [
          async (_ctx, next) => {
            trace.push("api-in");
            const res = await next();
            trace.push("api-out");
            return res;
          },
        ],
      },
      (api) => {
        api.group(
          "/v1",
          {
            middleware: [
              async (_ctx, next) => {
                trace.push("v1-in");
                const res = await next();
                trace.push("v1-out");
                return res;
              },
            ],
          },
          (v1) => {
            v1.get("/nested", (ctx) => {
              trace.push("handler");
              return ctx.text("nested-done");
            });
          },
        );
      },
    );

    const address = await app.listen();

    const res = await sendRequest(address.port, "/api/v1/nested");
    expect(res.statusCode).toBe(200);
    expect(res.body).toBe("nested-done");

    // Strictly verifies outer-to-inner dispatch and reverse unwind
    expect(trace).toEqual(["app-in", "api-in", "v1-in", "handler", "v1-out", "api-out", "app-out"]);
  });
});
