import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { describe, expect, it } from "vitest";

const workspaceRoot = resolve(import.meta.dirname, "..");
const linkedPackages = ["core", "database", "http", "node", "router", "testing"] as const;

describe("@rovixjs-internal/testing realistic ESM & node:test consumer", () => {
  it("executes a realistic application test suite under node --test against built dist artifacts", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "rovixjs-testing-consumer-"));

    try {
      await writeFile(
        join(tempDir, "package.json"),
        `${JSON.stringify(
          {
            name: "rovixjs-testing-consumer-example",
            private: true,
            type: "module",
          },
          null,
          2,
        )}\n`,
      );

      const scopeDir = join(tempDir, "node_modules", "@rovixjs-internal");
      await mkdir(scopeDir, { recursive: true });
      for (const pkg of linkedPackages) {
        await symlink(join(workspaceRoot, "packages", pkg), join(scopeDir, pkg), "junction");
      }

      const appScript = `
import { createToken, defineFeature, defineProvider } from "@rovixjs-internal/core";
import { readJsonBody } from "@rovixjs-internal/http";

export const CLOCK_TOKEN = createToken("Clock");

export class OrdersService {
  static inject = [CLOCK_TOKEN];
  #clock;
  #orders = [];

  constructor(clock) {
    this.#clock = clock;
  }

  create(item) {
    const order = {
      id: "ord-" + String(this.#orders.length + 1),
      item,
      createdAt: this.#clock.isoString(),
    };
    this.#orders.push(order);
    return order;
  }

  list() {
    return [...this.#orders];
  }
}

export const ORDERS_TOKEN = createToken("OrdersService");

export const ordersFeature = defineFeature({
  name: "orders",
  providers: [
    defineProvider({
      provide: CLOCK_TOKEN,
      useValue: { isoString: () => new Date().toISOString() },
    }),
    defineProvider({
      provide: ORDERS_TOKEN,
      useClass: OrdersService,
      inject: [CLOCK_TOKEN],
    }),
  ],
  context: (c) => ({ orders: c.get(ORDERS_TOKEN) }),
  routes: {
    prefix: "/orders",
    routes: {
      "GET /": (ctx) => ctx.json({ orders: ctx.context.orders.list() }),
      "POST /": async (ctx) => {
        const body = await readJsonBody(ctx.request);
        if (!body || typeof body.item !== "string" || body.item.trim().length === 0) {
          return ctx.json({ error: "item required" }, 400);
        }
        return ctx.json(ctx.context.orders.create(body.item.trim()), 201);
      },
    },
  },
});
`;

      const testScript = `
import test from "node:test";
import assert from "node:assert/strict";
import { createNodeHttpServer } from "@rovixjs-internal/node";
import {
  assertJsonResponse,
  createFakeClock,
  getHttpAdapterContractCases,
  overrideValue,
  withTestApplication,
} from "@rovixjs-internal/testing";
import { CLOCK_TOKEN, ordersFeature } from "./app.mjs";

test("orders feature creates and lists orders socket-free with FakeClock override", async () => {
  const clock = createFakeClock(Date.UTC(2026, 10, 28, 12, 0, 0));

  await withTestApplication(
    {
      bodyParser: true,
      features: [ordersFeature],
      overrides: [overrideValue(CLOCK_TOKEN, clock)],
    },
    async ({ app, client, logs }) => {
      assert.equal(app.address, undefined);
      assert.equal(logs.hasEvent("core.lifecycle.initialization.ready"), true);

      const bad = await client.post("/orders", { json: { item: "" } });
      assert.equal(bad.statusCode, 400);

      const created = await client.post("/orders", { json: { item: "Keyboard" } });
      assertJsonResponse(created, 201, {
        id: "ord-1",
        item: "Keyboard",
        createdAt: "2026-11-28T12:00:00.000Z",
      });

      clock.advanceBy(5000);
      const list = await client.get("/orders");
      assert.equal(list.json().orders.length, 1);
    },
  );
});

for (const contractCase of getHttpAdapterContractCases((opts) => createNodeHttpServer(opts))) {
  test("http contract: " + contractCase.name, async () => {
    await contractCase.run();
  });
}
`;

      await writeFile(join(tempDir, "app.mjs"), appScript);
      await writeFile(join(tempDir, "orders.test.mjs"), testScript);

      const result = spawnSync(process.execPath, ["--test", "orders.test.mjs"], {
        cwd: tempDir,
        encoding: "utf8",
        windowsHide: true,
      });

      expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
      expect(result.stdout).toContain("pass 9");
    } finally {
      await rm(tempDir, { force: true, recursive: true });
    }
  });
});
