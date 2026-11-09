import { describe, expect, it } from "vitest";

import { ResourceRegistrationError } from "../packages/core/src/index.js";
import { ResourceManager } from "../packages/core/src/resource-manager.js";

describe("core resource manager", () => {
  it("supports synchronous and asynchronous reverse-order cleanup", async () => {
    const manager = new ResourceManager();
    const disposed: string[] = [];
    manager.register({ name: "sync", dispose: () => disposed.push("sync") });
    manager.register({
      name: "async",
      dispose: async () => {
        await Promise.resolve();
        disposed.push("async");
      },
    });

    await expect(manager.disposeAll(1_000)).resolves.toEqual([]);
    expect(disposed).toEqual(["async", "sync"]);
  });

  it("attempts cleanup exactly once across repeated disposal", async () => {
    const manager = new ResourceManager();
    let calls = 0;
    manager.register({
      name: "resource",
      dispose: () => {
        calls += 1;
      },
    });

    const first = manager.disposeAll(1_000);
    const second = manager.disposeAll(1_000);
    expect(second).toBe(first);
    await Promise.all([first, second]);
    expect(calls).toBe(1);
  });

  it("bounds cleanup with one deadline and aborts a timed-out disposer", async () => {
    const manager = new ResourceManager();
    let signalWasAborted = false;
    manager.register({
      name: "stuck",
      dispose: async (signal) => {
        await new Promise<void>((resolve) => {
          signal.addEventListener(
            "abort",
            () => {
              signalWasAborted = true;
              resolve();
            },
            { once: true },
          );
        });
      },
    });

    const started = performance.now();
    const failures = await manager.disposeAll(20);
    const elapsed = performance.now() - started;

    expect(elapsed).toBeLessThan(250);
    expect(signalWasAborted).toBe(true);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({ resource: "stuck", timedOut: true });
  });

  it("collects multiple failures and continues cleanup", async () => {
    const manager = new ResourceManager();
    const first = new Error("first");
    const second = new Error("second");
    const attempted: string[] = [];
    manager.register({
      name: "first",
      dispose: () => {
        attempted.push("first");
        throw first;
      },
    });
    manager.register({
      name: "second",
      dispose: () => {
        attempted.push("second");
        throw second;
      },
    });

    const failures = await manager.disposeAll(1_000);

    expect(attempted).toEqual(["second", "first"]);
    expect(failures).toEqual([
      { cause: second, resource: "second", timedOut: false },
      { cause: first, resource: "first", timedOut: false },
    ]);
  });

  it("closes registration when disposal begins", async () => {
    const manager = new ResourceManager();
    await manager.disposeAll(1_000);

    expect(() => {
      manager.register({ name: "late", dispose: () => undefined });
    }).toThrow(ResourceRegistrationError);
  });
});
