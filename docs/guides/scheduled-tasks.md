# Scheduled Tasks & Cron

## 1. Explicit Lifecycle & Distributed Coordination

The RovixJS `Scheduler` (`@rovixjs/jobs`) supports 5-field cron expressions (`minute hour day-of-month month day-of-week`), preset expressions (`@hourly`, `@daily`, `@weekly`), interval schedules (`intervalMs`), and one-shot delayed schedules (`delayMs` / `runAt`) with IANA timezone resolution via `Intl.DateTimeFormat`.

- **No Import Side-Effects**: Importing `@rovixjs/jobs` never starts background timers. You must explicitly call `scheduler.start()` (or enable `autoStartScheduler: true` in `createJobsFeature`).
- **Cluster-Safe Slot Locking**: `RedisSchedulerStore` acquires an atomic `SET NX PX` slot lock per schedule and tick timestamp so multiple application instances do not enqueue duplicate recurring jobs for the same cron tick.

## 2. Functional & Class Scheduler Examples

**File:** `src/scheduler-example.ts`

```ts
import {
  MemoryQueueStore,
  MemorySchedulerStore,
  createQueue,
  createScheduler,
  type QueueManager,
  type JobSchedulerStore,
} from "@rovixjs/jobs";

const queueStore = new MemoryQueueStore();
const schedulerStore = new MemorySchedulerStore();
const queue = createQueue({ name: "reports", store: queueStore });

// Functional setup
const scheduler = createScheduler({
  queue,
  schedulerId: "scheduler-primary",
  store: schedulerStore,
});

await scheduler.schedule({
  cron: "0 9 * * *",
  job: "generate-daily-report",
  missedPolicy: "run-once",
  name: "daily-report",
  overlapPolicy: "skip",
  timezone: "Asia/Dhaka",
});

// Class-based wrapper with static readonly inject
class ReportSchedulerService {
  readonly scheduler;
  constructor(q: QueueManager, s: JobSchedulerStore) {
    this.scheduler = createScheduler({ queue: q, store: s });
  }
}

const classWrapper = new ReportSchedulerService(queue, schedulerStore);
console.log(
  "Registered schedules:",
  (await scheduler.listSchedules()).map((s) => s.name),
);
console.log("Scheduler state:", scheduler.state, classWrapper.scheduler.state);

// Deterministic tick evaluation at 09:00 Asia/Dhaka (03:00 UTC)
const dhakaNineAm = Date.UTC(2026, 5, 1, 3, 0, 0);
const triggered = await scheduler.tick(dhakaNineAm);
console.log("Enqueued jobs at tick:", triggered);

await scheduler.stop();
await classWrapper.scheduler.stop();
```

## 3. Clock Synchronization & Timezone Limitations

- Cron evaluation relies on the host system clock (or injected `clock` in tests) and Node.js ICU IANA timezone tables. Run NTP synchronization across production nodes so distributed instances agree on slot boundaries.
- During DST fall-back or spring-forward transitions in non-UTC zones, ambiguous or skipped local wall-clock minutes follow `Intl.DateTimeFormat` forward minute resolution; use `"UTC"` for billing-critical schedules where deterministic monotonic spacing is required.
