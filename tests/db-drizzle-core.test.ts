import { describe, expect, it } from "vitest";

import {
  createDrizzleAdapter,
  createUnavailableDrizzleClient,
  getDrizzleConnectionToken,
  getDrizzleToken,
  type DrizzleDatabaseLike,
} from "../packages/db-drizzle/src/index.js";

interface TestUser {
  readonly email: string;
  readonly id: string;
  readonly name: string;
}

class TestDriverClient {
  endCalls = 0;
  closeCalls = 0;
  destroyCalls = 0;
  queryCalls = 0;
  lastQuery = "";

  end(): Promise<void> {
    this.endCalls += 1;
    return Promise.resolve();
  }

  close(): Promise<void> {
    this.closeCalls += 1;
    return Promise.resolve();
  }

  destroy(): Promise<void> {
    this.destroyCalls += 1;
    return Promise.resolve();
  }

  query(query: string): Promise<unknown> {
    this.queryCalls += 1;
    this.lastQuery = query;
    return Promise.resolve({ rows: [{ "?column?": 1 }] });
  }
}

class TestDrizzleDatabase implements DrizzleDatabaseLike {
  executeCalls = 0;
  lastExecutedQuery?: unknown;
  shouldFailPing = false;
  readonly $client: TestDriverClient;

  constructor(client = new TestDriverClient()) {
    this.$client = client;
  }

  execute(query: unknown): Promise<unknown> {
    this.executeCalls += 1;
    this.lastExecutedQuery = query;
    if (this.shouldFailPing) {
      return Promise.reject(
        new Error("Connection timeout on postgres://user:secret123@localhost:5432/testdb"),
      );
    }
    return Promise.resolve([{ 1: 1 }]);
  }

  select() {
    return {
      from: () => ({
        where: () =>
          Promise.resolve<readonly TestUser[]>([
            { email: "alice@example.com", id: "1", name: "Alice" },
          ]),
      }),
    };
  }

  transaction<T>(cb: (tx: this) => Promise<T>): Promise<T> {
    return cb(this);
  }
}

describe("Phase 08.3 — Drizzle Tokens & Metadata", () => {
  it("getDrizzleToken and getDrizzleConnectionToken return branded tokens", () => {
    const defaultToken = getDrizzleToken();
    const primaryToken = getDrizzleToken("primary");
    const analyticsToken = getDrizzleToken("analytics");

    expect(defaultToken.description).toBe("database.client.default");
    expect(primaryToken.description).toBe("database.client.primary");
    expect(analyticsToken.description).toBe("database.client.analytics");
    expect(primaryToken).not.toBe(analyticsToken);

    const defaultConnToken = getDrizzleConnectionToken();
    const primaryConnToken = getDrizzleConnectionToken("primary");

    expect(defaultConnToken.description).toBe("database.connection.default");
    expect(primaryConnToken.description).toBe("database.connection.primary");
    expect(primaryConnToken).not.toBe(primaryToken);
  });
});

describe("Phase 08.3 — Drizzle Adapter Construction & Sources", () => {
  it("creates adapter from plain Drizzle database instance and auto-detects $client.end()", async () => {
    const client = new TestDriverClient();
    const db = new TestDrizzleDatabase(client);
    const adapter = createDrizzleAdapter({ db });

    expect(adapter.name).toBe("drizzle");
    expect(adapter.kind).toBe("sql");

    const connection = await adapter.connect({ name: "plain_db" });
    expect(connection.name).toBe("plain_db");
    expect(connection.state).toBe("connected");
    expect(connection.client).toBe(db);

    await connection.close();
    expect(client.endCalls).toBe(1);
    expect(connection.state).toBe("disconnected");

    // Idempotent close
    await connection.close();
    expect(client.endCalls).toBe(1);
  });

  it("creates adapter from instance descriptor with explicit client and custom close callback", async () => {
    const client = new TestDriverClient();
    const db = new TestDrizzleDatabase(client);
    let customCloseCalled = false;

    const adapter = createDrizzleAdapter({
      db: {
        client,
        close: () => {
          customCloseCalled = true;
          return client.end();
        },
        db,
      },
    });

    const connection = await adapter.connect({ name: "descriptor_db" });
    expect(connection.state).toBe("connected");

    await connection.close();
    expect(customCloseCalled).toBe(true);
    expect(client.endCalls).toBe(1);
  });

  it("creates adapter from factory function returning plain db", async () => {
    let factoryCalled = false;
    const client = new TestDriverClient();

    const adapter = createDrizzleAdapter({
      db: (options) => {
        factoryCalled = true;
        expect(options?.datasourceUrl).toBe("postgres://localhost/factory");
        return new TestDrizzleDatabase(client);
      },
    });

    const connection = await adapter.connect({
      datasourceUrl: "postgres://localhost/factory",
      name: "factory_db",
    });

    expect(factoryCalled).toBe(true);
    expect(connection.state).toBe("connected");
    await connection.close();
    expect(client.endCalls).toBe(1);
  });

  it("creates adapter from factory returning descriptor with custom close", async () => {
    let customClosed = false;
    const client = new TestDriverClient();
    const db = new TestDrizzleDatabase(client);

    const adapter = createDrizzleAdapter({
      db: () =>
        Promise.resolve({
          client,
          close: () => {
            customClosed = true;
            return Promise.resolve();
          },
          db,
        }),
    });

    const connection = await adapter.connect({ name: "async_factory_db" });
    expect(connection.state).toBe("connected");
    await connection.close();
    expect(customClosed).toBe(true);
  });

  it("auto-detects client.close() when client is SQLite-style", async () => {
    const sqliteClient = {
      closeCalls: 0,
      close(): Promise<void> {
        this.closeCalls += 1;
        return Promise.resolve();
      },
    };

    const db: DrizzleDatabaseLike = {
      $client: sqliteClient,
    };

    const adapter = createDrizzleAdapter({ db, kind: "custom" });
    const connection = await adapter.connect({ name: "sqlite_db" });
    await connection.close();
    expect(sqliteClient.closeCalls).toBe(1);
  });

  it("auto-detects client.destroy() when client is pool-style", async () => {
    const poolClient = {
      destroyCalls: 0,
      destroy(): Promise<void> {
        this.destroyCalls += 1;
        return Promise.resolve();
      },
    };

    const db: DrizzleDatabaseLike = {};
    const adapter = createDrizzleAdapter({ client: poolClient, db });
    const connection = await adapter.connect({ name: "pool_db" });
    await connection.close();
    expect(poolClient.destroyCalls).toBe(1);
  });

  it("rejects connection immediately when AbortSignal is already aborted", async () => {
    const db = new TestDrizzleDatabase();
    const adapter = createDrizzleAdapter({ db });

    const controller = new AbortController();
    controller.abort();

    await expect(adapter.connect({ name: "aborted_db" }, controller.signal)).rejects.toThrow(
      "Drizzle connection aborted by signal",
    );
  });

  it("redacts credentials from error messages when factory throws", async () => {
    const adapter = createDrizzleAdapter({
      db: () => {
        throw new Error("Cannot connect to postgres://user:supersecret123@host:5432/db");
      },
    });

    const connectPromise = adapter.connect({ name: "failing_factory" });
    await expect(connectPromise).rejects.toThrow("Cannot connect to");
    await expect(connectPromise).rejects.toThrow("postgres://user:***@host:5432/db");
    await expect(connectPromise).rejects.not.toThrow("supersecret123");
  });
});

describe("Phase 08.3 — Drizzle Health Checks & Ping", () => {
  it("executes default ping via db.execute('SELECT 1')", async () => {
    const db = new TestDrizzleDatabase();
    const adapter = createDrizzleAdapter({ db });

    const connection = await adapter.connect({ name: "health_drizzle" });
    const health = await connection.ping();

    expect(health.status).toBe("healthy");
    expect(health.name).toBe("health_drizzle");
    expect(health.latencyMs).toBeGreaterThanOrEqual(0);
    expect(db.executeCalls).toBe(1);

    await connection.close();
  });

  it("falls back to client.query('SELECT 1') when db.execute is absent", async () => {
    const client = new TestDriverClient();
    const db: DrizzleDatabaseLike = {};
    const adapter = createDrizzleAdapter({ client, db });

    const connection = await adapter.connect({ name: "client_ping_db" });
    const health = await connection.ping();

    expect(health.status).toBe("healthy");
    expect(client.queryCalls).toBe(1);
    expect(client.lastQuery).toBe("SELECT 1");

    await connection.close();
  });

  it("supports custom ping function", async () => {
    const db = new TestDrizzleDatabase();
    let customPingInvoked = false;

    const adapter = createDrizzleAdapter({
      db,
      ping: (database) => {
        customPingInvoked = true;
        expect(database).toBe(db);
        return {
          latencyMs: 7,
          name: "custom_drizzle_ping",
          status: "healthy",
          timestamp: Date.now(),
        };
      },
    });

    const connection = await adapter.connect({ name: "custom_drizzle_ping" });
    const health = await connection.ping();

    expect(customPingInvoked).toBe(true);
    expect(health.status).toBe("healthy");
    expect(health.latencyMs).toBe(7);

    await connection.close();
  });

  it("catches ping errors and redacts credentials in health diagnostic", async () => {
    const db = new TestDrizzleDatabase();
    db.shouldFailPing = true;

    const adapter = createDrizzleAdapter({ db });
    const connection = await adapter.connect({ name: "failing_ping_db" });

    const health = await connection.ping();
    expect(health.status).toBe("unhealthy");
    expect(health.message).toContain("postgres://user:***@localhost:5432/testdb");
    expect(health.message).not.toContain("secret123");

    await connection.close();
  });

  it("handles aborted signal during health check ping", async () => {
    const db = new TestDrizzleDatabase();
    const adapter = createDrizzleAdapter({ db });
    const connection = await adapter.connect({ name: "aborted_ping_db" });

    const controller = new AbortController();
    controller.abort();

    const health = await connection.ping(controller.signal);
    expect(health.status).toBe("unhealthy");
    expect(health.error).toBe("AbortError");

    await connection.close();
  });

  it("aborts in-flight ping when signal fires during execution", async () => {
    const db = new TestDrizzleDatabase();
    const controller = new AbortController();

    db.execute = () => {
      controller.abort();
      return new Promise((resolve) => setTimeout(resolve, 50));
    };

    const adapter = createDrizzleAdapter({ db });
    const connection = await adapter.connect({ name: "inflight_abort_db" });

    const health = await connection.ping(controller.signal);
    expect(health.status).toBe("unhealthy");
    expect(health.error).toBe("AbortError");

    await connection.close();
  });

  it("auto-detects teardown and unsafe() ping on callable postgres-js style client", async () => {
    let endCalled = false;
    let unsafeCalledWith = "";

    const callableClient = Object.assign(() => Promise.resolve([{ 1: 1 }]), {
      end: () => {
        endCalled = true;
        return Promise.resolve();
      },
      unsafe: (query: string) => {
        unsafeCalledWith = query;
        return Promise.resolve([{ 1: 1 }]);
      },
    });

    const db: DrizzleDatabaseLike = {
      $client: callableClient,
    };

    const adapter = createDrizzleAdapter({ db });
    const connection = await adapter.connect({ name: "postgres_js_db" });
    const health = await connection.ping();

    expect(health.status).toBe("healthy");
    expect(unsafeCalledWith).toBe("SELECT 1");

    await connection.close();
    expect(endCalled).toBe(true);
  });

  it("auto-detects mysql2 execute() ping fallback", async () => {
    let executedQuery = "";
    const mysqlClient = {
      end: () => Promise.resolve(),
      execute: (query: unknown) => {
        executedQuery = String(query);
        return Promise.resolve([[{ 1: 1 }]]);
      },
    };

    const db: DrizzleDatabaseLike = {
      $client: mysqlClient,
    };

    const adapter = createDrizzleAdapter({ db });
    const connection = await adapter.connect({ name: "mysql2_db" });
    const health = await connection.ping();

    expect(health.status).toBe("healthy");
    expect(executedQuery).toBe("SELECT 1");
    await connection.close();
  });

  it("auto-detects better-sqlite3 exec() and prepare().get() ping fallback", async () => {
    let execCalledWith = "";
    const sqliteExecClient = {
      close: () => Promise.resolve(),
      exec: (sql: string) => {
        execCalledWith = sql;
      },
    };

    const adapter1 = createDrizzleAdapter({ db: { $client: sqliteExecClient } });
    const conn1 = await adapter1.connect({ name: "sqlite_exec_db" });
    const health1 = await conn1.ping();
    expect(health1.status).toBe("healthy");
    expect(execCalledWith).toBe("SELECT 1");
    await conn1.close();

    let prepareCalledWith = "";
    let getCalled = false;
    const sqlitePrepareClient = {
      close: () => Promise.resolve(),
      prepare: (sql: string) => {
        prepareCalledWith = sql;
        return {
          get: () => {
            getCalled = true;
            return { 1: 1 };
          },
        };
      },
    };

    const adapter2 = createDrizzleAdapter({ db: { $client: sqlitePrepareClient } });
    const conn2 = await adapter2.connect({ name: "sqlite_prepare_db" });
    const health2 = await conn2.ping();
    expect(health2.status).toBe("healthy");
    expect(prepareCalledWith).toBe("SELECT 1");
    expect(getCalled).toBe(true);
    await conn2.close();
  });

  it("invokes emergency destroy() when end() teardown times out or aborts", async () => {
    let destroyCalls = 0;
    const controller = new AbortController();

    const hangingClient = {
      destroy: () => {
        destroyCalls += 1;
        return Promise.resolve();
      },
      end: () => {
        controller.abort();
        return new Promise<void>((resolve) => setTimeout(resolve, 500));
      },
    };

    const adapter = createDrizzleAdapter({ client: hangingClient, db: {} });
    const connection = await adapter.connect({ name: "emergency_destroy_db" });

    await expect(connection.close(controller.signal)).rejects.toThrow();
    expect(destroyCalls).toBe(1);
  });

  it("unavailable drizzle client proxy throws when invoked as a function", () => {
    const unavailable = createUnavailableDrizzleClient(
      "callable_db",
      new Error("Secret: postgres://usr:pass123@host/db"),
    );

    expect(typeof unavailable).toBe("function");
    expect(() => (unavailable as () => unknown)()).toThrow(
      'Drizzle client "callable_db" is unavailable because the database connection failed to initialize',
    );
    expect(() => (unavailable as () => unknown)()).toThrow("postgres://usr:***@host/db");
    expect(() => (unavailable as () => unknown)()).not.toThrow("pass123");
  });
});
