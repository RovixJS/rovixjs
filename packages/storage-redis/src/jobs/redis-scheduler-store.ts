import {
  safeRedisJsonParse,
  safeRedisJsonStringify,
  validateRedisKeySegment,
  type RedisManager,
} from "../client.js";

import type { JobHealthStatus, JobSchedulerStore, StoredSchedule } from "@rovixjs/jobs";

export interface RedisSchedulerStoreOptions {
  readonly clock?: (() => number) | undefined;
  readonly keyPrefix?: string | undefined;
  readonly manager: RedisManager;
  readonly name?: string | undefined;
}

/**
 * Redis-backed distributed {@link JobSchedulerStore} providing shared schedule registration
 * and atomic slot locking (`SET NX PX`) across clustered RovixJS scheduler instances.
 */
export class RedisSchedulerStore implements JobSchedulerStore {
  readonly isDistributed = true;
  readonly name: string;

  readonly #clock: () => number;
  readonly #manager: RedisManager;
  readonly #prefix: string;

  constructor(options: RedisSchedulerStoreOptions) {
    this.#manager = options.manager;
    this.name = options.name ?? `redis-scheduler:${options.manager.name}`;
    this.#prefix = options.keyPrefix ?? "scheduler:";
    this.#clock = options.clock ?? Date.now;
  }

  #scheduleKey(name: string): string {
    return this.#manager.prefixKey(
      `${this.#prefix}def:${validateRedisKeySegment("schedule", name)}`,
    );
  }

  #scheduleSetKey(): string {
    return this.#manager.prefixKey(`${this.#prefix}defs`);
  }

  #slotKey(scheduleName: string, slotKey: string): string {
    const s = validateRedisKeySegment("schedule", scheduleName);
    const k = validateRedisKeySegment("slot", slotKey);
    return this.#manager.prefixKey(`${this.#prefix}slot:${s}:${k}`);
  }

  async registerSchedule(schedule: StoredSchedule): Promise<StoredSchedule> {
    const frozen = Object.freeze({ ...schedule });
    const key = this.#scheduleKey(schedule.name);
    const setKey = this.#scheduleSetKey();
    const encoded = safeRedisJsonStringify(frozen);

    await this.#manager.exec("scheduler.register", async (client) => {
      await client.set(key, encoded);
      await client.sadd(setKey, schedule.name);
    });
    return frozen;
  }

  async removeSchedule(name: string): Promise<boolean> {
    const key = this.#scheduleKey(name);
    const setKey = this.#scheduleSetKey();
    const deleted = await this.#manager.exec("scheduler.remove", async (client) => {
      await client.srem(setKey, name);
      return client.del(key);
    });
    return deleted > 0;
  }

  async getSchedule(name: string): Promise<StoredSchedule | undefined> {
    const key = this.#scheduleKey(name);
    const raw = await this.#manager.exec("scheduler.get", (client) => client.get(key));
    if (raw === null) {
      return undefined;
    }
    return Object.freeze(safeRedisJsonParse(raw) as StoredSchedule);
  }

  async listSchedules(): Promise<readonly StoredSchedule[]> {
    const setKey = this.#scheduleSetKey();
    const names = await this.#manager.exec("scheduler.list", (client) => client.smembers(setKey));
    const results: StoredSchedule[] = [];
    for (const name of names) {
      const item = await this.getSchedule(name);
      if (item !== undefined) {
        results.push(item);
      }
    }
    return Object.freeze(results);
  }

  async tryAcquireRunSlot(
    scheduleName: string,
    slotKey: string,
    schedulerId: string,
    ttlMs: number,
  ): Promise<boolean> {
    const qualified = this.#slotKey(scheduleName, slotKey);
    const safeTtl = Math.max(100, Math.trunc(ttlMs));
    const res = await this.#manager.exec("scheduler.acquire_slot", (client) =>
      client.set(qualified, schedulerId, "PX", safeTtl, "NX"),
    );
    return res === "OK";
  }

  async recordExecution(
    name: string,
    runSlot: string,
    executedAtMs: number,
    nextRunAtMs?: number,
  ): Promise<void> {
    const existing = await this.getSchedule(name);
    if (existing === undefined) {
      return;
    }
    const updated: StoredSchedule = Object.freeze({
      ...existing,
      lastRunAtMs: executedAtMs,
      lastRunSlot: runSlot,
      ...(nextRunAtMs !== undefined ? { nextRunAtMs } : {}),
      updatedAtMs: executedAtMs,
    });
    await this.#manager.exec("scheduler.record_exec", (client) =>
      client.set(this.#scheduleKey(name), safeRedisJsonStringify(updated)),
    );
  }

  async ping(signal?: AbortSignal): Promise<JobHealthStatus> {
    const health = await this.#manager.ping(signal);
    return Object.freeze({
      ...health,
      name: this.name,
      timestamp: this.#clock(),
    });
  }
}
