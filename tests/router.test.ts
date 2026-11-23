import { request as sendNodeRequest } from "node:http";

import { afterEach, describe, expect, it } from "vitest";

import { type HttpRequest } from "../packages/http/src/index.js";
import {
  createNodeHttpApplication,
  type NodeHttpApplication,
  type NodeHttpRequest,
} from "../packages/node/src/index.js";
import {
  createRouter,
  RouteConflictError,
  RouteDefinitionError,
  RouteRequestTargetError,
  STANDARD_HTTP_METHODS,
  type RouteContext,
} from "../packages/router/src/index.js";

interface ReceivedResponse {
  readonly body: string;
  readonly statusCode: number;
}

const openApplications: Array<NodeHttpApplication<unknown>> = [];
const emptyBody: AsyncIterable<Uint8Array> = Object.freeze({
  async *[Symbol.asyncIterator]() {
    // Request fixtures in this suite do not carry a body.
  },
});

function request(method: string, url: string): HttpRequest {
  return Object.freeze({
    body: emptyBody,
    headers: Object.freeze({}),
    method,
    signal: new AbortController().signal,
    url,
  });
}

async function sendRequest(port: number, path: string): Promise<ReceivedResponse> {
  return new Promise<ReceivedResponse>((resolve, reject) => {
    const outgoing = sendNodeRequest(
      { agent: false, host: "127.0.0.1", path, port },
      (response) => {
        const chunks: Uint8Array[] = [];

        response.on("data", (chunk: Uint8Array) => {
          chunks.push(chunk);
        });
        response.once("end", () => {
          resolve({
            body: Buffer.concat(chunks).toString("utf8"),
            statusCode: response.statusCode ?? 0,
          });
        });
      },
    );

    outgoing.once("error", reject);
    outgoing.end();
  });
}

async function sendHttpRequest(
  port: number,
  path: string,
  method = "GET",
): Promise<{
  readonly body: string;
  readonly headers: Record<string, string | string[] | undefined>;
  readonly statusCode: number;
}> {
  return new Promise((resolve, reject) => {
    const outgoing = sendNodeRequest(
      { agent: false, host: "127.0.0.1", method, path, port },
      (response) => {
        const chunks: Uint8Array[] = [];

        response.on("data", (chunk: Uint8Array) => {
          chunks.push(chunk);
        });
        response.once("end", () => {
          resolve({
            body: Buffer.concat(chunks).toString("utf8"),
            headers: response.headers,
            statusCode: response.statusCode ?? 0,
          });
        });
      },
    );

    outgoing.once("error", reject);
    outgoing.end();
  });
}

afterEach(async () => {
  await Promise.allSettled(openApplications.splice(0).map((application) => application.shutdown()));
});

describe("router matching and dispatch", () => {
  it("matches static routes and exposes deterministic immutable route information", async () => {
    const router = createRouter((routes) => {
      routes.get("/zeta", () => ({ body: "zeta", statusCode: 200 }));
      routes.get("/alpha", { id: "alpha.read", metadata: { tag: "example" } }, () => ({
        body: "alpha",
        statusCode: 200,
      }));
    });

    await expect(router.handle(request("GET", "/alpha"))).resolves.toMatchObject({
      body: "alpha",
      statusCode: 200,
    });
    expect(router.routes.map((route) => route.path)).toEqual(["/alpha", "/zeta"]);
    expect(router.routes[0]).toMatchObject({
      id: "alpha.read",
      metadata: { tag: "example" },
      methods: ["GET"],
    });
    expect(Object.isFrozen(router.routes)).toBe(true);
    expect(Object.isFrozen(router.routes[0])).toBe(true);
  });

  it("matches decoded dynamic parameters and separates pathname from query text", async () => {
    let captured: RouteContext | undefined;
    const router = createRouter((routes) => {
      routes.get("/users/:userId", (context) => {
        captured = context;
        return { body: context.params["userId"], statusCode: 200 };
      });
    });

    await expect(
      router.handle(request("GET", "/users/Tonmoy%20Ahmed?expand=teams&active=true")),
    ).resolves.toMatchObject({ body: "Tonmoy Ahmed", statusCode: 200 });
    expect(captured).toMatchObject({
      pathname: "/users/Tonmoy%20Ahmed",
      queryString: "expand=teams&active=true",
    });
    expect(captured?.request.url).toBe("/users/Tonmoy%20Ahmed?expand=teams&active=true");
    expect(Object.getPrototypeOf(captured?.params)).toBeNull();
    expect(Object.isFrozen(captured?.params)).toBe(true);
    expect(router.match("GET", "/users/42?view=full")).toMatchObject({
      params: { userId: "42" },
      queryString: "view=full",
      route: { path: "/users/:userId" },
    });
  });

  it("uses static, then dynamic, then catch-all precedence regardless of registration order", async () => {
    const router = createRouter((routes) => {
      routes.get("/files/*path", ({ params }) => ({
        body: `catch:${params["path"] ?? ""}`,
        statusCode: 200,
      }));
      routes.get("/files/:name", ({ params }) => ({
        body: `dynamic:${params["name"] ?? ""}`,
        statusCode: 200,
      }));
      routes.get("/files/new", () => ({ body: "static", statusCode: 200 }));
    });

    await expect(router.handle(request("GET", "/files/new"))).resolves.toMatchObject({
      body: "static",
    });
    await expect(router.handle(request("GET", "/files/readme"))).resolves.toMatchObject({
      body: "dynamic:readme",
    });
    await expect(router.handle(request("GET", "/files/docs/start"))).resolves.toMatchObject({
      body: "catch:docs/start",
    });
  });

  it("matches multiple declared methods exactly without implicit HEAD behavior", async () => {
    const router = createRouter((routes) => {
      routes.on(["post", "GET"], "/health", ({ request: incoming }) => ({
        body: incoming.method,
        statusCode: 200,
      }));
    });

    await expect(router.handle(request("GET", "/health"))).resolves.toMatchObject({ body: "GET" });
    await expect(router.handle(request("POST", "/health"))).resolves.toMatchObject({
      body: "POST",
    });
    await expect(router.handle(request("HEAD", "/health"))).resolves.toMatchObject({
      statusCode: 404,
    });
    await expect(router.handle(request("get", "/health"))).resolves.toMatchObject({
      statusCode: 404,
    });
  });

  it("returns a default 404 and runs application middleware for unmatched routes", async () => {
    const events: string[] = [];
    const router = createRouter((routes) => {
      routes.use(async (_context, next) => {
        events.push("before");
        const response = await next();
        events.push("after");
        return response;
      });
    });

    await expect(router.handle(request("GET", "/missing"))).resolves.toEqual({
      body: "Not Found",
      headers: { "content-type": "text/plain; charset=utf-8" },
      statusCode: 404,
    });
    expect(events).toEqual(["before", "after"]);
  });

  it("supports custom not-found handling with parsed request context", async () => {
    const router = createRouter(() => undefined, {
      notFound: ({ pathname, queryString }) => ({
        body: `${pathname}?${queryString}`,
        statusCode: 404,
      }),
    });

    await expect(router.handle(request("GET", "/missing?reason=test"))).resolves.toMatchObject({
      body: "/missing?reason=test",
      statusCode: 404,
    });
  });

  it("normalizes duplicate and trailing separators or enforces strict trailing slashes", async () => {
    const ignored = createRouter((routes) => {
      routes.get("//users///", () => ({ statusCode: 204 }));
    });
    const strict = createRouter(
      (routes) => {
        routes.get("/users", () => ({ statusCode: 204 }));
      },
      { trailingSlash: "strict" },
    );

    await expect(ignored.handle(request("GET", "//users///"))).resolves.toMatchObject({
      statusCode: 204,
    });
    expect(ignored.routes[0]?.path).toBe("/users");
    await expect(strict.handle(request("GET", "/users/"))).resolves.toMatchObject({
      statusCode: 404,
    });
  });

  it("accepts safe absolute-form request targets", () => {
    const router = createRouter((routes) => {
      routes.get("/status", () => ({ statusCode: 204 }));
    });

    expect(router.match("GET", "https://api.example.test/status?full=yes")).toMatchObject({
      pathname: "/status",
      queryString: "full=yes",
    });
  });

  it.each(["/users/%", "/users/%2F", "/users/%00", "/users#fragment"])(
    "returns 400 for malformed or unsafe target %s",
    async (url) => {
      const router = createRouter((routes) => {
        routes.get("/users/:id", () => ({ statusCode: 204 }));
      });

      await expect(router.handle(request("GET", url))).resolves.toMatchObject({
        body: "Bad Request",
        statusCode: 400,
      });
      expect(() => router.match("GET", url)).toThrow(RouteRequestTargetError);
    },
  );
});

describe("route registration", () => {
  it("closes registration after router compilation", () => {
    let capturedRegistry: Parameters<Parameters<typeof createRouter>[0]>[0] | undefined;

    createRouter((routes) => {
      capturedRegistry = routes;
    });

    expect(() => {
      capturedRegistry?.get("/late", () => ({ statusCode: 204 }));
    }).toThrow(RouteDefinitionError);
  });

  it("rejects semantically identical dynamic patterns for the same method", () => {
    expect(() =>
      createRouter((routes) => {
        routes.get("/users/:id", { id: "users.by-id" }, () => ({ statusCode: 204 }));
        routes.get("/users/:name", { id: "users.by-name" }, () => ({ statusCode: 204 }));
      }),
    ).toThrow(RouteConflictError);
  });

  it("allows the same path for different methods", async () => {
    const router = createRouter((routes) => {
      routes.get("/users", () => ({ body: "read", statusCode: 200 }));
      routes.post("/users", () => ({ body: "create", statusCode: 201 }));
    });

    await expect(router.handle(request("GET", "/users"))).resolves.toMatchObject({ body: "read" });
    await expect(router.handle(request("POST", "/users"))).resolves.toMatchObject({
      body: "create",
    });
  });

  it.each([
    [
      "a route without a leading slash",
      () => {
        createRouter((routes) => {
          routes.get("users", () => ({ statusCode: 204 }));
        });
      },
    ],
    [
      "a non-terminal catch-all",
      () => {
        createRouter((routes) => {
          routes.get("/files/*path/end", () => ({ statusCode: 204 }));
        });
      },
    ],
    [
      "a route query",
      () => {
        createRouter((routes) => {
          routes.get("/users?all=true", () => ({ statusCode: 204 }));
        });
      },
    ],
    [
      "duplicate methods",
      () => {
        createRouter((routes) => {
          routes.on(["GET", "get"], "/users", () => ({ statusCode: 204 }));
        });
      },
    ],
  ])("rejects %s", (_name, create) => {
    expect(create).toThrow(RouteDefinitionError);
  });
});

describe("router middleware", () => {
  it("runs application, nested group, route middleware, and handler in outer-to-inner order", async () => {
    const events: string[] = [];
    const around =
      (name: string) => async (_context: RouteContext, next: () => Promise<unknown>) => {
        events.push(`${name}:before`);
        const response = await next();
        events.push(`${name}:after`);
        return response as { readonly statusCode: number };
      };
    const router = createRouter((routes) => {
      routes.group("/api", { middleware: [around("group")] }, (api) => {
        api.get("/users/:id", { middleware: [around("route")] }, () => {
          events.push("handler");
          return { statusCode: 204 };
        });
      });
      routes.use(around("global"));
    });

    await expect(router.handle(request("GET", "/api/users/42"))).resolves.toMatchObject({
      statusCode: 204,
    });
    expect(events).toEqual([
      "global:before",
      "group:before",
      "route:before",
      "handler",
      "route:after",
      "group:after",
      "global:after",
    ]);
  });

  it("short-circuits route handlers and propagates middleware failures", async () => {
    const failure = new Error("route middleware failed");
    const short = createRouter((routes) => {
      routes.get("/private", { middleware: [() => ({ body: "denied", statusCode: 403 })] }, () => ({
        body: "handler",
        statusCode: 200,
      }));
    });
    const throwing = createRouter((routes) => {
      routes.use(() => {
        throw failure;
      });
      routes.get("/failure", () => ({ statusCode: 204 }));
    });

    await expect(short.handle(request("GET", "/private"))).resolves.toMatchObject({
      body: "denied",
      statusCode: 403,
    });
    await expect(throwing.handle(request("GET", "/failure"))).rejects.toBe(failure);
  });
});

describe("Node.js and Core lifecycle integration", () => {
  it("serves routed requests through the existing Node.js application lifecycle", async () => {
    const events: string[] = [];
    const router = createRouter<NodeHttpRequest>((routes) => {
      routes.use(async (_context, next) => {
        events.push("global");
        return next();
      });
      routes.get(
        "/users/:id",
        {
          middleware: [
            async (_context, next) => {
              events.push("route");
              return next();
            },
          ],
        },
        ({ params, queryString, request: incoming }) => ({
          body: `${params["id"] ?? ""}|${queryString}|${incoming.raw.method ?? ""}`,
          statusCode: 200,
        }),
      );
    });
    const application = createNodeHttpApplication({
      configuration: { input: { phase: 5 }, validate: (value) => value },
      handler: router.handle,
      http: { host: "127.0.0.1", port: 0 },
      initialize: () => {
        events.push("initialize");
      },
    });
    openApplications.push(application);

    await application.initialize();
    const port = application.address?.port;

    expect(application.state).toBe("ready");
    expect(port).toBeTypeOf("number");
    await expect(sendRequest(port as number, "/users/42?expand=team")).resolves.toEqual({
      body: "42|expand=team|GET",
      statusCode: 200,
    });
    expect(events).toEqual(["initialize", "global", "route"]);

    await application.shutdown();
    expect(application.state).toBe("stopped");
  });
});

describe("routes.all and standard HTTP methods", () => {
  it("exposes frozen standard HTTP methods", () => {
    expect(STANDARD_HTTP_METHODS).toEqual([
      "DELETE",
      "GET",
      "HEAD",
      "OPTIONS",
      "PATCH",
      "POST",
      "PUT",
    ]);
    expect(Object.isFrozen(STANDARD_HTTP_METHODS)).toBe(true);
  });

  it("registers and dispatches all standard HTTP methods via routes.all()", async () => {
    const router = createRouter((routes) => {
      routes.all("/resource", ({ request: incoming }) => ({
        body: `handled:${incoming.method}`,
        statusCode: 200,
      }));
    });

    for (const method of STANDARD_HTTP_METHODS) {
      const response = await router.handle(request(method, "/resource"));
      expect(response).toMatchObject({
        body: `handled:${method}`,
        statusCode: 200,
      });
    }

    const routeInfo = router.routes.find((route) => route.path === "/resource");
    expect(routeInfo?.methods).toEqual([
      "DELETE",
      "GET",
      "HEAD",
      "OPTIONS",
      "PATCH",
      "POST",
      "PUT",
    ]);
  });

  it("supports options with routes.all() and rejects duplicate methods", () => {
    const router = createRouter((routes) => {
      routes.all("/api/test", { id: "test.all", metadata: { scope: "public" } }, () => ({
        statusCode: 204,
      }));
    });

    const route = router.routes.find((r) => r.id === "test.all");
    expect(route).toBeDefined();
    expect(route?.metadata).toEqual({ scope: "public" });

    expect(() =>
      createRouter((routes) => {
        routes.all("/resource", () => ({ statusCode: 200 }));
        routes.get("/resource", () => ({ statusCode: 200 }));
      }),
    ).toThrow(RouteConflictError);
  });
});

describe("multi-parameter dynamic routing and type safety", () => {
  it("extracts multiple route parameters accurately", async () => {
    let capturedParams: Record<string, string | undefined> | undefined;
    const router = createRouter((routes) => {
      routes.get("/users/:userId/posts/:postId", (context) => {
        capturedParams = context.params;
        return {
          body: `${context.params["userId"] ?? ""}:${context.params["postId"] ?? ""}`,
          statusCode: 200,
        };
      });
    });

    const response = await router.handle(request("GET", "/users/usr-42/posts/post-99"));
    expect(response).toMatchObject({
      body: "usr-42:post-99",
      statusCode: 200,
    });
    expect(capturedParams).toEqual({
      postId: "post-99",
      userId: "usr-42",
    });
    expect(Object.isFrozen(capturedParams)).toBe(true);
    expect(Object.getPrototypeOf(capturedParams)).toBeNull();
  });

  it("respects static over dynamic over catch-all at multi-parameter depths", async () => {
    const router = createRouter((routes) => {
      routes.get("/users/:userId/posts/*tags", ({ params }) => ({
        body: `catch:${params["userId"] ?? ""}:${params["tags"] ?? ""}`,
        statusCode: 200,
      }));
      routes.get("/users/:userId/posts/:postId", ({ params }) => ({
        body: `dynamic:${params["userId"] ?? ""}:${params["postId"] ?? ""}`,
        statusCode: 200,
      }));
      routes.get("/users/:userId/posts/featured", ({ params }) => ({
        body: `static:${params["userId"] ?? ""}`,
        statusCode: 200,
      }));
    });

    await expect(
      router.handle(request("GET", "/users/alice/posts/featured")),
    ).resolves.toMatchObject({
      body: "static:alice",
      statusCode: 200,
    });

    await expect(router.handle(request("GET", "/users/alice/posts/p123"))).resolves.toMatchObject({
      body: "dynamic:alice:p123",
      statusCode: 200,
    });

    await expect(
      router.handle(request("GET", "/users/alice/posts/tech/nodejs/web")),
    ).resolves.toMatchObject({
      body: "catch:alice:tech/nodejs/web",
      statusCode: 200,
    });
  });

  it("handles catch-all parameters with multiple slashes", async () => {
    const router = createRouter((routes) => {
      routes.get("/files/*filePath", ({ params }) => ({
        body: params["filePath"] ?? "",
        statusCode: 200,
      }));
    });

    const response = await router.handle(request("GET", "/files/nested/deeply/document.pdf"));
    expect(response).toMatchObject({
      body: "nested/deeply/document.pdf",
      statusCode: 200,
    });
  });
});

describe("findAllowedMethods introspection", () => {
  it("returns sorted allowed methods for an existing route path", () => {
    const router = createRouter((routes) => {
      routes.get("/items", () => ({ statusCode: 200 }));
      routes.post("/items", () => ({ statusCode: 201 }));
      routes.delete("/items", () => ({ statusCode: 204 }));
    });

    expect(router.findAllowedMethods("/items")).toEqual(["DELETE", "GET", "POST"]);
  });

  it("returns empty array for non-existent routes", () => {
    const router = createRouter((routes) => {
      routes.get("/items", () => ({ statusCode: 200 }));
    });

    expect(router.findAllowedMethods("/unknown")).toEqual([]);
  });

  it("respects strict trailing slash settings", () => {
    const strictRouter = createRouter(
      (routes) => {
        routes.get("/items", () => ({ statusCode: 200 }));
      },
      { trailingSlash: "strict" },
    );

    expect(strictRouter.findAllowedMethods("/items")).toEqual(["GET"]);
    expect(strictRouter.findAllowedMethods("/items/")).toEqual([]);
  });

  it("throws RouteRequestTargetError on malformed URL target", () => {
    const router = createRouter((routes) => {
      routes.get("/items", () => ({ statusCode: 200 }));
    });

    expect(() => router.findAllowedMethods("/items/%")).toThrow(RouteRequestTargetError);
  });
});

describe("HTTP method mismatch handling (405 Method Not Allowed)", () => {
  it("defaults to 404 when methodNotAllowed is disabled (preserving baseline compatibility)", async () => {
    const router = createRouter((routes) => {
      routes.get("/users", () => ({ statusCode: 200 }));
    });

    await expect(router.handle(request("POST", "/users"))).resolves.toMatchObject({
      body: "Not Found",
      statusCode: 404,
    });
  });

  it("returns 405 with Allow header when methodNotAllowed: true", async () => {
    const router = createRouter(
      (routes) => {
        routes.get("/articles", () => ({ statusCode: 200 }));
        routes.put("/articles", () => ({ statusCode: 200 }));
        routes.delete("/articles", () => ({ statusCode: 204 }));
      },
      { methodNotAllowed: true },
    );

    const response = await router.handle(request("POST", "/articles"));
    expect(response).toMatchObject({
      body: "Method Not Allowed",
      headers: {
        allow: "DELETE, GET, PUT",
        "content-type": "text/plain; charset=utf-8",
      },
      statusCode: 405,
    });
  });

  it("still returns 404 for completely unmatched paths when methodNotAllowed: true", async () => {
    const router = createRouter(
      (routes) => {
        routes.get("/articles", () => ({ statusCode: 200 }));
      },
      { methodNotAllowed: true },
    );

    await expect(router.handle(request("POST", "/not-here"))).resolves.toMatchObject({
      statusCode: 404,
    });
  });

  it("supports custom methodNotAllowed handler with context and allowedMethods", async () => {
    const router = createRouter(
      (routes) => {
        routes.get("/orders", () => ({ statusCode: 200 }));
        routes.post("/orders", () => ({ statusCode: 201 }));
      },
      {
        methodNotAllowed: (context, allowedMethods) => ({
          body: JSON.stringify({
            allowed: allowedMethods,
            path: context.pathname,
            requestedMethod: context.request.method,
          }),
          headers: {
            allow: allowedMethods.join(", "),
            "content-type": "application/json",
          },
          statusCode: 405,
        }),
      },
    );

    const response = await router.handle(request("DELETE", "/orders"));
    expect(response.statusCode).toBe(405);
    expect(response.headers?.["allow"]).toBe("GET, POST");
    expect(response.headers?.["content-type"]).toBe("application/json");
    expect(JSON.parse(response.body as string)).toEqual({
      allowed: ["GET", "POST"],
      path: "/orders",
      requestedMethod: "DELETE",
    });
  });

  it("wraps methodNotAllowed in global middleware", async () => {
    const events: string[] = [];
    const router = createRouter(
      (routes) => {
        routes.use(async (_context, next) => {
          events.push("global:before");
          const res = await next();
          events.push("global:after");
          return {
            ...res,
            headers: { ...res.headers, "x-middleware": "executed" },
          };
        });
        routes.get("/data", () => ({ statusCode: 200 }));
      },
      { methodNotAllowed: true },
    );

    const response = await router.handle(request("PATCH", "/data"));
    expect(response.statusCode).toBe(405);
    expect(response.headers?.["x-middleware"]).toBe("executed");
    expect(events).toEqual(["global:before", "global:after"]);
  });

  it("validates methodNotAllowed option type", () => {
    expect(() =>
      createRouter(() => undefined, {
        // @ts-expect-error Invalid option type
        methodNotAllowed: "invalid",
      }),
    ).toThrow(RouteDefinitionError);
  });
});

describe("automatic HEAD handling (autoHead)", () => {
  it("executes GET route and strips body for HEAD request when autoHead: true", async () => {
    let getInvoked = false;
    const router = createRouter(
      (routes) => {
        routes.get("/page", () => {
          getInvoked = true;
          return {
            body: "full-page-html-content",
            headers: {
              "content-type": "text/html",
              "x-custom-header": "test-val",
            },
            statusCode: 200,
          };
        });
      },
      { autoHead: true },
    );

    const response = await router.handle(request("HEAD", "/page"));
    expect(getInvoked).toBe(true);
    expect(response.statusCode).toBe(200);
    expect(response.headers).toEqual({
      "content-type": "text/html",
      "x-custom-header": "test-val",
    });
    expect(response.body).toBeUndefined();
  });

  it("prioritizes explicit HEAD route over autoHead fallback", async () => {
    let headInvoked = false;
    let getInvoked = false;

    const router = createRouter(
      (routes) => {
        routes.get("/profile", () => {
          getInvoked = true;
          return { body: "profile-body", statusCode: 200 };
        });
        routes.head("/profile", () => {
          headInvoked = true;
          return { headers: { "x-explicit": "head" }, statusCode: 200 };
        });
      },
      { autoHead: true },
    );

    const response = await router.handle(request("HEAD", "/profile"));
    expect(headInvoked).toBe(true);
    expect(getInvoked).toBe(false);
    expect(response.headers?.["x-explicit"]).toBe("head");
  });

  it("falls through to methodNotAllowed or notFound when no GET route exists for HEAD", async () => {
    const router = createRouter(
      (routes) => {
        routes.post("/submit", () => ({ statusCode: 201 }));
      },
      { autoHead: true, methodNotAllowed: true },
    );

    const response = await router.handle(request("HEAD", "/submit"));
    expect(response.statusCode).toBe(405);
  });

  it("validates autoHead option type", () => {
    expect(() =>
      createRouter(() => undefined, {
        // @ts-expect-error Invalid option type
        autoHead: "yes",
      }),
    ).toThrow(RouteDefinitionError);
  });
});

describe("automatic OPTIONS handling (autoOptions)", () => {
  it("returns 204 No Content with Allow header for OPTIONS request when autoOptions: true", async () => {
    const router = createRouter(
      (routes) => {
        routes.get("/api/v1/users", () => ({ statusCode: 200 }));
        routes.post("/api/v1/users", () => ({ statusCode: 201 }));
      },
      { autoOptions: true },
    );

    const response = await router.handle(request("OPTIONS", "/api/v1/users"));
    expect(response.statusCode).toBe(204);
    // Since GET is allowed, HEAD is also included in Allow alongside OPTIONS
    expect(response.headers?.["allow"]).toBe("GET, HEAD, OPTIONS, POST");
  });

  it("prioritizes explicit OPTIONS route over autoOptions", async () => {
    let explicitCalled = false;
    const router = createRouter(
      (routes) => {
        routes.get("/data", () => ({ statusCode: 200 }));
        routes.options("/data", () => {
          explicitCalled = true;
          return {
            headers: { "access-control-allow-methods": "GET, OPTIONS" },
            statusCode: 200,
          };
        });
      },
      { autoOptions: true },
    );

    const response = await router.handle(request("OPTIONS", "/data"));
    expect(explicitCalled).toBe(true);
    expect(response.statusCode).toBe(200);
    expect(response.headers?.["access-control-allow-methods"]).toBe("GET, OPTIONS");
  });

  it("returns 404 for unmatched route path even with autoOptions: true", async () => {
    const router = createRouter(
      (routes) => {
        routes.get("/data", () => ({ statusCode: 200 }));
      },
      { autoOptions: true },
    );

    const response = await router.handle(request("OPTIONS", "/nonexistent"));
    expect(response.statusCode).toBe(404);
  });

  it("wraps autoOptions in global middleware", async () => {
    const events: string[] = [];
    const router = createRouter(
      (routes) => {
        routes.use(async (_context, next) => {
          events.push("mw:before");
          const res = await next();
          events.push("mw:after");
          return {
            ...res,
            headers: { ...res.headers, "x-handled-by": "global-middleware" },
          };
        });
        routes.put("/entry", () => ({ statusCode: 200 }));
      },
      { autoOptions: true },
    );

    const response = await router.handle(request("OPTIONS", "/entry"));
    expect(response.statusCode).toBe(204);
    expect(response.headers?.["x-handled-by"]).toBe("global-middleware");
    expect(events).toEqual(["mw:before", "mw:after"]);
  });

  it("validates autoOptions option type", () => {
    expect(() =>
      createRouter(() => undefined, {
        // @ts-expect-error Invalid option type
        autoOptions: 123,
      }),
    ).toThrow(RouteDefinitionError);
  });

  it("validates router configure callback and option types", () => {
    expect(() =>
      // @ts-expect-error Invalid configure callback
      createRouter("not-a-function"),
    ).toThrow(RouteDefinitionError);

    expect(() =>
      createRouter(() => undefined, {
        // @ts-expect-error Invalid trailingSlash
        trailingSlash: "slash",
      }),
    ).toThrow(RouteDefinitionError);

    expect(() =>
      createRouter(() => undefined, {
        // @ts-expect-error Invalid notFound
        notFound: "not-found",
      }),
    ).toThrow(RouteDefinitionError);
  });
});

describe("live HTTP socket integration for Phase 05 features", () => {
  it("serves live HTTP socket requests across routes.all methods", async () => {
    const router = createRouter<NodeHttpRequest>((routes) => {
      routes.all("/live/resource", ({ request: incoming }) => ({
        body: `socket:${incoming.raw.method ?? ""}`,
        statusCode: 200,
      }));
    });

    const application = createNodeHttpApplication({
      configuration: { input: {}, validate: (v) => v },
      handler: router.handle,
      http: { host: "127.0.0.1", port: 0 },
    });
    openApplications.push(application);

    await application.initialize();
    const port = application.address?.port as number;

    for (const method of ["GET", "POST", "PUT", "DELETE", "PATCH"]) {
      const result = await sendHttpRequest(port, "/live/resource", method);
      expect(result.statusCode).toBe(200);
      expect(result.body).toBe(`socket:${method}`);
    }

    await application.shutdown();
  });

  it("serves 405 Method Not Allowed with Allow header over live HTTP socket", async () => {
    const router = createRouter<NodeHttpRequest>(
      (routes) => {
        routes.get("/live/books", () => ({ body: "books", statusCode: 200 }));
        routes.post("/live/books", () => ({ body: "created", statusCode: 201 }));
      },
      { methodNotAllowed: true },
    );

    const application = createNodeHttpApplication({
      configuration: { input: {}, validate: (v) => v },
      handler: router.handle,
      http: { host: "127.0.0.1", port: 0 },
    });
    openApplications.push(application);

    await application.initialize();
    const port = application.address?.port as number;

    const result = await sendHttpRequest(port, "/live/books", "DELETE");
    expect(result.statusCode).toBe(405);
    expect(result.headers["allow"]).toBe("GET, POST");
    expect(result.body).toBe("Method Not Allowed");

    await application.shutdown();
  });

  it("serves autoHead and autoOptions over live HTTP socket", async () => {
    const router = createRouter<NodeHttpRequest>(
      (routes) => {
        routes.get("/live/preview", () => ({
          body: "preview-body-that-should-be-omitted-for-head",
          headers: { "x-preview-id": "prev-100" },
          statusCode: 200,
        }));
      },
      { autoHead: true, autoOptions: true },
    );

    const application = createNodeHttpApplication({
      configuration: { input: {}, validate: (v) => v },
      handler: router.handle,
      http: { host: "127.0.0.1", port: 0 },
    });
    openApplications.push(application);

    await application.initialize();
    const port = application.address?.port as number;

    // Test HEAD
    const headResult = await sendHttpRequest(port, "/live/preview", "HEAD");
    expect(headResult.statusCode).toBe(200);
    expect(headResult.headers["x-preview-id"]).toBe("prev-100");
    expect(headResult.body).toBe("");

    // Test OPTIONS
    const optionsResult = await sendHttpRequest(port, "/live/preview", "OPTIONS");
    expect(optionsResult.statusCode).toBe(204);
    expect(optionsResult.headers["allow"]).toBe("GET, HEAD, OPTIONS");

    await application.shutdown();
  });

  it("handles multi-parameter routes over live HTTP socket", async () => {
    const router = createRouter<NodeHttpRequest>((routes) => {
      routes.get("/orgs/:orgId/members/:memberId", ({ params }) => ({
        body: JSON.stringify({
          member: params["memberId"],
          org: params["orgId"],
        }),
        headers: { "content-type": "application/json" },
        statusCode: 200,
      }));
    });

    const application = createNodeHttpApplication({
      configuration: { input: {}, validate: (v) => v },
      handler: router.handle,
      http: { host: "127.0.0.1", port: 0 },
    });
    openApplications.push(application);

    await application.initialize();
    const port = application.address?.port as number;

    const result = await sendHttpRequest(port, "/orgs/engineering/members/m-404");
    expect(result.statusCode).toBe(200);
    expect(JSON.parse(result.body)).toEqual({
      member: "m-404",
      org: "engineering",
    });

    await application.shutdown();
  });
});
