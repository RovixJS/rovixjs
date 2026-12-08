import {
  defineFeature,
  defineProvider,
  type ClassConstructor,
  type Container,
  type CoreLogger,
  type FeatureDefinition,
  type ProviderDefinition,
} from "@rovixjs/core";

import { isJobClass, type ClassJobRegistration } from "./definition.js";
import { MemoryQueueStore, MemorySchedulerStore } from "./memory-store.js";
import { createJobManager, createQueue, type JobManager } from "./queue.js";
import { createScheduler, type Scheduler } from "./scheduler.js";
import {
  JOB_MANAGER_TOKEN,
  QUEUE_MANAGER_TOKEN,
  QUEUE_STORE_TOKEN,
  SCHEDULER_STORE_TOKEN,
  SCHEDULER_TOKEN,
  WORKER_TOKEN,
} from "./tokens.js";
import { createWorker, type Worker } from "./worker.js";

import type {
  JobDefinition,
  JobEventPublisher,
  JobHandlerClass,
  JobSchedulerStore,
  JobTelemetryHooks,
  QueueStore,
  RetryPolicyInput,
} from "./contracts.js";

export interface JobsFeatureOptions {
  readonly autoStartScheduler?: boolean | undefined;
  readonly autoStartWorker?: boolean | undefined;
  readonly clock?: (() => number) | undefined;
  readonly concurrency?: number | undefined;
  readonly defaultQueue?: string | undefined;
  readonly dependencies?: readonly FeatureDefinition[] | undefined;
  readonly enableScheduler?: boolean | undefined;
  readonly enableWorker?: boolean | undefined;
  readonly eventPublisher?: JobEventPublisher | undefined;
  readonly featureName?: string | undefined;
  readonly jobs?:
    | readonly (
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        | JobDefinition<any, any>
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        | JobHandlerClass<any, any>
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        | ClassJobRegistration<any, any>
      )[]
    | undefined;
  readonly leaseDurationMs?: number | undefined;
  readonly logger?: CoreLogger | undefined;
  readonly providers?: readonly (ClassConstructor | ProviderDefinition)[] | undefined;
  readonly retry?: RetryPolicyInput | undefined;
  readonly schedulerId?: string | undefined;
  readonly schedulerStore?: JobSchedulerStore | undefined;
  readonly shutdownTimeoutMs?: number | undefined;
  readonly store?: QueueStore | undefined;
  readonly telemetry?: JobTelemetryHooks | undefined;
  readonly workerId?: string | undefined;
}

/**
 * Registers background jobs, queue management, optional worker runtime, and optional scheduler
 * into a RovixJS application with full DI and reverse-order graceful shutdown.
 */
export function createJobsFeature(options: JobsFeatureOptions = {}): FeatureDefinition {
  const queueName = options.defaultQueue ?? "default";
  const store = options.store ?? new MemoryQueueStore();
  const schedulerStore = options.schedulerStore ?? new MemorySchedulerStore();

  const queue = createQueue({
    clock: options.clock,
    eventPublisher: options.eventPublisher,
    name: queueName,
    retry: options.retry,
    store,
    telemetry: options.telemetry,
  });

  const jobClasses: JobHandlerClass[] = [];
  if (options.jobs !== undefined) {
    for (const item of options.jobs) {
      if (isJobClass(item)) {
        jobClasses.push(item);
      } else if ("handlerClass" in item) {
        jobClasses.push(item.handlerClass);
      }
    }
  }

  let featureContainer: Container | undefined;
  let activeWorker: Worker | undefined;
  let activeScheduler: Scheduler | undefined;

  return defineFeature({
    ...(options.dependencies !== undefined ? { dependencies: options.dependencies } : {}),
    dispose: async (_container, signal) => {
      await activeScheduler?.stop();
      await activeWorker?.stop(signal);
      await schedulerStore.dispose?.();
      await store.dispose?.();
    },
    exports: [
      QUEUE_STORE_TOKEN,
      QUEUE_MANAGER_TOKEN,
      JOB_MANAGER_TOKEN,
      WORKER_TOKEN,
      SCHEDULER_STORE_TOKEN,
      SCHEDULER_TOKEN,
    ],
    global: true,
    initialize: (container) => {
      featureContainer = container;
      const manager = container.get(JOB_MANAGER_TOKEN);
      if (options.jobs !== undefined) {
        for (const item of options.jobs) {
          manager.register(item as JobDefinition);
        }
      }
      activeWorker = container.get(WORKER_TOKEN);
      activeScheduler = container.get(SCHEDULER_TOKEN);
      if (options.enableWorker !== false && options.autoStartWorker === true) {
        activeWorker.start();
      }
      if (options.enableScheduler === true && options.autoStartScheduler === true) {
        activeScheduler.start();
      }
    },
    name: options.featureName ?? "jobs",
    providers: [
      defineProvider({
        provide: QUEUE_STORE_TOKEN,
        useValue: store,
      }),
      defineProvider({
        provide: QUEUE_MANAGER_TOKEN,
        useValue: queue,
      }),
      defineProvider({
        factory: () =>
          createJobManager({
            clock: options.clock,
            container: () => featureContainer,
            defaultQueue: queueName,
            eventPublisher: options.eventPublisher,
            queue,
            retry: options.retry,
            store,
            telemetry: options.telemetry,
          }),
        provide: JOB_MANAGER_TOKEN,
        scope: "singleton",
      }),
      defineProvider({
        provide: SCHEDULER_STORE_TOKEN,
        useValue: schedulerStore,
      }),
      defineProvider({
        factory: (manager: JobManager) => {
          const worker = createWorker({
            clock: options.clock,
            concurrency: options.concurrency,
            jobManager: manager,
            leaseDurationMs: options.leaseDurationMs,
            logger: options.logger,
            queue,
            shutdownTimeoutMs: options.shutdownTimeoutMs,
            telemetry: options.telemetry,
            workerId: options.workerId,
          });
          activeWorker = worker;
          return worker;
        },
        inject: [JOB_MANAGER_TOKEN],
        provide: WORKER_TOKEN,
        scope: "singleton",
      }),
      defineProvider({
        factory: () => {
          const scheduler = createScheduler({
            clock: options.clock,
            logger: options.logger,
            queue,
            schedulerId: options.schedulerId,
            store: schedulerStore,
            telemetry: options.telemetry,
          });
          activeScheduler = scheduler;
          return scheduler;
        },
        provide: SCHEDULER_TOKEN,
        scope: "singleton",
      }),
      ...jobClasses,
      ...(options.providers ?? []),
    ],
  });
}
