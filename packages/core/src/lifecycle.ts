import { LifecycleStateError } from "./errors.js";

export type ApplicationState =
  "created" | "initializing" | "ready" | "shuttingDown" | "stopped" | "failed";

const transitions: Readonly<Record<ApplicationState, ReadonlySet<ApplicationState>>> = {
  created: new Set(["initializing", "shuttingDown"]),
  failed: new Set(["shuttingDown"]),
  initializing: new Set(["ready", "failed"]),
  ready: new Set(["shuttingDown", "failed"]),
  shuttingDown: new Set(["failed", "stopped"]),
  stopped: new Set(),
};

export function isLifecycleTransitionAllowed(
  from: ApplicationState,
  to: ApplicationState,
): boolean {
  return transitions[from].has(to);
}

export class LifecycleMachine {
  #state: ApplicationState = "created";

  get state(): ApplicationState {
    return this.#state;
  }

  transition(to: ApplicationState): void {
    if (!isLifecycleTransitionAllowed(this.#state, to)) {
      throw new LifecycleStateError(`transition from ${this.#state} to ${to}`, this.#state);
    }

    this.#state = to;
  }
}
