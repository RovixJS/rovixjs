import { AssertionError } from "node:assert/strict";

import type { CleanupFailure } from "@rovixjs-internal/core";

/**
 * Disposable resource tracked by {@link ResourceTracker}.
 */
export interface TrackedResource {
  readonly dispose: (signal: AbortSignal) => Promise<void> | void;
  readonly name: string;
}

/**
 * Test-scoped resource tracker verifying deterministic reverse-order cleanup
 * and detecting any resources that remain undisposed.
 */
export interface ResourceTracker {
  readonly activeCount: number;
  readonly activeNames: readonly string[];
  readonly disposedNames: readonly string[];

  assertAllDisposed(message?: string): void;
  disposeAll(timeoutMs?: number): Promise<readonly CleanupFailure[]>;
  markDisposed(name: string): void;
  register(resource: TrackedResource): void;
  track<T>(
    name: string,
    resource: T,
    dispose: (resource: T, signal: AbortSignal) => Promise<void> | void,
  ): T;
}

async function disposeResourceWithDeadline(
  resource: TrackedResource,
  deadline: number,
): Promise<CleanupFailure | undefined> {
  const controller = new AbortController();
  const remainingMs = Math.max(0, deadline - performance.now());
  const disposal = Promise.resolve().then(() => resource.dispose(controller.signal));

  if (remainingMs === 0) {
    controller.abort();
    void disposal.catch(() => undefined);
    return Object.freeze({
      cause: new Error(`Cleanup for resource "${resource.name}" exceeded deadline.`),
      resource: resource.name,
      timedOut: true,
    });
  }

  let timer: ReturnType<typeof setTimeout> | undefined;

  try {
    const outcome = await Promise.race([
      disposal.then(
        () => ({ status: "disposed" as const }),
        (cause: unknown) => ({ cause, status: "failed" as const }),
      ),
      new Promise<{ readonly status: "timedOut" }>((resolve) => {
        timer = setTimeout(() => {
          resolve({ status: "timedOut" });
        }, remainingMs);
      }),
    ]);

    if (outcome.status === "disposed") {
      return undefined;
    }

    if (outcome.status === "failed") {
      return Object.freeze({
        cause: outcome.cause,
        resource: resource.name,
        timedOut: false,
      });
    }

    controller.abort();
    return Object.freeze({
      cause: new Error(`Cleanup for resource "${resource.name}" exceeded deadline.`),
      resource: resource.name,
      timedOut: true,
    });
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

/**
 * Create a {@link ResourceTracker} for verifying cleanup of test fixtures,
 * connections, servers, and handles in reverse registration order.
 */
export function createResourceTracker(): ResourceTracker {
  const resources: TrackedResource[] = [];
  const active = new Set<string>();
  const disposed: string[] = [];
  let closed = false;

  const tracker: ResourceTracker = {
    get activeCount(): number {
      return active.size;
    },
    get activeNames(): readonly string[] {
      return Object.freeze([...active]);
    },
    get disposedNames(): readonly string[] {
      return Object.freeze([...disposed]);
    },

    assertAllDisposed(message?: string): void {
      if (active.size > 0) {
        const names = [...active].join(", ");
        throw new AssertionError({
          actual: [...active],
          expected: [],
          message:
            message ??
            `Expected all tracked resources to be disposed, but ${String(active.size)} remained active: ${names}.`,
          operator: "deepStrictEqual",
        });
      }
    },

    async disposeAll(timeoutMs = 5_000): Promise<readonly CleanupFailure[]> {
      if (!Number.isFinite(timeoutMs) || timeoutMs < 0) {
        throw new RangeError("Cleanup timeout must be a finite non-negative number.");
      }

      closed = true;
      const deadline = performance.now() + timeoutMs;
      const failures: CleanupFailure[] = [];

      for (let index = resources.length - 1; index >= 0; index -= 1) {
        const entry = resources[index];
        if (entry === undefined || !active.has(entry.name)) {
          continue;
        }

        const failure = await disposeResourceWithDeadline(entry, deadline);
        if (failure !== undefined) {
          failures.push(failure);
        }
      }

      if (failures.length > 0) {
        const summary = failures
          .map(
            (f) => `${f.resource}: ${f.cause instanceof Error ? f.cause.message : String(f.cause)}`,
          )
          .join("; ");
        throw new AssertionError({
          actual: failures.map((f) => f.resource),
          expected: [],
          message: `Resource cleanup failed for ${String(failures.length)} resource(s): ${summary}`,
          operator: "deepStrictEqual",
        });
      }

      return Object.freeze(failures);
    },

    markDisposed(name: string): void {
      if (active.delete(name)) {
        disposed.push(name);
      }
    },

    register(resource: TrackedResource): void {
      if (closed) {
        throw new Error("Resources cannot be registered after tracker cleanup has started.");
      }
      active.add(resource.name);
      resources.push({
        dispose: async (signal: AbortSignal) => {
          await resource.dispose(signal);
          tracker.markDisposed(resource.name);
        },
        name: resource.name,
      });
    },

    track<T>(
      name: string,
      resource: T,
      dispose: (value: T, signal: AbortSignal) => Promise<void> | void,
    ): T {
      tracker.register({
        dispose: (signal: AbortSignal) => dispose(resource, signal),
        name,
      });
      return resource;
    },
  };

  return tracker;
}

/**
 * Summary of process listener or handle leaks detected between snapshot and check.
 */
export interface LeakReport {
  readonly hasLeaks: boolean;
  readonly listenerDeltas: Readonly<Record<string, number>>;
  readonly resourceDeltas: Readonly<Record<string, number>>;
}

/**
 * Options for {@link createLeakDetector}.
 */
export interface LeakDetectorOptions {
  readonly checkResources?: boolean | undefined;
  readonly events?: readonly string[] | undefined;
}

/**
 * Process listener and handle leak detector for verifying test isolation.
 */
export interface LeakDetector {
  assertNoLeaks(message?: string): void;
  check(): LeakReport;
  snapshot(): void;
}

const defaultWatchedEvents: readonly string[] = Object.freeze([
  "SIGINT",
  "SIGTERM",
  "beforeExit",
  "uncaughtException",
  "unhandledRejection",
]);

function countActiveResources(): Record<string, number> {
  const counts: Record<string, number> = Object.create(null) as Record<string, number>;
  const getInfo = (process as unknown as { getActiveResourcesInfo?: () => string[] })
    .getActiveResourcesInfo;

  if (typeof getInfo !== "function") {
    return counts;
  }

  for (const kind of getInfo.call(process)) {
    counts[kind] = (counts[kind] ?? 0) + 1;
  }

  return counts;
}

/**
 * Create a {@link LeakDetector} that snapshots process event listener counts
 * (and optionally active Node resources) and detects leaks after test teardown.
 */
export function createLeakDetector(options: LeakDetectorOptions = {}): LeakDetector {
  const events = options.events ?? defaultWatchedEvents;
  const checkResources = options.checkResources ?? false;

  let baselineListeners = new Map<string, number>();
  let baselineResources: Record<string, number> = Object.create(null) as Record<string, number>;

  const takeSnapshot = (): void => {
    baselineListeners = new Map<string, number>();
    for (const eventName of events) {
      baselineListeners.set(eventName, process.listenerCount(eventName));
    }
    baselineResources = checkResources
      ? countActiveResources()
      : (Object.create(null) as Record<string, number>);
  };

  takeSnapshot();

  const check = (): LeakReport => {
    const listenerDeltas: Record<string, number> = Object.create(null) as Record<string, number>;
    const resourceDeltas: Record<string, number> = Object.create(null) as Record<string, number>;
    let hasLeaks = false;

    for (const eventName of events) {
      const baseline = baselineListeners.get(eventName) ?? 0;
      const current = process.listenerCount(eventName);
      const delta = current - baseline;
      if (delta > 0) {
        listenerDeltas[eventName] = delta;
        hasLeaks = true;
      }
    }

    if (checkResources) {
      const currentResources = countActiveResources();
      for (const [kind, currentCount] of Object.entries(currentResources)) {
        const baselineCount = baselineResources[kind] ?? 0;
        const delta = currentCount - baselineCount;
        if (delta > 0) {
          resourceDeltas[kind] = delta;
          hasLeaks = true;
        }
      }
    }

    return Object.freeze({
      hasLeaks,
      listenerDeltas: Object.freeze(listenerDeltas),
      resourceDeltas: Object.freeze(resourceDeltas),
    });
  };

  return {
    assertNoLeaks(message?: string): void {
      const report = check();
      if (report.hasLeaks) {
        throw new AssertionError({
          actual: report,
          expected: { hasLeaks: false, listenerDeltas: {}, resourceDeltas: {} },
          message:
            message ??
            `Detected test resource/listener leaks: listeners=${JSON.stringify(report.listenerDeltas)}, resources=${JSON.stringify(report.resourceDeltas)}`,
          operator: "deepStrictEqual",
        });
      }
    },
    check,
    snapshot: takeSnapshot,
  };
}
