import { createToken, defineProvider } from "@rovixjs/core";
import { ForbiddenError, NotFoundError, UnauthorizedError, type HttpResponse } from "@rovixjs/http";
import {
  JOB_MANAGER_TOKEN,
  NonRetryableError,
  QUEUE_MANAGER_TOKEN,
  SCHEDULER_TOKEN,
  WORKER_TOKEN,
  createJobsFeature,
  defineJob,
  type JobExecutionContext,
  type JobManager,
  type JobRecord,
  type QueueManager,
  type Scheduler,
  type Worker,
} from "@rovixjs/jobs";
import { createLogger, requestLogger } from "@rovixjs/logger-pino";
import {
  createApp,
  defineFeature,
  type NodeHttpApplication,
  type NodeHttpRequest,
  type RouteContext,
} from "@rovixjs/node";
import {
  InMemorySpanExporter,
  createHealthRegistry,
  createJobTelemetryHooks,
  createLivenessHandler,
  createObservabilityFeature,
  createObservabilityManager,
  createPrometheusMetricsHandler,
  createReadinessHandler,
  createStreamTelemetryHooks,
  createWorkloadMetrics,
  type HealthCheckRegistry,
  type ObservabilityManager,
  type WorkloadMetrics,
} from "@rovixjs/observability";
import {
  RedisQueueStore,
  RedisSchedulerStore,
  createRedisClient,
  type RedisCommandClient,
  type RedisManager,
} from "@rovixjs/storage-redis";
import {
  EVENT_STREAM_TOKEN,
  MemoryEventReplayStore,
  createEventStream,
  createJobEventBridge,
  createJobStreamHandler,
  createStreamFeature,
  type EventStream,
} from "@rovixjs/stream";

export interface ReportPayload {
  readonly format: "csv" | "pdf";
  readonly reportType: string;
  readonly steps?: number | undefined;
}

export interface ReportResult {
  readonly generatedBy: string;
  readonly rows: number;
  readonly url: string;
}

export interface FlakyPayload {
  readonly failUntilAttempt: number;
}

export interface DigestPayload {
  readonly period: string;
}

export interface ReportGeneratorDeps {
  readonly instanceId: string;
  readonly onDigest?: ((payload: DigestPayload) => void) | undefined;
  readonly stepDelayMs: number;
}

export const REPORT_DEPS_TOKEN = createToken<ReportGeneratorDeps>("ReportGeneratorDeps");

export class GenerateReportJob {
  static readonly jobName = "generate-report";
  static readonly inject = [REPORT_DEPS_TOKEN] as const;

  readonly #deps: ReportGeneratorDeps;

  constructor(deps: ReportGeneratorDeps) {
    this.#deps = deps;
  }

  async handle(
    payload: ReportPayload,
    context: JobExecutionContext<ReportPayload>,
  ): Promise<ReportResult> {
    const steps = payload.steps ?? 3;
    for (let i = 1; i <= steps; i += 1) {
      if (context.isCancelled()) {
        throw new NonRetryableError("Report cancelled by user");
      }
      await context.updateProgress({
        current: i,
        message: `Processing step ${String(i)} of ${String(steps)}`,
        stage: i === steps ? "finalizing" : "aggregating",
        total: steps,
      });
      if (this.#deps.stepDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, this.#deps.stepDelayMs));
      }
    }

    return {
      generatedBy: this.#deps.instanceId,
      rows: steps * 100,
      url: `/downloads/${context.jobId}.${payload.format}`,
    };
  }
}

export class ReportsController {
  static readonly inject = [JOB_MANAGER_TOKEN, EVENT_STREAM_TOKEN] as const;

  readonly #jobs: JobManager;
  readonly #stream: EventStream;

  constructor(jobs: JobManager, stream: EventStream) {
    this.#jobs = jobs;
    this.#stream = stream;
  }

  async createReport(ctx: RouteContext<NodeHttpRequest>): Promise<HttpResponse> {
    const userId = extractUserId(ctx);
    const body = await ctx.readJson<ReportPayload>();
    const traceparent = ctx.getHeader("traceparent");
    const job = await this.#jobs.enqueue("generate-report", body, {
      ownerId: userId,
      ...(traceparent !== undefined ? { traceparent } : {}),
    });
    return ctx.json({ jobId: job.id, status: job.status }, 202);
  }

  async getJobStatus(ctx: RouteContext<NodeHttpRequest>): Promise<HttpResponse> {
    const userId = extractUserId(ctx);
    const jobId = ctx.getParam("id") ?? "";
    const job = await this.#jobs.getJob(jobId);
    if (job === undefined) {
      throw new NotFoundError(`Job "${jobId}" not found.`);
    }
    if (job.ownerId !== undefined && job.ownerId !== userId) {
      throw new ForbiddenError("Not authorized to inspect this job.");
    }
    return ctx.json(job);
  }

  async streamJobEvents(ctx: RouteContext<NodeHttpRequest>): Promise<HttpResponse> {
    const handler = createJobStreamHandler<RouteContext<NodeHttpRequest>>({
      authorize: (reqCtx, job) => {
        const userId = extractUserId(reqCtx);
        return job.ownerId === undefined || job.ownerId === userId;
      },
      getJob: (jobId) => this.#jobs.getJob(jobId),
      heartbeatIntervalMs: 5_000,
      pollIntervalMs: 30,
      stream: this.#stream,
    });
    return handler(ctx);
  }
}

function extractUserId(ctx: RouteContext<NodeHttpRequest>): string {
  const header = ctx.getHeader("x-user-id");
  if (header === undefined || header.trim().length === 0) {
    throw new UnauthorizedError("Missing x-user-id header.");
  }
  return header.trim();
}

export interface Phase16NodeOptions {
  readonly autoStartWorker?: boolean | undefined;
  readonly clock?: (() => number) | undefined;
  readonly concurrency?: number | undefined;
  readonly instanceId: string;
  readonly keyPrefix?: string | undefined;
  readonly onDigest?: ((payload: DigestPayload) => void) | undefined;
  readonly redisClient?: RedisCommandClient | undefined;
  readonly redisUrl?: string | undefined;
  readonly stepDelayMs?: number | undefined;
  readonly style?: "class" | "functional" | undefined;
}

export interface Phase16NodeInstance {
  readonly app: NodeHttpApplication;
  readonly eventStream: EventStream;
  readonly healthRegistry: HealthCheckRegistry;
  readonly jobManager: JobManager;
  readonly observabilityManager: ObservabilityManager;
  readonly queueManager: QueueManager;
  readonly redisManager: RedisManager;
  readonly scheduler: Scheduler;
  readonly spanExporter: InMemorySpanExporter;
  readonly worker: Worker;
  readonly workloadMetrics: WorkloadMetrics;
}

export function createPhase16NodeApp(options: Phase16NodeOptions): Phase16NodeInstance {
  const clock = options.clock ?? Date.now;
  const style = options.style ?? "functional";
  const stepDelayMs = options.stepDelayMs ?? 15;
  const keyPrefix = options.keyPrefix ?? "p16:";

  const spanExporter = new InMemorySpanExporter();
  const observabilityManager = createObservabilityManager({
    serviceName: `rovix-jobs-${options.instanceId}`,
    spanExporters: [spanExporter],
  });
  const workloadMetrics = createWorkloadMetrics(observabilityManager.metrics);
  const jobTelemetry = createJobTelemetryHooks(workloadMetrics, observabilityManager.tracer);
  const streamTelemetry = createStreamTelemetryHooks(workloadMetrics, "jobs");

  const logger = createLogger({
    level: "silent",
    name: `p16-${options.instanceId}`,
  });

  const redisManager = createRedisClient({
    ...(options.redisClient !== undefined ? { client: options.redisClient } : {}),
    ...(options.redisUrl !== undefined ? { url: options.redisUrl } : {}),
    keyPrefix,
    logger: logger.asCoreLogger(),
    manageClient: options.redisClient === undefined,
    name: options.instanceId,
  });

  const queueStore = new RedisQueueStore({ clock, manager: redisManager });
  const schedulerStore = new RedisSchedulerStore({ clock, manager: redisManager });

  const replayStore = new MemoryEventReplayStore({ clock, maxEvents: 500 });
  const eventStream = createEventStream({
    clock,
    heartbeatIntervalMs: 5_000,
    maxBufferSize: 128,
    maxConnections: 500,
    name: "jobs",
    replayStore,
    telemetry: streamTelemetry,
  });
  const eventBridge = createJobEventBridge(eventStream);

  const reportDeps: ReportGeneratorDeps = {
    instanceId: options.instanceId,
    onDigest: options.onDigest,
    stepDelayMs,
  };

  const generateReportFn = defineJob<ReportPayload, ReportResult>({
    name: "generate-report",
    progressThrottleMs: 0,
    async handler(payload, context) {
      const steps = payload.steps ?? 3;
      for (let i = 1; i <= steps; i += 1) {
        if (context.isCancelled()) {
          throw new NonRetryableError("Report cancelled by user");
        }
        await context.updateProgress({
          current: i,
          message: `Processing step ${String(i)} of ${String(steps)}`,
          stage: i === steps ? "finalizing" : "aggregating",
          total: steps,
        });
        if (stepDelayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, stepDelayMs));
        }
      }
      return {
        generatedBy: options.instanceId,
        rows: steps * 100,
        url: `/downloads/${context.jobId}.${payload.format}`,
      };
    },
  });

  const flakyJob = defineJob<FlakyPayload, { ok: boolean; attempt: number }>({
    name: "report.flaky",
    retry: { attempts: 3, backoff: "fixed", initialDelayMs: 5, jitter: false },
    handler(payload, context) {
      if (context.attempt < payload.failUntilAttempt) {
        return Promise.reject(new Error(`Transient error at attempt ${String(context.attempt)}`));
      }
      return Promise.resolve({ attempt: context.attempt, ok: true });
    },
  });

  const permanentFailJob = defineJob<{ reason: string }, never>({
    name: "report.fatal",
    retry: { attempts: 3, backoff: "fixed", initialDelayMs: 5 },
    handler(payload) {
      return Promise.reject(new NonRetryableError(payload.reason));
    },
  });

  const digestJob = defineJob<DigestPayload, { sentBy: string }>({
    name: "daily-digest",
    handler(payload) {
      options.onDigest?.(payload);
      return Promise.resolve({ sentBy: options.instanceId });
    },
  });

  const healthRegistry = createHealthRegistry({ defaultTimeoutMs: 500 });
  healthRegistry.register(redisManager.asHealthCheck(), { critical: true });
  healthRegistry.register(eventStream.asHealthCheck(), { critical: false });

  const jobsFeature = createJobsFeature({
    autoStartWorker: options.autoStartWorker ?? true,
    clock,
    concurrency: options.concurrency ?? 4,
    defaultQueue: "reports",
    dependencies: [],
    enableScheduler: true,
    enableWorker: true,
    eventPublisher: eventBridge,
    jobs:
      style === "class"
        ? [GenerateReportJob, flakyJob, permanentFailJob, digestJob]
        : [generateReportFn, flakyJob, permanentFailJob, digestJob],
    logger: logger.asCoreLogger(),
    providers: [
      defineProvider({
        provide: REPORT_DEPS_TOKEN,
        useValue: reportDeps,
      }),
    ],
    retry: { attempts: 3, backoff: "exponential", initialDelayMs: 10, maxDelayMs: 100 },
    schedulerId: `sched-${options.instanceId}`,
    schedulerStore,
    shutdownTimeoutMs: 2_000,
    store: queueStore,
    telemetry: jobTelemetry,
    workerId: `worker-${options.instanceId}`,
  });

  const streamFeature = createStreamFeature({ stream: eventStream });

  const obsFeature = createObservabilityFeature({
    healthRegistry,
    manager: observabilityManager,
  });

  const apiFeature = defineFeature({
    name: "reports-api",
    providers: style === "class" ? [ReportsController] : [],
    routes(routes, container) {
      const jobs = container.get(JOB_MANAGER_TOKEN);
      const stream = container.get(EVENT_STREAM_TOKEN);

      routes.get("/health/live", createLivenessHandler(healthRegistry));
      routes.get("/health/ready", createReadinessHandler(healthRegistry, { exposeDetails: true }));
      routes.get("/metrics", createPrometheusMetricsHandler(observabilityManager.metrics));

      if (style === "class") {
        routes.post("/api/reports", (ctx) => container.get(ReportsController).createReport(ctx));
        routes.get("/api/jobs/:id", (ctx) => container.get(ReportsController).getJobStatus(ctx));
        routes.get("/api/jobs/:id/stream", (ctx) =>
          container.get(ReportsController).streamJobEvents(ctx),
        );
      } else {
        routes.post("/api/reports", async (ctx) => {
          const userId = extractUserId(ctx);
          const body = await ctx.readJson<ReportPayload>();
          const traceparent = ctx.getHeader("traceparent");
          const job = await jobs.enqueue("generate-report", body, {
            ownerId: userId,
            ...(traceparent !== undefined ? { traceparent } : {}),
          });
          return ctx.json({ jobId: job.id, status: job.status }, 202);
        });

        routes.get("/api/jobs/:id", async (ctx) => {
          const userId = extractUserId(ctx);
          const jobId = ctx.getParam("id");
          const job = await jobs.getJob(jobId);
          if (job === undefined) {
            throw new NotFoundError(`Job "${jobId}" not found.`);
          }
          if (job.ownerId !== undefined && job.ownerId !== userId) {
            throw new ForbiddenError("Not authorized to inspect this job.");
          }
          return ctx.json(job);
        });

        const streamHandler = createJobStreamHandler<RouteContext<NodeHttpRequest>>({
          authorize: (reqCtx, job: JobRecord) => {
            const userId = extractUserId(reqCtx);
            return job.ownerId === undefined || job.ownerId === userId;
          },
          getJob: (jobId) => jobs.getJob(jobId),
          heartbeatIntervalMs: 5_000,
          pollIntervalMs: 30,
          stream,
        });
        routes.get("/api/jobs/:id/stream", streamHandler);
      }

      routes.post("/api/jobs/flaky", async (ctx) => {
        const body = await ctx.readJson<FlakyPayload>();
        const job = await jobs.enqueue("report.flaky", body);
        return ctx.json({ jobId: job.id }, 202);
      });

      routes.post("/api/jobs/fatal", async (ctx) => {
        const body = await ctx.readJson<{ readonly reason: string }>();
        const job = await jobs.enqueue("report.fatal", body);
        return ctx.json({ jobId: job.id }, 202);
      });

      routes.get("/api/dlq", async (ctx) => {
        const items = await jobs.listDeadLetter();
        return ctx.json({ items });
      });

      routes.post("/api/dlq/:id/retry", async (ctx) => {
        const id = ctx.getParam("id");
        const retried = await jobs.retryDeadLetter(id);
        if (retried === undefined) {
          throw new NotFoundError(`DLQ job "${id}" not found.`);
        }
        return ctx.json(retried);
      });
    },
  });

  const app = createApp({
    environment: "test",
    features: [obsFeature, streamFeature, jobsFeature, apiFeature],
    host: "127.0.0.1",
    initialize: (context) => {
      const worker = context.container.get(WORKER_TOKEN);
      const scheduler = context.container.get(SCHEDULER_TOKEN);
      healthRegistry.register(worker.asHealthCheck(), { critical: false });
      healthRegistry.register(scheduler.asHealthCheck(), { critical: false });
      context.registerResource({
        dispose: async (signal) => {
          await redisManager.close(signal);
        },
        name: "redis:manager",
      });
    },
    logger: logger.asCoreLogger(),
    middleware: [requestLogger({ logger })],
    observability: observabilityManager,
    port: 0,
    security: false,
  });

  return {
    app,
    eventStream,
    get jobManager(): JobManager {
      if (app.container === undefined) {
        throw new Error("Application container is not initialized.");
      }
      return app.container.get(JOB_MANAGER_TOKEN);
    },
    get queueManager(): QueueManager {
      if (app.container === undefined) {
        throw new Error("Application container is not initialized.");
      }
      return app.container.get(QUEUE_MANAGER_TOKEN);
    },
    get scheduler(): Scheduler {
      if (app.container === undefined) {
        throw new Error("Application container is not initialized.");
      }
      return app.container.get(SCHEDULER_TOKEN);
    },
    get worker(): Worker {
      if (app.container === undefined) {
        throw new Error("Application container is not initialized.");
      }
      return app.container.get(WORKER_TOKEN);
    },
    healthRegistry,
    observabilityManager,
    redisManager,
    spanExporter,
    workloadMetrics,
  };
}
