import { createApplication, createToken, defineFeature, defineProvider } from "@rovixjs/core";
import {
  createJobManager,
  createJobsFeature,
  createWorker,
  defineJob,
  defineJobClass,
  JOB_MANAGER_TOKEN,
  JobValidationError,
  MemoryQueueStore,
  NonRetryableError,
  type JobExecutionContext,
  type StandardSchemaV1,
} from "@rovixjs/jobs";
import { describe, expect, it } from "vitest";

describe("Phase 16 — @rovixjs/jobs core", () => {
  it("supports functional job definition, Standard Schema validation, and execution", async () => {
    const store = new MemoryQueueStore();
    const jobs = createJobManager({ store });

    const emailSchema: StandardSchemaV1<unknown, { to: string; subject: string }> = {
      "~standard": {
        validate(value) {
          if (
            typeof value === "object" &&
            value !== null &&
            typeof (value as { to?: unknown }).to === "string" &&
            typeof (value as { subject?: unknown }).subject === "string"
          ) {
            return {
              value: {
                subject: (value as { subject: string }).subject,
                to: (value as { to: string }).to,
              },
            };
          }
          return { issues: [{ message: "to and subject strings are required" }] };
        },
        vendor: "test-schema",
        version: 1,
      },
    };

    const sendEmail = defineJob({
      name: "send-email",
      schema: emailSchema,
      async handler(payload, context) {
        await context.updateProgress({ current: 1, total: 1 });
        return { deliveredTo: payload.to, jobId: context.jobId };
      },
    });

    jobs.register(sendEmail);

    await expect(jobs.enqueue("send-email", { invalid: true })).rejects.toBeInstanceOf(
      JobValidationError,
    );

    const queued = await jobs.enqueue("send-email", {
      subject: "Welcome",
      to: "user@example.com",
    });
    expect(queued.status).toBe("waiting");

    const worker = createWorker({ jobManager: jobs });
    await worker.processAvailable();

    const completed = await jobs.getJob(queued.id);
    expect(completed?.status).toBe("completed");
    expect(completed?.result).toEqual({
      deliveredTo: "user@example.com",
      jobId: queued.id,
    });
    expect(completed?.progress?.percentage).toBe(100);
    expect(completed?.completedAtMs).toBeTypeOf("number");
  });

  it("supports class-based job handlers with constructor DI via RovixJS container", async () => {
    const MAILER_TOKEN = createToken<{ send: (to: string) => Promise<string> }>("Mailer");
    const sent: string[] = [];

    class EmailJob {
      static readonly jobName = "class-email";
      static readonly inject = [MAILER_TOKEN] as const;

      readonly #mailer: { send: (to: string) => Promise<string> };

      constructor(mailer: { send: (to: string) => Promise<string> }) {
        this.#mailer = mailer;
      }

      async handle(
        payload: { readonly to: string },
        context: JobExecutionContext<{ readonly to: string }>,
      ) {
        const receipt = await this.#mailer.send(payload.to);
        await context.updateProgress(100);
        return { receipt };
      }
    }

    const mailerFeature = defineFeature({
      exports: [MAILER_TOKEN],
      global: true,
      name: "mailer",
      providers: [
        defineProvider({
          provide: MAILER_TOKEN,
          useValue: {
            send: (to: string) => {
              sent.push(to);
              return Promise.resolve(`rcpt_${to}`);
            },
          },
        }),
      ],
    });

    const app = createApplication({
      configuration: { input: {}, validate: (v) => v },
      features: [
        mailerFeature,
        createJobsFeature({
          autoStartWorker: false,
          jobs: [defineJobClass(EmailJob)],
        }),
      ],
    });

    await app.initialize();

    const jobManager = app.container.get(JOB_MANAGER_TOKEN);
    const job = await jobManager.enqueue("class-email", { to: "alice@example.com" });

    const worker = createWorker({ jobManager });
    await worker.processAvailable();

    const done = await jobManager.getJob(job.id);
    expect(done?.status).toBe("completed");
    expect(done?.result).toEqual({ receipt: "rcpt_alice@example.com" });
    expect(sent).toEqual(["alice@example.com"]);

    await app.shutdown();
  });

  it("enforces timeouts, prototype pollution sanitization, and cancellation", async () => {
    const store = new MemoryQueueStore();
    const jobs = createJobManager({ store });

    jobs.register(
      defineJob({
        name: "slow-job",
        retry: { attempts: 1 },
        timeoutMs: 30,
        async handler(_payload, context) {
          await new Promise<void>((resolve) => {
            const t = setTimeout(resolve, 200);
            context.signal.addEventListener("abort", () => {
              clearTimeout(t);
              resolve();
            });
          });
          if (context.signal.aborted) {
            throw context.signal.reason;
          }
          return "ok";
        },
      }),
    );

    jobs.register(
      defineJob({
        name: "cancellable-job",
        handler() {
          return Promise.reject(new NonRetryableError("should not run"));
        },
      }),
    );

    const maliciousPayload = JSON.parse(
      '{"ok":true,"__proto__":{"polluted":"yes"},"nested":{"constructor":{"x":1}}}',
    ) as Record<string, unknown>;
    const timedOut = await jobs.enqueue("slow-job", maliciousPayload);
    expect(Object.hasOwn(timedOut.payload, "__proto__")).toBe(false);
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();

    const toCancel = await jobs.enqueue("cancellable-job", { ok: true });
    const cancelled = await jobs.cancel(toCancel.id, "user requested");
    expect(cancelled?.status).toBe("cancelled");

    const worker = createWorker({ jobManager: jobs });
    await worker.processAvailable();

    const failedRecord = await jobs.getJob(timedOut.id);
    expect(failedRecord?.status).toBe("dead_letter");
    expect(failedRecord?.error?.code).toBe("ROVIX_JOB_TIMEOUT");
  });

  it("redacts secrets from job metadata and error logs", async () => {
    const store = new MemoryQueueStore();
    const jobs = createJobManager({ store });

    jobs.register(
      defineJob({
        name: "secret-job",
        redactFields: ["customSecret"],
        retry: { attempts: 1 },
        handler() {
          return Promise.reject(
            new Error("Failed connecting to postgres://admin:supersecret@db.internal:5432/app"),
          );
        },
      }),
    );

    const redacted = jobs.redactPayload("secret-job", {
      apiKey: "sk_live_12345",
      customSecret: "my-secret",
      safe: "visible",
    }) as Record<string, unknown>;
    expect(redacted["apiKey"]).toBe("[REDACTED]");
    expect(redacted["customSecret"]).toBe("[REDACTED]");
    expect(redacted["safe"]).toBe("visible");

    const job = await jobs.enqueue("secret-job", {});
    const worker = createWorker({ jobManager: jobs });
    await worker.processAvailable();

    const dead = await jobs.getJob(job.id);
    expect(dead?.status).toBe("dead_letter");
    expect(dead?.error?.message).not.toContain("supersecret");
    expect(dead?.error?.message).toContain("[REDACTED]");
  });
});
