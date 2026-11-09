import {
  type CleanupFailure,
  ResourceCleanupTimeoutError,
  ResourceRegistrationError,
} from "./errors.js";

export interface DisposableResource {
  readonly dispose: (signal: AbortSignal) => Promise<void> | void;
  readonly name: string;
}

interface ResourceEntry extends DisposableResource {
  attempted: boolean;
}

function isValidResourceName(name: string): boolean {
  if (name.length === 0 || name.length > 128) {
    return false;
  }

  for (let index = 0; index < name.length; index += 1) {
    const code = name.charCodeAt(index);

    if (code < 32 || code === 127) {
      return false;
    }
  }

  return true;
}

function validateTimeout(timeoutMs: number): void {
  if (!Number.isFinite(timeoutMs) || timeoutMs < 0) {
    throw new RangeError("Cleanup timeout must be a finite non-negative number.");
  }
}

async function disposeBeforeDeadline(
  entry: ResourceEntry,
  deadline: number,
  timeoutMs: number,
): Promise<CleanupFailure | undefined> {
  entry.attempted = true;
  const controller = new AbortController();
  const remainingMs = Math.max(0, deadline - performance.now());
  const disposal = Promise.resolve().then(() => entry.dispose(controller.signal));

  if (remainingMs === 0) {
    controller.abort();
    void disposal.catch(() => undefined);
    const cause = new ResourceCleanupTimeoutError(entry.name, timeoutMs);
    return Object.freeze({ cause, resource: entry.name, timedOut: true });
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
      return Object.freeze({ cause: outcome.cause, resource: entry.name, timedOut: false });
    }

    controller.abort();
    const cause = new ResourceCleanupTimeoutError(entry.name, timeoutMs);
    return Object.freeze({ cause, resource: entry.name, timedOut: true });
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

export class ResourceManager {
  readonly #resources: ResourceEntry[] = [];
  #closed = false;
  #disposalPromise: Promise<readonly CleanupFailure[]> | undefined;

  register(resource: DisposableResource): void {
    if (this.#closed) {
      throw new ResourceRegistrationError("Resources cannot be registered after cleanup begins.");
    }

    if (!isValidResourceName(resource.name)) {
      throw new ResourceRegistrationError(
        "Resource names must contain 1-128 characters without control characters.",
      );
    }

    this.#resources.push({ ...resource, attempted: false });
  }

  disposeAll(timeoutMs: number): Promise<readonly CleanupFailure[]> {
    validateTimeout(timeoutMs);

    if (this.#disposalPromise !== undefined) {
      return this.#disposalPromise;
    }

    this.#closed = true;
    this.#disposalPromise = this.#runDisposal(timeoutMs);
    return this.#disposalPromise;
  }

  async #runDisposal(timeoutMs: number): Promise<readonly CleanupFailure[]> {
    const deadline = performance.now() + timeoutMs;
    const failures: CleanupFailure[] = [];

    for (let index = this.#resources.length - 1; index >= 0; index -= 1) {
      const resource = this.#resources[index];

      if (resource === undefined || resource.attempted) {
        continue;
      }

      const failure = await disposeBeforeDeadline(resource, deadline, timeoutMs);

      if (failure !== undefined) {
        failures.push(failure);
      }
    }

    return Object.freeze(failures);
  }
}
