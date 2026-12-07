import { randomUUID } from "node:crypto";

import {
  getNextCronRunMs,
  parseCronExpression,
  validateTimeZone,
  type ParsedCronExpression,
} from "./cron.js";
import { SchedulerError } from "./errors.js";
import { MemorySchedulerStore } from "./memory-store.js";
import { sanitizeJobValue, validateIdentifier } from "./redact.js";

import type {
  JobHealthStatus,
  JobSchedulerStore,
  JobTelemetryHooks,
  ScheduleDefinition,
  SchedulerHealthStatus,
  SchedulerStatusState,
  StoredSchedule,
} from "./contracts.js";
import type { QueueManager } from "./queue.js";
import type { CoreLogger } from "@rovixjs/core";

export interface CreateSchedulerOptions {
  readonly clock?: (() => number) | undefined;
  readonly logger?: CoreLogger | undefined;
  readonly queue: QueueManager;
  readonly schedulerId?: string | undefined;
  readonly slotLockTtlMs?: number | undefined;
  readonly store?: JobSchedulerStore | undefined;
  readonly telemetry?: JobTelemetryHooks | undefined;
  readonly tickIntervalMs?: number | undefined;
}

interface CompiledSchedule {
  readonly definition: StoredSchedule;
  readonly parsedCron?: ParsedCronExpression | undefined;
  nextRunAtMs: number | undefined;
}

/**
 * Distributed-safe cron, interval, and delayed task scheduler.
 *
 * Startup is strictly explicit (`scheduler.start()`); importing this module
 * never starts background timers automatically.
 */
export class Scheduler {
  readonly queue: QueueManager;
  readonly schedulerId: string;
  readonly store: JobSchedulerStore;

  readonly #activeRuns = new Set<string>();
  readonly #clock: () => number;
  readonly #compiled = new Map<string, CompiledSchedule>();
  readonly #logger: CoreLogger | undefined;
  readonly #slotLockTtlMs: number;
  readonly #telemetry: JobTelemetryHooks | undefined;
  readonly #tickIntervalMs: number;

  #isTicking = false;
  #lastError: string | undefined;
  #state: SchedulerStatusState = "idle";
  #stopPromise: Promise<void> | undefined;
  #tickTimer: NodeJS.Timeout | undefined;
  #totalExecuted = 0;
  #totalSkipped = 0;

  constructor(options: CreateSchedulerOptions) {
    this.queue = options.queue;
    this.store = options.store ?? new MemorySchedulerStore();
    this.schedulerId =
      options.schedulerId !== undefined
        ? validateIdentifier("Scheduler ID", options.schedulerId)
        : `scheduler_${randomUUID().slice(0, 8)}`;
    this.#clock = options.clock ?? Date.now;
    this.#logger = options.logger;
    this.#slotLockTtlMs = Math.max(5_000, options.slotLockTtlMs ?? 55_000);
    this.#telemetry = options.telemetry;
    this.#tickIntervalMs = Math.max(50, options.tickIntervalMs ?? 500);
  }

  get state(): SchedulerStatusState {
    return this.#state;
  }

  async schedule(definition: ScheduleDefinition): Promise<StoredSchedule> {
    const name = validateIdentifier("Schedule name", definition.name);
    const job = validateIdentifier("Scheduled job name", definition.job);
    const nowMs = this.#clock();

    const modeCount =
      (definition.cron !== undefined ? 1 : 0) +
      (definition.intervalMs !== undefined ? 1 : 0) +
      (definition.delayMs !== undefined || definition.runAt !== undefined ? 1 : 0);

    if (modeCount !== 1) {
      throw new SchedulerError(
        `Schedule "${name}" must specify exactly one of: cron, intervalMs, or delayMs/runAt.`,
      );
    }

    const timeZone =
      definition.timezone !== undefined ? validateTimeZone(definition.timezone) : "UTC";

    let parsedCron: ParsedCronExpression | undefined;
    let nextRunAtMs: number | undefined;

    if (definition.cron !== undefined) {
      parsedCron = parseCronExpression(definition.cron);
      nextRunAtMs = getNextCronRunMs(parsedCron, nowMs - 1000, timeZone);
    } else if (definition.intervalMs !== undefined) {
      if (!Number.isFinite(definition.intervalMs) || definition.intervalMs < 10) {
        throw new SchedulerError(`Schedule "${name}" intervalMs must be >= 10ms.`);
      }
      nextRunAtMs = nowMs + Math.trunc(definition.intervalMs);
    } else if (definition.runAt !== undefined) {
      nextRunAtMs =
        definition.runAt instanceof Date
          ? definition.runAt.getTime()
          : Math.trunc(definition.runAt);
    } else if (definition.delayMs !== undefined) {
      nextRunAtMs = nowMs + Math.max(0, Math.trunc(definition.delayMs));
    }

    const stored: StoredSchedule = Object.freeze({
      ...definition,
      createdAtMs: nowMs,
      enabled: definition.enabled ?? true,
      job,
      missedPolicy: definition.missedPolicy ?? "run-once",
      name,
      nextRunAtMs,
      overlapPolicy: definition.overlapPolicy ?? "skip",
      ...(definition.payload !== undefined
        ? { payload: sanitizeJobValue(definition.payload) }
        : {}),
      timezone: timeZone,
      updatedAtMs: nowMs,
    });

    const persisted = await this.store.registerSchedule(stored);
    this.#compiled.set(name, {
      definition: persisted,
      ...(parsedCron !== undefined ? { parsedCron } : {}),
      nextRunAtMs: persisted.nextRunAtMs,
    });

    return persisted;
  }

  async unschedule(name: string): Promise<boolean> {
    this.#compiled.delete(name);
    return this.store.removeSchedule(name);
  }

  async listSchedules(): Promise<readonly StoredSchedule[]> {
    return this.store.listSchedules();
  }

  start(): void {
    if (this.#state === "running") {
      return;
    }
    if (this.#state === "stopping") {
      throw new SchedulerError("Cannot start scheduler while it is stopping.");
    }
    this.#state = "running";
    this.#stopPromise = undefined;
    this.#scheduleNextTick(this.#tickIntervalMs);
  }

  async stop(): Promise<void> {
    if (this.#stopPromise !== undefined) {
      return this.#stopPromise;
    }
    this.#state = "stopping";
    if (this.#tickTimer !== undefined) {
      clearTimeout(this.#tickTimer);
      this.#tickTimer = undefined;
    }
    this.#stopPromise = Promise.resolve().then(() => {
      this.#state = "stopped";
    });
    return this.#stopPromise;
  }

  async close(): Promise<void> {
    return this.stop();
  }

  #scheduleNextTick(delayMs: number): void {
    if (this.#state !== "running") {
      return;
    }
    if (this.#tickTimer !== undefined) {
      clearTimeout(this.#tickTimer);
    }
    this.#tickTimer = setTimeout(() => {
      this.#tickTimer = undefined;
      void this.tick().finally(() => {
        if (this.#state === "running") {
          this.#scheduleNextTick(this.#tickIntervalMs);
        }
      });
    }, delayMs);
    this.#tickTimer.unref();
  }

  /**
   * Evaluate due schedules at `nowMs`. Safe to invoke manually in deterministic tests.
   */
  async tick(nowMs: number = this.#clock()): Promise<number> {
    if (this.#isTicking) {
      return 0;
    }
    this.#isTicking = true;
    let enqueuedCount = 0;

    try {
      for (const compiled of this.#compiled.values()) {
        const def = compiled.definition;
        if (def.enabled === false || compiled.nextRunAtMs === undefined) {
          continue;
        }
        if (nowMs < compiled.nextRunAtMs) {
          continue;
        }

        const dueSlots = this.#collectDueSlots(compiled, nowMs);
        for (const slotTimeMs of dueSlots) {
          const runSlot = `${def.name}:${String(slotTimeMs)}`;

          if (def.overlapPolicy === "skip" && this.#activeRuns.has(def.name)) {
            this.#totalSkipped += 1;
            this.#telemetry?.onSchedulerExecution?.(def.name, "skipped");
            continue;
          }

          const acquired = await this.store.tryAcquireRunSlot(
            def.name,
            String(slotTimeMs),
            this.schedulerId,
            this.#slotLockTtlMs,
          );
          if (!acquired) {
            this.#totalSkipped += 1;
            this.#telemetry?.onSchedulerExecution?.(def.name, "skipped");
            continue;
          }

          this.#activeRuns.add(def.name);
          try {
            const idempotencyKey = `sched:${def.name}:${String(slotTimeMs)}`;
            await this.queue.enqueue(def.job, def.payload ?? {}, {
              idempotencyKey,
              metadata: {
                ...(def.metadata ?? {}),
                scheduleName: def.name,
                scheduledSlotMs: slotTimeMs,
                schedulerId: this.schedulerId,
              },
              ...(def.priority !== undefined ? { priority: def.priority } : {}),
              ...(def.queue !== undefined ? { queue: def.queue } : {}),
            });
            enqueuedCount += 1;
            this.#totalExecuted += 1;
            this.#telemetry?.onSchedulerExecution?.(def.name, "enqueued");
            await this.store.recordExecution(def.name, runSlot, nowMs, compiled.nextRunAtMs);
          } catch (cause) {
            this.#lastError = cause instanceof Error ? cause.message : "Scheduler enqueue failed";
            this.#telemetry?.onSchedulerExecution?.(def.name, "error");
            this.#logger?.error?.({
              event: "jobs.scheduler.enqueue_error",
              state: this.#lastError,
            });
          } finally {
            this.#activeRuns.delete(def.name);
          }
        }
      }
    } finally {
      this.#isTicking = false;
    }

    return enqueuedCount;
  }

  #collectDueSlots(compiled: CompiledSchedule, nowMs: number): number[] {
    const def = compiled.definition;
    const dueTime = compiled.nextRunAtMs;
    if (dueTime === undefined || nowMs < dueTime) {
      return [];
    }

    // One-shot delayed / runAt schedule
    if (def.cron === undefined && def.intervalMs === undefined) {
      compiled.nextRunAtMs = undefined;
      return [dueTime];
    }

    const stepNext = (fromMs: number): number => {
      if (compiled.parsedCron !== undefined) {
        return getNextCronRunMs(compiled.parsedCron, fromMs, def.timezone ?? "UTC");
      }
      return fromMs + Math.trunc(def.intervalMs ?? 1000);
    };

    const allDue: number[] = [dueTime];
    let cursor = stepNext(dueTime);
    const maxScan = def.maxCatchUpRuns ?? 25;

    while (cursor <= nowMs && allDue.length < 500) {
      allDue.push(cursor);
      cursor = stepNext(cursor);
    }

    compiled.nextRunAtMs = cursor;

    const policy = def.missedPolicy ?? "run-once";
    if (policy === "skip") {
      // If significantly past due (> 1 interval/minute), skip missed slots and wait for next future slot
      if (allDue.length > 1) {
        return [];
      }
      return allDue;
    }

    if (policy === "run-once") {
      const latestDue = allDue[allDue.length - 1];
      return latestDue !== undefined ? [latestDue] : [];
    }

    // "catch-up": bounded by maxCatchUpRuns
    return allDue.slice(-maxScan);
  }

  getHealthStatus(): SchedulerHealthStatus {
    return Object.freeze({
      ...(this.#lastError !== undefined ? { lastError: this.#lastError } : {}),
      scheduleCount: this.#compiled.size,
      schedulerId: this.schedulerId,
      state: this.#state,
      totalExecuted: this.#totalExecuted,
      totalSkipped: this.#totalSkipped,
    });
  }

  asHealthCheck(): {
    readonly name: string;
    check: (signal?: AbortSignal) => Promise<JobHealthStatus>;
  } {
    return {
      name: `scheduler:${this.schedulerId}`,
      check: async (signal?: AbortSignal): Promise<JobHealthStatus> => {
        const storeHealth = await this.store.ping(signal);
        const status =
          this.#state === "failed"
            ? "unhealthy"
            : this.#state === "running" && storeHealth.status === "healthy"
              ? "healthy"
              : storeHealth.status === "unavailable"
                ? "unavailable"
                : "degraded";
        return Object.freeze({
          details: Object.freeze({
            scheduleCount: this.#compiled.size,
            schedulerState: this.#state,
            totalExecuted: this.#totalExecuted,
            totalSkipped: this.#totalSkipped,
          }),
          ...(storeHealth.error !== undefined ? { error: storeHealth.error } : {}),
          latencyMs: storeHealth.latencyMs,
          message: `Scheduler ${this.schedulerId} is ${this.#state}.`,
          name: `scheduler:${this.schedulerId}`,
          status,
          timestamp: this.#clock(),
        });
      },
    };
  }
}

export function createScheduler(options: CreateSchedulerOptions): Scheduler {
  return new Scheduler(options);
}
