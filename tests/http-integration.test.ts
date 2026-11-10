import { request as sendNodeRequest } from "node:http";

import { afterEach, describe, expect, it } from "vitest";

import {
  HttpServerConfigurationError,
  defaultHttpServerConfiguration,
  resolveHttpServerConfiguration,
} from "../packages/http/src/index.js";
import {
  createNodeHttpApplication,
  createNodeHttpServer,
  type NodeHttpServerAdapter,
  type NodeHttpServerOptions,
} from "../packages/node/src/index.js";

interface CodedError extends Error {
  readonly cause?: unknown;
  readonly code: string;
}

interface ReceivedResponse {
  readonly body: string;
  readonly headers: Readonly<Record<string, string | readonly string[] | undefined>>;
  readonly statusCode: number;
}

interface RequestOptions {
  readonly body?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly method?: string;
  readonly path?: string;
  readonly port: number;
}

const openServers: NodeHttpServerAdapter[] = [];
const openApplications: Array<{ shutdown(): Promise<void> }> = [];

function createTestServer(options: Omit<NodeHttpServerOptions, "host">): NodeHttpServerAdapter {
  const server = createNodeHttpServer({ ...options, host: "127.0.0.1" });
  openServers.push(server);
  return server;
}

async function request(options: RequestOptions): Promise<ReceivedResponse> {
  return new Promise<ReceivedResponse>((resolve, reject) => {
    const request = sendNodeRequest(
      {
        agent: false,
        host: "127.0.0.1",
        method: options.method ?? "GET",
        path: options.path ?? "/",
        port: options.port,
        ...(options.headers === undefined ? {} : { headers: options.headers }),
      },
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

    request.once("error", reject);
    request.end(options.body);
  });
}

afterEach(async () => {
  await Promise.allSettled(openApplications.splice(0).map((application) => application.shutdown()));
  await Promise.allSettled(openServers.splice(0).map((server) => server.close()));
});

describe("HTTP contracts and configuration", () => {
  it("resolves immutable loopback defaults and explicit ephemeral configuration", () => {
    expect(defaultHttpServerConfiguration).toEqual({ host: "127.0.0.1", port: 3000 });
    expect(Object.isFrozen(defaultHttpServerConfiguration)).toBe(true);

    const resolved = resolveHttpServerConfiguration({ host: "localhost", port: 0 });

    expect(resolved).toEqual({ host: "localhost", port: 0 });
    expect(Object.isFrozen(resolved)).toBe(true);
  });

  it.each([
    [{ host: "" }, "host"],
    [{ host: "bad host" }, "host"],
    [{ port: -1 }, "port"],
    [{ port: 65_536 }, "port"],
    [{ port: 1.5 }, "port"],
  ] as const)("rejects invalid server configuration %j", (input, option) => {
    expect(() => resolveHttpServerConfiguration(input)).toThrow(HttpServerConfigurationError);

    try {
      resolveHttpServerConfiguration(input);
    } catch (error) {
      expect(error).toMatchObject({ code: "ROVIX_HTTP_CONFIGURATION_INVALID" });
      expect((error as Error).message).toContain(option);
    }
  });
});

describe("Node.js HTTP server adapter", () => {
  it("creates an idle adapter without opening a socket", () => {
    const server = createTestServer({
      handler: () => ({ statusCode: 204 }),
      port: 0,
    });

    expect(server.state).toBe("idle");
    expect(server.address).toBeUndefined();
    expect(server.nativeServer.listening).toBe(false);
    expect(server.configuration).toEqual({ host: "127.0.0.1", port: 0 });
  });

  it("starts on the configured host and an operating-system allocated port", async () => {
    const server = createTestServer({
      handler: () => ({ statusCode: 204 }),
      port: 0,
    });

    const address = await server.listen();

    expect(server.state).toBe("listening");
    expect(server.nativeServer.listening).toBe(true);
    expect(address).toEqual(server.address);
    expect(address.host).toBe("127.0.0.1");
    expect(address.port).toBeGreaterThan(0);
  });

  it("maps requests and writes typed responses over a real local socket", async () => {
    const server = createTestServer({
      handler: async (incoming) => {
        const chunks: Uint8Array[] = [];

        for await (const chunk of incoming.body) {
          chunks.push(chunk);
        }

        return {
          body: JSON.stringify({
            body: Buffer.concat(chunks).toString("utf8"),
            header: incoming.headers["x-phase"],
            method: incoming.method,
            url: incoming.url,
          }),
          headers: { "content-type": "application/json", "x-rovix": "phase-04" },
          statusCode: 201,
        };
      },
      port: 0,
    });
    const address = await server.listen();

    const response = await request({
      body: "payload",
      headers: { "content-type": "text/plain", "x-phase": "04" },
      method: "POST",
      path: "/foundation?ready=true",
      port: address.port,
    });

    expect(response.statusCode).toBe(201);
    expect(response.headers["content-type"]).toBe("application/json");
    expect(response.headers["x-rovix"]).toBe("phase-04");
    expect(JSON.parse(response.body)).toEqual({
      body: "payload",
      header: "04",
      method: "POST",
      url: "/foundation?ready=true",
    });
  });

  it("shares duplicate startup and shutdown operations", async () => {
    const server = createTestServer({
      handler: () => ({ statusCode: 204 }),
      port: 0,
    });

    const firstStart = server.listen();
    const secondStart = server.listen();
    expect(secondStart).toBe(firstStart);
    await firstStart;
    expect(server.listen()).toBe(firstStart);

    const firstClose = server.close();
    const secondClose = server.close();
    expect(secondClose).toBe(firstClose);
    await firstClose;
    expect(server.close()).toBe(firstClose);
    expect(server.state).toBe("closed");
  });

  it("coordinates shutdown requested while startup is in flight", async () => {
    const server = createTestServer({
      handler: () => ({ statusCode: 204 }),
      port: 0,
    });

    const startup = server.listen();
    const shutdown = server.close();

    const address = await startup;
    await shutdown;

    expect(address.port).toBeGreaterThan(0);
    expect(server.state).toBe("closed");
    expect(server.nativeServer.listening).toBe(false);
  });

  it("waits for an active response before completing graceful shutdown", async () => {
    let release: (() => void) | undefined;
    let markStarted: (() => void) | undefined;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const server = createTestServer({
      handler: async () => {
        markStarted?.();
        await gate;
        return { body: "done", statusCode: 200 };
      },
      port: 0,
    });
    const address = await server.listen();
    const response = request({ port: address.port });
    await started;

    let closed = false;
    const shutdown = server.close().then(() => {
      closed = true;
    });
    await Promise.resolve();
    expect(closed).toBe(false);

    release?.();
    await expect(response).resolves.toMatchObject({ body: "done", statusCode: 200 });
    await shutdown;
    expect(closed).toBe(true);
    expect(server.state).toBe("closed");
  });

  it("reports a port conflict, retains the cause, and cleans the failed adapter", async () => {
    const owner = createTestServer({
      handler: () => ({ statusCode: 204 }),
      port: 0,
    });
    const ownerAddress = await owner.listen();
    const contender = createTestServer({
      handler: () => ({ statusCode: 204 }),
      port: ownerAddress.port,
    });

    const failure = await contender.listen().catch((error: unknown) => error);

    expect(failure).toMatchObject({
      code: "ROVIX_HTTP_SERVER_STARTUP_FAILED",
      name: "HttpServerStartupError",
    });
    expect((failure as CodedError).cause).toMatchObject({ code: "EADDRINUSE" });
    expect(contender.state).toBe("failed");

    await contender.close();
    expect(contender.state).toBe("closed");
    expect(contender.nativeServer.listening).toBe(false);
  });

  it("prevents startup after the adapter has been closed", async () => {
    const server = createTestServer({
      handler: () => ({ statusCode: 204 }),
      port: 0,
    });
    await server.close();

    await expect(server.listen()).rejects.toMatchObject({
      code: "ROVIX_HTTP_INVALID_SERVER_STATE",
      name: "HttpServerStateError",
    });
  });

  it("propagates request failures to the error hooks and uses their response", async () => {
    const originalFailure = new Error("handler failed");
    const observed: unknown[] = [];
    const server = createTestServer({
      handleRequestError: (cause, incoming) => {
        expect(cause).toBe(originalFailure);
        return { body: incoming.url, statusCode: 503 };
      },
      handler: () => {
        throw originalFailure;
      },
      onError: (cause) => observed.push(cause),
      port: 0,
    });
    const address = await server.listen();

    const response = await request({ path: "/failed", port: address.port });

    expect(response).toMatchObject({ body: "/failed", statusCode: 503 });
    expect(observed).toEqual([originalFailure]);
  });

  it("contains invalid response failures behind the safe fallback", async () => {
    const observed: unknown[] = [];
    const server = createTestServer({
      handler: () => ({ statusCode: 42 }),
      onError: (cause) => observed.push(cause),
      port: 0,
    });
    const address = await server.listen();

    const response = await request({ port: address.port });

    expect(response).toMatchObject({ body: "Internal Server Error", statusCode: 500 });
    expect(observed).toHaveLength(1);
    expect(observed[0]).toMatchObject({
      code: "ROVIX_HTTP_RESPONSE_INVALID",
      name: "HttpResponseError",
    });
  });
});

describe("Core HTTP lifecycle integration", () => {
  it("becomes ready only after listening and closes the server as an owned resource", async () => {
    const app = createNodeHttpApplication({
      configuration: {
        input: { service: "http-test" },
        validate: (value) => value,
      },
      handler: () => ({ body: "ready", statusCode: 200 }),
      http: { host: "127.0.0.1", port: 0 },
    });
    openApplications.push(app);

    const firstInitialization = app.initialize();
    expect(app.state).toBe("initializing");
    expect(app.initialize()).toBe(firstInitialization);
    await firstInitialization;

    expect(app.state).toBe("ready");
    expect(app.server.state).toBe("listening");
    expect(app.address?.port).toBeGreaterThan(0);
    await expect(request({ port: app.address?.port ?? 0 })).resolves.toMatchObject({
      body: "ready",
      statusCode: 200,
    });

    const firstShutdown = app.shutdown();
    expect(app.shutdown()).toBe(firstShutdown);
    await firstShutdown;
    expect(app.state).toBe("stopped");
    expect(app.server.state).toBe("closed");
    expect(app.address).toBeUndefined();
  });

  it("rolls back application resources and propagates startup failure on a port conflict", async () => {
    const owner = createTestServer({
      handler: () => ({ statusCode: 204 }),
      port: 0,
    });
    const ownerAddress = await owner.listen();
    let disposed = false;
    const app = createNodeHttpApplication({
      configuration: {
        input: { service: "conflict-test" },
        validate: (value) => value,
      },
      handler: () => ({ statusCode: 204 }),
      http: { host: "127.0.0.1", port: ownerAddress.port },
      initialize: ({ registerResource }) => {
        registerResource({
          dispose: () => {
            disposed = true;
          },
          name: "test:dependency",
        });
      },
    });
    openApplications.push(app);

    const failure = await app.initialize().catch((error: unknown) => error);

    expect(failure).toMatchObject({
      code: "ROVIX_CORE_INITIALIZATION_FAILED",
      name: "ApplicationInitializationError",
    });
    expect((failure as CodedError).cause).toMatchObject({
      code: "ROVIX_HTTP_SERVER_STARTUP_FAILED",
      name: "HttpServerStartupError",
    });
    expect(app.state).toBe("failed");
    expect(app.server.state).toBe("closed");
    expect(disposed).toBe(true);

    await app.shutdown();
    expect(app.state).toBe("stopped");
  });
});
