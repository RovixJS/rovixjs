import {
  createJobManager,
  createQueue,
  createScheduler,
  getNextCronRunMs,
  MemoryQueueStore,
  MemorySchedulerStore,
  parseCronExpression,
  SchedulerError,
} from "@rovixjs/jobs";
import { createFakeClock } from "@rovixjs/testing";
import { describe, expect, it } from "vitest";

describe("Phase 16 — @rovixjs/jobs Scheduler & Cron", () => {
  it("parses 5-field cron expressions and calculates timezone-aware next runs", () => {
    const parsed = parseCronExpression("0 9 * * 1-5");
    // 2026-01-05 is Monday. Asia/Dhaka is UTC+6, so 09:00 Asia/Dhaka == 03:00 UTC.
    const mondayBefore = Date.UTC(2026, 0, 5, 2, 30, 0);
    const nextMs = getNextCronRunMs(parsed, mondayBefore, "Asia/Dhaka");
    expect(nextMs).toBe(Date.UTC(2026, 0, 5, 3, 0, 0));

    expect(() => parseCronExpression("* * *")).toThrow(SchedulerError);
  });

  it("prevents duplicate execution across distributed scheduler instances sharing a store", async () => {
    const clock = createFakeClock(Date.UTC(2026, 5, 1, 8, 59, 0));
    const queueStore = new MemoryQueueStore({ clock: () => clock.now() });
    const schedulerStore = new MemorySchedulerStore({ clock: () => clock.now() });

    const queue = createQueue({ clock: () => clock.now(), name: "reports", store: queueStore });
    const schedA = createScheduler({
      clock: () => clock.now(),
      queue,
      schedulerId: "node-a",
      store: schedulerStore,
    });
    const schedB = createScheduler({
      clock: () => clock.now(),
      queue,
      schedulerId: "node-b",
      store: schedulerStore,
    });

    await schedA.schedule({
      cron: "0 9 * * *",
      job: "daily-report",
      name: "daily-report-9am",
      timezone: "UTC",
    });
    await schedB.schedule({
      cron: "0 9 * * *",
      job: "daily-report",
      name: "daily-report-9am",
      timezone: "UTC",
    });

    // Never auto-starts on creation
    expect(schedA.state).toBe("idle");
    expect(schedB.state).toBe("idle");

    clock.setTime(Date.UTC(2026, 5, 1, 9, 0, 0));
    const [countA, countB] = await Promise.all([schedA.tick(), schedB.tick()]);
    expect(countA + countB).toBe(1);

    const stats = await queue.getStats();
    expect(stats.waiting).toBe(1);
  });

  it("supports interval scheduling, missed execution policies, and graceful stop", async () => {
    const clock = createFakeClock(0);
    const queueStore = new MemoryQueueStore({ clock: () => clock.now() });
    const schedulerStore = new MemorySchedulerStore({ clock: () => clock.now() });
    const queue = createQueue({ clock: () => clock.now(), name: "default", store: queueStore });
    const jobs = createJobManager({ clock: () => clock.now(), queue, store: queueStore });

    const scheduler = createScheduler({
      clock: () => clock.now(),
      queue,
      store: schedulerStore,
    });

    await scheduler.schedule({
      intervalMs: 1_000,
      job: "heartbeat",
      missedPolicy: "catch-up",
      maxCatchUpRuns: 3,
      name: "hb-catchup",
    });

    await scheduler.schedule({
      intervalMs: 1_000,
      job: "skip-job",
      missedPolicy: "skip",
      name: "hb-skip",
    });

    // Advance 5.5s -> 5 missed intervals. catch-up capped at 3, skip drops missed runs.
    clock.setTime(5_500);
    const triggered = await scheduler.tick();
    expect(triggered).toBe(3);

    const allJobs = await jobs.listJobs();
    expect(allJobs.filter((j) => j.name === "heartbeat")).toHaveLength(3);
    expect(allJobs.filter((j) => j.name === "skip-job")).toHaveLength(0);

    expect(await scheduler.unschedule("hb-skip")).toBe(true);
    scheduler.start();
    expect(scheduler.state).toBe("running");
    await scheduler.stop();
    expect(scheduler.state).toBe("stopped");
  });
});
