# Background Jobs Overview & APIs

## 1. What It Does

`@rovixjs/jobs` provides a framework-independent, strict TypeScript job execution model with **zero third-party runtime dependencies**. You can define typed jobs using either functional definitions (`defineJob`) or class-based constructor injection (`static readonly inject`) without decorators or `reflect-metadata`, validate payloads using Standard Schema v1 or custom functions, track execution progress, enforce timeouts, and cancel queued or active jobs cleanly.

## 2. When to Use It

- Offloading slow work (emails, PDF/CSV reports, webhooks, image processing) out of HTTP request handlers.
- Running both functional handlers and DI-injected class handlers with identical lifecycle guarantees.
- Enforcing payload validation, secret redaction, and bounded execution timeouts.

## 3. Installation

```bash
pnpm add @rovixjs/jobs @rovixjs/core
```

## 4. Functional & Class Job Examples

**File:** `src/jobs-functional-and-class.ts`

```ts
import { createApplication, createToken, defineFeature, defineProvider } from "@rovixjs/core";
import {
  JOB_MANAGER_TOKEN,
  MemoryQueueStore,
  createJobsFeature,
  createWorker,
  defineJob,
  defineJobClass,
  type JobExecutionContext,
} from "@rovixjs/jobs";

interface EmailPayload {
  readonly subject: string;
  readonly to: string;
}

// 1. Functional job definition
const sendWelcomeEmail = defineJob<EmailPayload, { delivered: boolean }>({
  name: "welcome-email",
  timeoutMs: 5_000,
  async handler(payload, context) {
    await context.updateProgress({ current: 1, total: 1 });
    return { delivered: payload.to.includes("@") };
  },
});

// 2. Class-based job definition with static readonly inject DI
const AUDIT_LOG_TOKEN = createToken<{ record: (msg: string) => void }>("AuditLog");

class AuditReportJob {
  static readonly jobName = "audit-report";
  static readonly inject = [AUDIT_LOG_TOKEN] as const;

  readonly #audit: { record: (msg: string) => void };

  constructor(audit: { record: (msg: string) => void }) {
    this.#audit = audit;
  }

  async handle(
    payload: { readonly reportId: string },
    context: JobExecutionContext<{ readonly reportId: string }>,
  ) {
    this.#audit.record(`Report ${payload.reportId} executed as ${context.jobId}`);
    return { archived: true };
  }
}

const auditEvents: string[] = [];
const auditFeature = defineFeature({
  exports: [AUDIT_LOG_TOKEN],
  global: true,
  name: "audit",
  providers: [
    defineProvider({
      provide: AUDIT_LOG_TOKEN,
      useValue: { record: (msg: string) => auditEvents.push(msg) },
    }),
  ],
});

const app = createApplication({
  configuration: { input: {}, validate: (v) => v },
  features: [
    auditFeature,
    createJobsFeature({
      autoStartWorker: false,
      jobs: [sendWelcomeEmail, defineJobClass(AuditReportJob)],
      store: new MemoryQueueStore(),
    }),
  ],
});

await app.initialize();
if (app.container === undefined) {
  throw new Error("Application container was not initialized");
}
const jobs = app.container.get(JOB_MANAGER_TOKEN);
const worker = createWorker({ jobManager: jobs });

const j1 = await jobs.enqueue("welcome-email", { subject: "Hi", to: "alice@example.com" });
const j2 = await jobs.enqueue("audit-report", { reportId: "rep-42" });

await worker.processAvailable();
console.log("Completed:", (await jobs.getJob(j1.id))?.status, (await jobs.getJob(j2.id))?.status);
console.log("Audit log:", auditEvents);

await worker.stop();
await app.shutdown();
```

## 5. Status Tracking, Timeout, Cancellation & Security

- **Lifecycle States**: `waiting` → `delayed` (optional) → `active` → `completed` | `cancelled` | `dead_letter`.
- **Cancellation**: `await jobs.cancel(jobId, "reason")` removes queued/delayed jobs immediately and sets `cancellationRequested` on active jobs, aborting `context.signal` on lease renewal.
- **Prototype Safety & Redaction**: Payloads and metadata strip `__proto__`, `constructor`, and `prototype` keys; `redactJobData` and `redactJobError` mask credentials, tokens, and connection strings before storing or logging.

## 6. Related Guides

- [Queues, Workers, Retries & Dead-Letter Queues](./queues-and-workers.md)
- [Scheduled Tasks & Cron](./scheduled-tasks.md)
- [Real-Time Streaming & Job Progress](./realtime-streaming.md)
