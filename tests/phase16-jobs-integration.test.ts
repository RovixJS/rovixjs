import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

import { runCli } from "@rovixjs/cli";
import { createInMemoryRedisServer } from "@rovixjs/storage-redis";
import { createFakeClock, withTestServer } from "@rovixjs/testing";
import { describe, expect, it } from "vitest";

import { createPhase16NodeApp } from "./fixtures/phase16-jobs-integration/src/app.js";

const execFileAsync = promisify(execFile);
const FIXTURE_DIR = resolve(import.meta.dirname, "fixtures/phase16-jobs-integration");
const WORKSPACE_ROOT = resolve(import.meta.dirname, "..");

async function runPhase16Scenario(style: "class" | "functional") {
  const clock = createFakeClock(Date.UTC(2026, 8, 15, 8, 59, 0));
  const sharedRedis = createInMemoryRedisServer({ clock: () => clock.now() });
  const digestCalls: string[] = [];

  const nodeA = createPhase16NodeApp({
    autoStartWorker: true,
    clock: () => clock.now(),
    concurrency: 2,
    instanceId: "instance-a",
    onDigest: () => digestCalls.push("a"),
    redisClient: sharedRedis.createClient(),
    stepDelayMs: 25,
    style,
  });

  const nodeB = createPhase16NodeApp({
    autoStartWorker: true,
    clock: () => clock.now(),
    concurrency: 2,
    instanceId: "instance-b",
    onDigest: () => digestCalls.push("b"),
    redisClient: sharedRedis.createClient(),
    stepDelayMs: 25,
    style,
  });

  await withTestServer(nodeA.app, async ({ baseUrl: baseUrlA, client: httpA }) => {
    await withTestServer(nodeB.app, async ({ client: httpB }) => {
      // 1. Enqueue report on Instance A
      const traceparent = "00-5bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01";
      const createRes = await httpA.post("/api/reports", {
        headers: { traceparent, "x-user-id": "usr_alice" },
        json: { format: "pdf", reportType: "quarterly", steps: 3 },
      });
      expect(createRes.statusCode).toBe(202);
      const { jobId } = createRes.json<{ jobId: string }>();

      // 2. Authorization check: Bob cannot view or stream Alice's job
      const bobStatus = await httpB.get(`/api/jobs/${jobId}`, {
        headers: { "x-user-id": "usr_bob" },
      });
      expect(bobStatus.statusCode).toBe(403);

      const bobStream = await fetch(`${baseUrlA}/api/jobs/${jobId}/stream`, {
        headers: { "x-user-id": "usr_bob" },
      });
      expect(bobStream.status).toBe(403);

      // 3. Alice opens real SSE stream for job progress & completion
      const sseResponse = await fetch(`${baseUrlA}/api/jobs/${jobId}/stream`, {
        headers: { "x-user-id": "usr_alice" },
      });
      expect(sseResponse.status).toBe(200);
      expect(sseResponse.headers.get("content-type")).toBe("text/event-stream; charset=utf-8");

      if (sseResponse.body === null) {
        throw new Error("Expected SSE response body");
      }
      const reader = sseResponse.body.getReader() as ReadableStreamDefaultReader<Uint8Array>;
      const decoder = new TextDecoder();
      let sseBuffer = "";
      while (!sseBuffer.includes("event: job.completed")) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        sseBuffer += decoder.decode(value, { stream: true });
      }
      await reader.cancel().catch(() => {});

      expect(sseBuffer).toContain("event: job.completed");
      expect(sseBuffer).toContain(`/downloads/${jobId}.pdf`);

      // 4. Query completed job status from Instance B via shared Redis
      const aliceStatus = await httpB.get(`/api/jobs/${jobId}`, {
        headers: { "x-user-id": "usr_alice" },
      });
      expect(aliceStatus.statusCode).toBe(200);
      expect(
        aliceStatus.json<{ status: string; progress?: { percentage: number } }>(),
      ).toMatchObject({
        progress: { percentage: 100 },
        status: "completed",
      });

      // 5. Failed job retries and eventually succeeds
      const flakyRes = await httpA.post("/api/jobs/flaky", { json: { failUntilAttempt: 2 } });
      expect(flakyRes.statusCode).toBe(202);
      const flakyId = flakyRes.json<{ jobId: string }>().jobId;

      // 6. NonRetryableError moves directly to Dead-Letter Queue
      const fatalRes = await httpA.post("/api/jobs/fatal", {
        json: { reason: "bad-template-id" },
      });
      expect(fatalRes.statusCode).toBe(202);
      const fatalId = fatalRes.json<{ jobId: string }>().jobId;

      for (let i = 0; i < 40; i += 1) {
        clock.advanceBy(25);
        await new Promise((resolve) => setTimeout(resolve, 20));
        const [flakyCheck, dlqCheck] = await Promise.all([
          nodeB.jobManager.getJob(flakyId),
          httpB.get("/api/dlq"),
        ]);
        const dlqReady = dlqCheck
          .json<{ items: { id: string }[] }>()
          .items.some((item) => item.id === fatalId);
        if (flakyCheck?.status === "completed" && dlqReady) {
          break;
        }
      }

      const flakyFinal = await nodeB.jobManager.getJob(flakyId);
      expect(flakyFinal?.status).toBe("completed");
      expect(flakyFinal?.attempts).toBe(2);

      const dlqRes = await httpB.get("/api/dlq");
      expect(dlqRes.statusCode).toBe(200);
      const dlqItems = dlqRes.json<{ items: { id: string }[] }>().items;
      expect(dlqItems.some((item) => item.id === fatalId)).toBe(true);

      // 7. Distributed cron scheduler across Instance A & Instance B executes once per slot
      const nowTick = Date.UTC(2026, 8, 15, 9, 0, 0);
      await nodeA.scheduler.schedule({
        cron: "0 9 * * *",
        job: "daily-digest",
        name: "morning-digest",
        payload: { period: "daily" },
        timezone: "UTC",
      });
      await nodeB.scheduler.schedule({
        cron: "0 9 * * *",
        job: "daily-digest",
        name: "morning-digest",
        payload: { period: "daily" },
        timezone: "UTC",
      });

      const [tA, tB] = await Promise.all([
        nodeA.scheduler.tick(nowTick),
        nodeB.scheduler.tick(nowTick),
      ]);
      expect(tA + tB).toBe(1);

      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(digestCalls).toHaveLength(1);

      // 8. Prometheus metrics & health checks
      const metricsRes = await httpA.get("/metrics");
      expect(metricsRes.statusCode).toBe(200);
      const metricsText = metricsRes.text();
      expect(metricsText).toContain("rovix_jobs_enqueued_count");
      expect(metricsText).toContain("rovix_jobs_completed_count");
      expect(metricsText).toContain("rovix_jobs_dead_letter_count");
      expect(metricsText).toContain("rovix_scheduler_execution_count");

      const liveRes = await httpA.get("/health/live");
      expect(liveRes.statusCode).toBe(200);
      const readyRes = await httpA.get("/health/ready");
      expect(readyRes.statusCode).toBe(200);
      expect(readyRes.json<{ ready: boolean }>()).toMatchObject({ ready: true });
    });
  });

  // Verify clean graceful shutdown on both nodes
  expect(nodeA.app.state).toBe("stopped");
  expect(nodeB.app.state).toBe("stopped");
}

describe("Phase 16 — Multi-Instance Jobs, Scheduler & Streaming Integration", () => {
  it(
    "runs end-to-end distributed jobs, retries, DLQ, scheduler, and SSE in functional style",
    { timeout: 20_000 },
    async () => {
      await runPhase16Scenario("functional");
    },
  );

  it(
    "runs end-to-end distributed jobs, retries, DLQ, scheduler, and SSE in class-based DI style",
    { timeout: 20_000 },
    async () => {
      await runPhase16Scenario("class");
    },
  );

  it("generates job, worker, queue, and scheduler modules via CLI and passes strict tsc", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "rovix-p16-cli-"));
    try {
      await writeFile(
        join(tempDir, "package.json"),
        JSON.stringify({
          dependencies: { "@rovixjs/core": "^0.1.2", "@rovixjs/jobs": "^0.1.2" },
          name: "rovix-p16-cli-test",
          type: "module",
        }),
        "utf8",
      );
      const scopeDir = join(tempDir, "node_modules", "@rovixjs");
      await mkdir(scopeDir, { recursive: true });
      for (const pkg of ["core", "jobs"]) {
        await symlink(join(WORKSPACE_ROOT, "packages", pkg), join(scopeDir, pkg), "junction");
      }

      for (const style of ["functional", "class"] as const) {
        const dir = join("src", style);
        expect(
          await runCli([
            "generate",
            "job",
            "invoice-pdf",
            "--style",
            style,
            "--directory",
            dir,
            "--cwd",
            tempDir,
          ]),
        ).toBe(0);
        expect(
          await runCli([
            "generate",
            "worker",
            "invoice-pdf",
            "--style",
            style,
            "--directory",
            dir,
            "--cwd",
            tempDir,
          ]),
        ).toBe(0);
        expect(
          await runCli([
            "generate",
            "queue",
            "invoice-pdf",
            "--style",
            style,
            "--directory",
            dir,
            "--cwd",
            tempDir,
          ]),
        ).toBe(0);
        expect(
          await runCli([
            "generate",
            "scheduler",
            "invoice-pdf",
            "--style",
            style,
            "--directory",
            dir,
            "--cwd",
            tempDir,
          ]),
        ).toBe(0);
      }

      await writeFile(
        join(tempDir, "tsconfig.json"),
        JSON.stringify({
          compilerOptions: {
            erasableSyntaxOnly: true,
            exactOptionalPropertyTypes: true,
            module: "NodeNext",
            moduleResolution: "NodeNext",
            noImplicitAny: true,
            noUncheckedIndexedAccess: true,
            noUnusedLocals: true,
            noUnusedParameters: true,
            skipLibCheck: true,
            strict: true,
            target: "ES2022",
            typeRoots: [join(WORKSPACE_ROOT, "node_modules", "@types")],
            types: ["node"],
            verbatimModuleSyntax: true,
          },
          include: ["src/**/*.ts"],
        }),
        "utf8",
      );

      const tscBin = join(WORKSPACE_ROOT, "node_modules", "typescript", "bin", "tsc");
      await execFileAsync(
        process.execPath,
        [tscBin, "-p", join(tempDir, "tsconfig.json"), "--noEmit"],
        {
          cwd: tempDir,
        },
      );
    } finally {
      await rm(tempDir, { force: true, recursive: true });
    }
  });

  it("compiles the isolated phase16-jobs-integration fixture with strict NodeNext tsc", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "rovix-p16-fixture-"));
    try {
      await cp(FIXTURE_DIR, tempDir, { recursive: true });
      const scopeDir = join(tempDir, "node_modules", "@rovixjs");
      await mkdir(scopeDir, { recursive: true });

      for (const pkg of [
        "cache",
        "core",
        "http",
        "jobs",
        "logger-pino",
        "node",
        "observability",
        "router",
        "security",
        "storage-redis",
        "stream",
        "testing",
        "validation",
      ]) {
        await symlink(join(WORKSPACE_ROOT, "packages", pkg), join(scopeDir, pkg), "junction");
      }

      const rootNodeModules = join(WORKSPACE_ROOT, "node_modules");
      await mkdir(join(tempDir, "node_modules", "@types"), { recursive: true });
      await symlink(
        join(rootNodeModules, "@types", "node"),
        join(tempDir, "node_modules", "@types", "node"),
        "junction",
      );
      await symlink(
        join(rootNodeModules, "pino"),
        join(tempDir, "node_modules", "pino"),
        "junction",
      );

      const tscBin = join(WORKSPACE_ROOT, "node_modules", "typescript", "bin", "tsc");
      await execFileAsync(
        process.execPath,
        [tscBin, "-p", join(tempDir, "tsconfig.json"), "--noEmit"],
        {
          cwd: tempDir,
        },
      );
    } finally {
      await rm(tempDir, { force: true, recursive: true });
    }
  });
});
