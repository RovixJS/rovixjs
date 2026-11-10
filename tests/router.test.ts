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
