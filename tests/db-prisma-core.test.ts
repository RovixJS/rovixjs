import { describe, expect, it } from "vitest";

import {
  createPrismaAdapter,
  getPrismaConnectionToken,
  getPrismaToken,
  type PrismaClientLike,
} from "../packages/db-prisma/src/index.js";

interface TestUser {
  readonly email: string;
  readonly id: string;
}

class TestPrismaClient implements PrismaClientLike {
  connectCalls = 0;
  disconnectCalls = 0;
  queryRawCalls = 0;
  shouldFailConnect = false;
  connectError?: Error;
  shouldFailPing = false;

  readonly user = {
    findMany: (): Promise<readonly TestUser[]> =>
      Promise.resolve([{ email: "alice@example.com", id: "1" }]),
  };

  $connect(): Promise<void> {
    this.connectCalls += 1;
    if (this.shouldFailConnect) {
      return Promise.reject(
        this.connectError ??
          new Error("Connection failed to postgres://admin:secret123@localhost:5432/db"),
      );
    }
    return Promise.resolve();
  }

  $disconnect(): Promise<void> {
    this.disconnectCalls += 1;
    return Promise.resolve();
  }

  lastQuery = "";
  runCommandCalls = 0;
  lastCommand?: Record<string, unknown>;

  $queryRawUnsafe(query: string): Promise<unknown> {
    this.lastQuery = query;
    this.queryRawCalls += 1;
    if (this.shouldFailPing) {
      return Promise.reject(
        new Error("Ping timeout on postgres://admin:secret123@localhost:5432/db"),
      );
    }
    return Promise.resolve([{ 1: 1 }]);
  }

  $runCommandRaw(command: Record<string, unknown>): Promise<unknown> {
    this.runCommandCalls += 1;
    this.lastCommand = command;
    return Promise.resolve({ ok: 1 });
  }
}

describe("Phase 08.2 — Prisma Tokens & Metadata", () => {
  it("getPrismaToken and getPrismaConnectionToken return branded tokens", () => {
    const defaultToken = getPrismaToken();
    const primaryToken = getPrismaToken("primary");
    const analyticsToken = getPrismaToken("analytics");

    expect(defaultToken.description).toBe("database.client.default");
    expect(primaryToken.description).toBe("database.client.primary");
    expect(analyticsToken.description).toBe("database.client.analytics");
    expect(primaryToken).not.toBe(analyticsToken);

    const defaultConnToken = getPrismaConnectionToken();
    const primaryConnToken = getPrismaConnectionToken("primary");

    expect(defaultConnToken.description).toBe("database.connection.default");
    expect(primaryConnToken.description).toBe("database.connection.primary");
    expect(primaryConnToken).not.toBe(primaryToken);
  });
});

describe("Phase 08.2 — Prisma Adapter Lifecycle & Construction", () => {
  it("creates adapter from pre-instantiated client instance", async () => {
    const client = new TestPrismaClient();
    const adapter = createPrismaAdapter({ client });

    expect(adapter.name).toBe("prisma");
    expect(adapter.kind).toBe("sql");
    expect(client.connectCalls).toBe(0);

    const connection = await adapter.connect({ name: "test_db" });
    expect(connection.name).toBe("test_db");
    expect(connection.state).toBe("connected");
    expect(client.connectCalls).toBe(1);
    expect(connection.client).toBe(client);

    await connection.close();
    expect(client.disconnectCalls).toBe(1);
    expect(connection.state).toBe("disconnected");

    // Idempotent close
    await connection.close();
    expect(client.disconnectCalls).toBe(1);
  });

  it("creates adapter from client class constructor", async () => {
    const adapter = createPrismaAdapter({ client: TestPrismaClient });

    const connection = await adapter.connect({
      datasourceUrl: "postgres://localhost/test",
      name: "constructor_db",
    });

    expect(connection.name).toBe("constructor_db");
    expect(connection.state).toBe("connected");
    expect(connection.client).toBeInstanceOf(TestPrismaClient);

    const client = connection.client;
    expect(client.connectCalls).toBe(1);

    await connection.close();
    expect(client.disconnectCalls).toBe(1);
  });

  it("creates adapter from client factory function", async () => {
    let factoryCalled = false;
    const adapter = createPrismaAdapter({
      client: (options) => {
        factoryCalled = true;
        expect(options?.datasourceUrl).toBe("postgres://localhost/factory");
        return new TestPrismaClient();
      },
    });

    const connection = await adapter.connect({
      datasourceUrl: "postgres://localhost/factory",
      name: "factory_db",
    });

    expect(factoryCalled).toBe(true);
    expect(connection.state).toBe("connected");
    await connection.close();
  });

  it("rejects connection when AbortSignal is already aborted", async () => {
    const client = new TestPrismaClient();
    const adapter = createPrismaAdapter({ client });

    const controller = new AbortController();
    controller.abort();

    await expect(adapter.connect({ name: "aborted_db" }, controller.signal)).rejects.toThrow(
      "Prisma connection aborted by signal",
    );
    expect(client.connectCalls).toBe(0);
  });

  it("redacts credentials from error messages when $connect fails", async () => {
    const client = new TestPrismaClient();
    client.shouldFailConnect = true;

    const adapter = createPrismaAdapter({ client });

    const connectPromise = adapter.connect({ name: "failing_db" });
    await expect(connectPromise).rejects.toThrow("Connection failed");
    await expect(connectPromise).rejects.toThrow("postgres://admin:***@localhost:5432/db");
    await expect(connectPromise).rejects.not.toThrow("secret123");
  });
});

describe("Phase 08.2 — Prisma Health Checks", () => {
  it("executes default ping query ($queryRawUnsafe) and returns healthy status", async () => {
    const client = new TestPrismaClient();
    const adapter = createPrismaAdapter({ client });

    const connection = await adapter.connect({ name: "health_db" });
    const health = await connection.ping();

    expect(health.status).toBe("healthy");
    expect(health.name).toBe("health_db");
    expect(health.latencyMs).toBeGreaterThanOrEqual(0);
    expect(client.queryRawCalls).toBe(1);

    await connection.close();
  });

  it("supports custom ping function", async () => {
    const client = new TestPrismaClient();
    let customPingCalled = false;

    const adapter = createPrismaAdapter({
      client,
      ping: (c) => {
        customPingCalled = true;
        expect(c).toBe(client);
        return {
          latencyMs: 5,
          name: "custom_ping",
          status: "healthy",
          timestamp: Date.now(),
        };
      },
    });

    const connection = await adapter.connect({ name: "custom_ping" });
    const health = await connection.ping();

    expect(customPingCalled).toBe(true);
    expect(health.status).toBe("healthy");
    expect(health.latencyMs).toBe(5);

    await connection.close();
  });

  it("catches ping errors and redacts credentials in health diagnostic", async () => {
    const client = new TestPrismaClient();
    client.shouldFailPing = true;

    const adapter = createPrismaAdapter({ client });
    const connection = await adapter.connect({ name: "unhealthy_db" });

    const health = await connection.ping();
    expect(health.status).toBe("unhealthy");
    expect(health.message).toContain("postgres://admin:***@localhost:5432/db");
    expect(health.message).not.toContain("secret123");

    await connection.close();
  });

  it("handles aborted signal during health check ping", async () => {
    const client = new TestPrismaClient();
    const adapter = createPrismaAdapter({ client });
    const connection = await adapter.connect({ name: "aborted_ping_db" });

    const controller = new AbortController();
    controller.abort();

    const health = await connection.ping(controller.signal);
    expect(health.status).toBe("unhealthy");
    expect(health.error).toBe("AbortError");

    await connection.close();
  });

  it("executes $runCommandRaw when kind is mongodb", async () => {
    const client = new TestPrismaClient();
    const adapter = createPrismaAdapter({ client, kind: "mongodb" });
    const connection = await adapter.connect({ name: "mongo_db" });

    const health = await connection.ping();
    expect(health.status).toBe("healthy");
    expect(client.runCommandCalls).toBe(1);
    expect(client.lastCommand).toEqual({ ping: 1 });
    expect(client.queryRawCalls).toBe(0);

    await connection.close();
  });

  it("aborts in-flight ping when signal fires during execution", async () => {
    const client = new TestPrismaClient();
    const controller = new AbortController();

    // Hook query to trigger signal abort while in flight
    client.$queryRawUnsafe = () => {
      controller.abort();
      return new Promise((resolve) => setTimeout(resolve, 50));
    };

    const adapter = createPrismaAdapter({ client });
    const connection = await adapter.connect({ name: "inflight_abort_db" });

    const health = await connection.ping(controller.signal);
    expect(health.status).toBe("unhealthy");
    expect(health.error).toBe("AbortError");

    await connection.close();
  });
});
