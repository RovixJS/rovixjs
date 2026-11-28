import assert from "node:assert/strict";
import { request as sendNodeRequest, type IncomingHttpHeaders } from "node:http";

import {
  ApplicationInitializationError,
  createApplication as createCoreApplication,
} from "@rovixjs-internal/core";
import {
  createDatabaseFeature,
  createDatabaseHealthCheck,
  getDatabaseConnectionToken,
  getDatabaseToken,
  redactDatabaseError,
  redactDatabaseUrl,
  type DatabaseAdapter,
  type DatabaseConnection,
  type DatabaseConnectionOptions,
  type DatabaseKind,
} from "@rovixjs-internal/database";

import type {
  HttpErrorHandler,
  HttpHandler,
  HttpServerAdapter,
  HttpServerAddress,
} from "@rovixjs-internal/http";

/**
 * Runner-agnostic conformance test case descriptor.
 */
export interface ContractTestCase {
  readonly name: string;
  readonly run: () => Promise<void>;
}

/**
 * Failure summary for a contract suite run.
 */
export interface ContractCaseFailure {
  readonly error: unknown;
  readonly name: string;
}

/**
 * Aggregate summary returned by {@link runHttpAdapterContractSuite} and
 * {@link runDatabaseAdapterContractSuite}.
 */
export interface ContractSuiteReport {
  readonly failed: number;
  readonly failures: readonly ContractCaseFailure[];
  readonly passed: number;
  readonly total: number;
}

/**
 * Options passed to an HTTP adapter factory during conformance testing.
 */
export interface HttpAdapterContractFactoryOptions {
  readonly handleRequestError?: HttpErrorHandler | undefined;
  readonly handler: HttpHandler;
  readonly host?: string | undefined;
  readonly onError?: ((cause: unknown) => void) | undefined;
  readonly port?: number | undefined;
}

/**
 * Factory creating an {@link HttpServerAdapter} instance for contract verification.
 */
export type HttpAdapterContractFactory = (
  options: HttpAdapterContractFactoryOptions,
) => HttpServerAdapter | Promise<HttpServerAdapter>;

interface RawSocketResponse {
  readonly body: Buffer;
  readonly headers: IncomingHttpHeaders;
  readonly statusCode: number;
}

function sendSocketRequest(
  address: HttpServerAddress,
  path: string,
  options: {
    readonly body?: string | Uint8Array | undefined;
    readonly headers?: Readonly<Record<string, string>> | undefined;
    readonly method?: string | undefined;
  } = {},
): Promise<RawSocketResponse> {
  return new Promise<RawSocketResponse>((resolve, reject) => {
    const req = sendNodeRequest(
      {
        agent: false,
        headers: options.headers ?? {},
        host: address.host,
        method: options.method ?? "GET",
        path,
        port: address.port,
      },
      (res) => {
        const chunks: Uint8Array[] = [];
        res.on("data", (chunk: Uint8Array) => chunks.push(chunk));
        res.once("end", () => {
          resolve({
            body: Buffer.concat(chunks),
            headers: res.headers,
            statusCode: res.statusCode ?? 0,
          });
        });
      },
    );
    req.once("error", reject);
    req.end(options.body);
  });
}

async function runCases(cases: readonly ContractTestCase[]): Promise<ContractSuiteReport> {
  const failures: ContractCaseFailure[] = [];

  for (const testCase of cases) {
    try {
      await testCase.run();
    } catch (error) {
      failures.push(Object.freeze({ error, name: testCase.name }));
    }
  }

  return Object.freeze({
    failed: failures.length,
    failures: Object.freeze(failures),
    passed: cases.length - failures.length,
    total: cases.length,
  });
}

/**
 * Return runner-agnostic conformance test cases verifying the RovixJS {@link HttpServerAdapter}
 * contract (TEST-003): lifecycle, addressing, streaming bodies, binary/HEAD responses,
 * coalescing, abort propagation, error boundary, and graceful drain.
 */
export function getHttpAdapterContractCases(
  createAdapter: HttpAdapterContractFactory,
): readonly ContractTestCase[] {
  return Object.freeze([
    {
      name: "creates an idle adapter without binding a socket until listen()",
      run: async () => {
        const adapter = await createAdapter({
          handler: () => ({ statusCode: 204 }),
          host: "127.0.0.1",
          port: 0,
        });
        try {
          assert.strictEqual(adapter.state, "idle");
          assert.strictEqual(adapter.address, undefined);
          assert.strictEqual(adapter.configuration.host, "127.0.0.1");
        } finally {
          await adapter.close();
        }
      },
    },
    {
      name: "binds an ephemeral port on listen() and clears address on close()",
      run: async () => {
        const adapter = await createAdapter({
          handler: () => ({ statusCode: 204 }),
          host: "127.0.0.1",
          port: 0,
        });
        try {
          const address = await adapter.listen();
          assert.strictEqual(adapter.state, "listening");
          assert.ok(address.port > 0);
          assert.deepStrictEqual(adapter.address, address);
        } finally {
          await adapter.close();
        }
        assert.strictEqual(adapter.state, "closed");
        assert.strictEqual(adapter.address, undefined);
      },
    },
    {
      name: "dispatches method, url, headers, and streaming request body",
      run: async () => {
        const adapter = await createAdapter({
          handler: async (incoming) => {
            const chunks: Uint8Array[] = [];
            for await (const chunk of incoming.body) {
              chunks.push(chunk);
            }
            return {
              body: JSON.stringify({
                body: Buffer.concat(chunks).toString("utf8"),
                header: incoming.headers["x-contract"],
                method: incoming.method,
                url: incoming.url,
              }),
              headers: {
                "content-type": "application/json",
                "x-adapter": "ok",
              },
              statusCode: 201,
            };
          },
          host: "127.0.0.1",
          port: 0,
        });

        try {
          const address = await adapter.listen();
          const res = await sendSocketRequest(address, "/items?filter=active", {
            body: "hello-stream",
            headers: { "content-type": "text/plain", "x-contract": "v1" },
            method: "POST",
          });

          assert.strictEqual(res.statusCode, 201);
          assert.strictEqual(res.headers["content-type"], "application/json");
          assert.strictEqual(res.headers["x-adapter"], "ok");
          assert.deepStrictEqual(JSON.parse(res.body.toString("utf8")), {
            body: "hello-stream",
            header: "v1",
            method: "POST",
            url: "/items?filter=active",
          });
        } finally {
          await adapter.close();
        }
      },
    },
    {
      name: "writes binary Uint8Array bodies and strips bodies on HEAD requests",
      run: async () => {
        const payload = new Uint8Array([0x01, 0x02, 0x03, 0x04]);
        const adapter = await createAdapter({
          handler: () => ({
            body: payload,
            headers: { "content-type": "application/octet-stream", "x-bytes": "4" },
            statusCode: 200,
          }),
          host: "127.0.0.1",
          port: 0,
        });

        try {
          const address = await adapter.listen();
          const getRes = await sendSocketRequest(address, "/bin");
          assert.strictEqual(getRes.statusCode, 200);
          assert.deepStrictEqual(new Uint8Array(getRes.body), payload);

          const headRes = await sendSocketRequest(address, "/bin", { method: "HEAD" });
          assert.strictEqual(headRes.statusCode, 200);
          assert.strictEqual(headRes.headers["x-bytes"], "4");
          assert.strictEqual(headRes.body.byteLength, 0);
        } finally {
          await adapter.close();
        }
      },
    },
    {
      name: "coalesces concurrent listen() and close() calls idempotently",
      run: async () => {
        const adapter = await createAdapter({
          handler: () => ({ statusCode: 204 }),
          host: "127.0.0.1",
          port: 0,
        });

        try {
          const firstStart = adapter.listen();
          const secondStart = adapter.listen();
          const [addr1, addr2] = await Promise.all([firstStart, secondStart]);
          assert.deepStrictEqual(addr1, addr2);
        } finally {
          const firstClose = adapter.close();
          const secondClose = adapter.close();
          await Promise.all([firstClose, secondClose]);
        }

        assert.strictEqual(adapter.state, "closed");
      },
    },
    {
      name: "propagates abort signal when client closes connection prematurely",
      run: async () => {
        let markStarted: (() => void) | undefined;
        let markAborted: (() => void) | undefined;
        const started = new Promise<void>((resolve) => {
          markStarted = resolve;
        });
        const aborted = new Promise<void>((resolve) => {
          markAborted = resolve;
        });

        const adapter = await createAdapter({
          handler: async (incoming) => {
            incoming.signal.addEventListener(
              "abort",
              () => {
                markAborted?.();
              },
              { once: true },
            );
            markStarted?.();
            await new Promise<void>((resolve) => {
              if (incoming.signal.aborted) {
                resolve();
                return;
              }
              incoming.signal.addEventListener(
                "abort",
                () => {
                  resolve();
                },
                { once: true },
              );
            });
            return { statusCode: 204 };
          },
          host: "127.0.0.1",
          port: 0,
        });

        try {
          const address = await adapter.listen();
          const req = sendNodeRequest({
            agent: false,
            host: address.host,
            method: "GET",
            path: "/abort-check",
            port: address.port,
          });
          req.on("error", () => undefined);
          req.end();

          await started;
          req.destroy();

          await Promise.race([
            aborted,
            new Promise<never>((_, reject) =>
              setTimeout(() => {
                reject(new Error("Abort signal did not fire within 2000ms."));
              }, 2000),
            ),
          ]);
        } finally {
          await adapter.close();
        }
      },
    },
    {
      name: "routes unhandled handler errors through safe error boundary",
      run: async () => {
        const observedErrors: unknown[] = [];
        const adapter = await createAdapter({
          handleRequestError: (cause) => ({
            body: JSON.stringify({
              error: cause instanceof Error ? cause.message : "unknown",
            }),
            headers: { "content-type": "application/json" },
            statusCode: 500,
          }),
          handler: () => {
            throw new Error("boom");
          },
          host: "127.0.0.1",
          onError: (cause) => {
            observedErrors.push(cause);
          },
          port: 0,
        });

        try {
          const address = await adapter.listen();
          const res = await sendSocketRequest(address, "/boom");
          assert.strictEqual(res.statusCode, 500);
          assert.deepStrictEqual(JSON.parse(res.body.toString("utf8")), { error: "boom" });
          assert.strictEqual(observedErrors.length, 1);
        } finally {
          await adapter.close();
        }
      },
    },
    {
      name: "drains active responses gracefully before close() completes",
      run: async () => {
        let markStarted: (() => void) | undefined;
        let releaseHandler: (() => void) | undefined;
        const started = new Promise<void>((resolve) => {
          markStarted = resolve;
        });
        const gate = new Promise<void>((resolve) => {
          releaseHandler = resolve;
        });

        const adapter = await createAdapter({
          handler: async () => {
            markStarted?.();
            await gate;
            return { body: "drained", statusCode: 200 };
          },
          host: "127.0.0.1",
          port: 0,
        });

        try {
          const address = await adapter.listen();
          const inFlight = sendSocketRequest(address, "/drain");
          await started;

          let closeResolved = false;
          const closing = adapter.close().then(() => {
            closeResolved = true;
          });
          await Promise.resolve();
          assert.strictEqual(closeResolved, false);

          releaseHandler?.();
          const res = await inFlight;
          assert.strictEqual(res.statusCode, 200);
          assert.strictEqual(res.body.toString("utf8"), "drained");
          await closing;
          assert.strictEqual(closeResolved, true);
        } finally {
          await adapter.close();
        }
      },
    },
  ]);
}

/**
 * Execute all HTTP adapter conformance test cases and return a structured report.
 */
export async function runHttpAdapterContractSuite(
  createAdapter: HttpAdapterContractFactory,
): Promise<ContractSuiteReport> {
  return runCases(getHttpAdapterContractCases(createAdapter));
}

/**
 * Options for {@link getDatabaseAdapterContractCases}.
 */
export interface DatabaseAdapterContractOptions {
  readonly connectionOptions?: DatabaseConnectionOptions | undefined;
  readonly createFailingAdapter?: (() => DatabaseAdapter | Promise<DatabaseAdapter>) | undefined;
  readonly expectedKind?: DatabaseKind | undefined;
  readonly secretUrl?: string | undefined;
}

/**
 * Return runner-agnostic conformance test cases verifying the RovixJS {@link DatabaseAdapter}
 * contract: metadata, connect/close, health check, Core lifecycle integration, rollback,
 * instance isolation, secret redaction, and optional resilient failure handling.
 */
export function getDatabaseAdapterContractCases(
  createAdapter: () => DatabaseAdapter | Promise<DatabaseAdapter>,
  options: DatabaseAdapterContractOptions = {},
): readonly ContractTestCase[] {
  const cases: ContractTestCase[] = [
    {
      name: "exposes valid adapter name and kind metadata",
      run: async () => {
        const adapter = await createAdapter();
        assert.strictEqual(typeof adapter.name, "string");
        assert.ok(adapter.name.length > 0);
        assert.strictEqual(typeof adapter.kind, "string");
        if (options.expectedKind !== undefined) {
          assert.strictEqual(adapter.kind, options.expectedKind);
        }
      },
    },
    {
      name: "connects, exposes client and healthy ping, and closes idempotently",
      run: async () => {
        const adapter = await createAdapter();
        const connection: DatabaseConnection = await adapter.connect(
          options.connectionOptions ?? { name: "contract-primary" },
        );

        try {
          assert.ok(connection.client !== undefined && connection.client !== null);
          assert.strictEqual(
            connection.name,
            options.connectionOptions?.name ?? "contract-primary",
          );

          const ping = await connection.ping();
          assert.strictEqual(ping.status, "healthy");
          assert.ok(typeof ping.latencyMs === "number" && ping.latencyMs >= 0);

          const health = await createDatabaseHealthCheck(connection).check();
          assert.strictEqual(health.status, "healthy");
        } finally {
          await connection.close();
          await connection.close();
        }
      },
    },
    {
      name: "integrates with Core lifecycle and disconnects on shutdown",
      run: async () => {
        const adapter = await createAdapter();
        const connectionName = options.connectionOptions?.name ?? "contract-lifecycle";
        const dbFeature = createDatabaseFeature({
          adapter,
          options: { ...options.connectionOptions, name: connectionName },
        });

        const app = createCoreApplication({
          configuration: { input: {}, validate: (v) => v },
          features: [dbFeature],
        });

        await app.initialize();
        try {
          assert.strictEqual(app.state, "ready");
          const client = app.container?.get(getDatabaseToken(connectionName));
          const conn = app.container?.get(getDatabaseConnectionToken(connectionName));
          assert.ok(client !== undefined);
          assert.ok(conn !== undefined);
        } finally {
          await app.shutdown();
        }

        assert.strictEqual(app.state, "stopped");
      },
    },
    {
      name: "rolls back database connection when downstream initialization fails",
      run: async () => {
        const adapter = await createAdapter();
        const dbFeature = createDatabaseFeature({
          adapter,
          options: { ...options.connectionOptions, name: "contract-rollback" },
        });

        const app = createCoreApplication({
          configuration: { input: {}, validate: (v) => v },
          features: [dbFeature],
          initialize: () => {
            throw new Error("downstream startup failure");
          },
        });

        await assert.rejects(() => app.initialize(), ApplicationInitializationError);
        assert.strictEqual(app.state, "failed");
        await app.shutdown();
        assert.strictEqual(app.state, "stopped");
      },
    },
    {
      name: "isolates multiple independent connection instances without shared state",
      run: async () => {
        const adapterA = await createAdapter();
        const adapterB = await createAdapter();
        const connA = await adapterA.connect({ ...options.connectionOptions, name: "iso-a" });
        const connB = await adapterB.connect({ ...options.connectionOptions, name: "iso-b" });

        try {
          assert.strictEqual(connA.name, "iso-a");
          assert.strictEqual(connB.name, "iso-b");
          await connA.close();
          const healthB = await connB.ping();
          assert.strictEqual(healthB.status, "healthy");
        } finally {
          await connA.close();
          await connB.close();
        }
      },
    },
    {
      name: "redacts embedded credentials in database URLs and errors",
      run: () => {
        const rawUrl =
          options.secretUrl ?? "postgresql://admin:super_secret_pw@db.example.com:5432/rovix";
        const redactedUrl = redactDatabaseUrl(rawUrl);
        assert.ok(redactedUrl !== undefined && !redactedUrl.includes("super_secret_pw"));

        const redactedErr = redactDatabaseError(new Error(`Failed connecting to ${rawUrl}`));
        assert.ok(!redactedErr.includes("super_secret_pw"));
        return Promise.resolve();
      },
    },
  ];

  if (options.createFailingAdapter !== undefined) {
    const createFailing = options.createFailingAdapter;
    cases.push({
      name: "supports optional: true resilient startup when failing adapter cannot connect",
      run: async () => {
        const failingAdapter = await createFailing();
        const dbFeature = createDatabaseFeature({
          adapter: failingAdapter,
          options: { name: "contract-optional", optional: true },
        });

        const app = createCoreApplication({
          configuration: { input: {}, validate: (v) => v },
          features: [dbFeature],
        });

        await app.initialize();
        try {
          assert.strictEqual(app.state, "ready");
          const conn = app.container?.get<DatabaseConnection>(
            getDatabaseConnectionToken("contract-optional"),
          );
          assert.ok(conn !== undefined);
          const status = await conn.ping();
          assert.strictEqual(status.status, "unavailable");
        } finally {
          await app.shutdown();
        }
      },
    });
  }

  return Object.freeze(cases);
}

/**
 * Execute all database adapter conformance test cases and return a structured report.
 */
export async function runDatabaseAdapterContractSuite(
  createAdapter: () => DatabaseAdapter | Promise<DatabaseAdapter>,
  options: DatabaseAdapterContractOptions = {},
): Promise<ContractSuiteReport> {
  return runCases(getDatabaseAdapterContractCases(createAdapter, options));
}
