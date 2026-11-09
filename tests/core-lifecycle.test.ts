import { describe, expect, it } from "vitest";

import {
  ApplicationInitializationError,
  ApplicationShutdownError,
  LifecycleStateError,
  createApplication,
  isLifecycleTransitionAllowed,
  type ApplicationOptions,
  type CoreLogEvent,
} from "../packages/core/src/index.js";

interface TestConfig {
  readonly name: string;
}

function applicationOptions(
  overrides: Partial<ApplicationOptions<TestConfig>> = {},
): ApplicationOptions<TestConfig> {
  return {
    configuration: {
      input: { name: "test" },
      validate: () => ({ name: "test" }),
    },
    ...overrides,
  };
}

describe("core application lifecycle", () => {
  it("exposes the valid Phase 03 transition model", () => {
    expect(isLifecycleTransitionAllowed("created", "initializing")).toBe(true);
    expect(isLifecycleTransitionAllowed("created", "shuttingDown")).toBe(true);
    expect(isLifecycleTransitionAllowed("initializing", "ready")).toBe(true);
    expect(isLifecycleTransitionAllowed("initializing", "failed")).toBe(true);
    expect(isLifecycleTransitionAllowed("ready", "shuttingDown")).toBe(true);
    expect(isLifecycleTransitionAllowed("shuttingDown", "stopped")).toBe(true);
    expect(isLifecycleTransitionAllowed("stopped", "initializing")).toBe(false);
    expect(isLifecycleTransitionAllowed("failed", "initializing")).toBe(false);
  });

  it("classifies every lifecycle state pair deterministically", () => {
    const states = [
      "created",
      "initializing",
      "ready",
      "shuttingDown",
      "stopped",
      "failed",
    ] as const;
    const allowed = new Set([
      "created:initializing",
      "created:shuttingDown",
      "initializing:ready",
      "initializing:failed",
      "ready:shuttingDown",
      "ready:failed",
      "shuttingDown:stopped",
      "shuttingDown:failed",
      "failed:shuttingDown",
    ]);

    for (const from of states) {
      for (const to of states) {
        expect(isLifecycleTransitionAllowed(from, to), `${from} -> ${to}`).toBe(
          allowed.has(`${from}:${to}`),
        );
      }
    }
  });

  it("initializes deterministically and becomes ready only after required work", async () => {
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const events: string[] = [];
    const app = createApplication(
      applicationOptions({
        initialize: async ({ configuration }) => {
          events.push(configuration.get().name);
          await gate;
          events.push("initialized");
        },
      }),
    );

    const initialization = app.initialize();
    expect(app.state).toBe("initializing");
    expect(events).toEqual([]);

    await Promise.resolve();
    await Promise.resolve();
    expect(app.state).toBe("initializing");
    release?.();
    await initialization;

    expect(events).toEqual(["test", "initialized"]);
    expect(app.state).toBe("ready");
    expect(app.configuration?.get()).toEqual({ name: "test" });
  });

  it("shares concurrent and repeated initialization without running twice", async () => {
    let calls = 0;
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const app = createApplication(
      applicationOptions({
        initialize: async () => {
          calls += 1;
          await gate;
        },
      }),
    );

    const first = app.initialize();
    const second = app.initialize();
    expect(second).toBe(first);
    release?.();
    await Promise.all([first, second]);
    expect(app.initialize()).toBe(first);
    expect(calls).toBe(1);
  });

  it("shares concurrent shutdown and disposes resources once in reverse order", async () => {
    const disposed: string[] = [];
    const app = createApplication(
      applicationOptions({
        initialize: ({ registerResource }) => {
          registerResource({ name: "first", dispose: () => disposed.push("first") });
          registerResource({
            name: "second",
            dispose: async () => {
              await Promise.resolve();
              disposed.push("second");
            },
          });
        },
      }),
    );
    await app.initialize();

    const first = app.shutdown();
    const second = app.shutdown();
    expect(second).toBe(first);
    await Promise.all([first, second]);
    await app.shutdown();

    expect(disposed).toEqual(["second", "first"]);
    expect(app.state).toBe("stopped");
  });

  it("waits for in-flight initialization when shutdown races with startup", async () => {
    let release: (() => void) | undefined;
    const events: string[] = [];
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const app = createApplication(
      applicationOptions({
        initialize: async ({ registerResource }) => {
          registerResource({ name: "worker", dispose: () => events.push("disposed") });
          await gate;
          events.push("ready");
        },
      }),
    );

    const initialization = app.initialize();
    const shutdown = app.shutdown();
    release?.();
    await Promise.all([initialization, shutdown]);

    expect(events).toEqual(["ready", "disposed"]);
    expect(app.state).toBe("stopped");
  });

  it("rolls back in reverse order, preserves the startup cause, and collects cleanup failures", async () => {
    const originalFailure = new Error("startup broke");
    const cleanupFailure = new Error("close broke");
    const disposed: string[] = [];
    const app = createApplication(
      applicationOptions({
        initialize: ({ registerResource }) => {
          registerResource({ name: "first", dispose: () => disposed.push("first") });
          registerResource({
            name: "second",
            dispose: () => {
              disposed.push("second");
              throw cleanupFailure;
            },
          });
          registerResource({ name: "third", dispose: () => disposed.push("third") });
          throw originalFailure;
        },
      }),
    );

    const rejected = await app.initialize().catch((error: unknown) => error);

    expect(rejected).toBeInstanceOf(ApplicationInitializationError);
    expect((rejected as ApplicationInitializationError).cause).toBe(originalFailure);
    expect((rejected as ApplicationInitializationError).cleanupFailures).toEqual([
      { cause: cleanupFailure, resource: "second", timedOut: false },
    ]);
    expect(disposed).toEqual(["third", "second", "first"]);
    expect(app.state).toBe("failed");
    expect(app.failure).toBe(rejected);
    await expect(app.initialize()).rejects.toBeInstanceOf(LifecycleStateError);

    await app.shutdown();
    expect(app.state).toBe("stopped");
    expect(disposed).toEqual(["third", "second", "first"]);
  });

  it("reports shutdown cleanup failure without skipping later cleanup", async () => {
    const disposed: string[] = [];
    const app = createApplication(
      applicationOptions({
        initialize: ({ registerResource }) => {
          registerResource({ name: "first", dispose: () => disposed.push("first") });
          registerResource({
            name: "second",
            dispose: () => {
              disposed.push("second");
              throw new Error("failure");
            },
          });
        },
      }),
    );
    await app.initialize();

    const failure = await app.shutdown().catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ApplicationShutdownError);
    expect(disposed).toEqual(["second", "first"]);
    expect(app.state).toBe("failed");
    expect(app.shutdown()).toBeInstanceOf(Promise);
    await expect(app.shutdown()).rejects.toBe(failure);
  });

  it("bounds application shutdown and reports the timed-out resource", async () => {
    const app = createApplication(
      applicationOptions({
        initialize: ({ registerResource }) => {
          registerResource({
            name: "stuck-worker",
            dispose: () => new Promise(() => undefined),
          });
        },
        shutdownTimeoutMs: 20,
      }),
    );
    await app.initialize();

    const failure = await app.shutdown().catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ApplicationShutdownError);
    expect((failure as ApplicationShutdownError).cleanupFailures[0]).toMatchObject({
      resource: "stuck-worker",
      timedOut: true,
    });
    expect(app.state).toBe("failed");
  });

  it("never includes configuration secrets or arbitrary causes in lifecycle logs", async () => {
    const secret = "never-log-this-value";
    const logged: CoreLogEvent[] = [];
    const app = createApplication({
      configuration: {
        input: { password: secret },
        secretPaths: [["password"]],
        validate: () => {
          throw new Error(`invalid ${secret}`);
        },
      },
      logger: {
        error: (event) => logged.push(event),
      },
    });

    await expect(app.initialize()).rejects.toBeInstanceOf(ApplicationInitializationError);

    expect(JSON.stringify(logged)).not.toContain(secret);
    expect(logged[0]?.diagnostic?.code).toBe("ROVIX_CORE_INITIALIZATION_FAILED");
  });

  it("supports shutdown before initialization and isolates multiple applications", async () => {
    const first = createApplication(applicationOptions());
    const second = createApplication(applicationOptions());

    await first.shutdown();
    await second.initialize();

    expect(first.state).toBe("stopped");
    expect(second.state).toBe("ready");
    await expect(first.initialize()).rejects.toBeInstanceOf(LifecycleStateError);
    await second.shutdown();
  });

  it("emits structured lifecycle events and ignores logger adapter failures", async () => {
    const events: CoreLogEvent[] = [];
    const app = createApplication(
      applicationOptions({
        logger: {
          info: (event) => {
            events.push(event);
            if (event.event.endsWith("started")) {
              throw new Error("logger unavailable");
            }
          },
        },
      }),
    );

    await app.initialize();
    await app.shutdown();

    expect(events.map((event) => event.event)).toEqual([
      "core.lifecycle.initialization.started",
      "core.lifecycle.initialization.ready",
      "core.lifecycle.shutdown.started",
      "core.lifecycle.shutdown.stopped",
    ]);
  });
});
