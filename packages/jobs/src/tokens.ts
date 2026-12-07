import { createToken, type Token } from "@rovixjs/core";

import type { JobEventPublisher, JobSchedulerStore, QueueStore } from "./contracts.js";
import type { JobManager, QueueManager } from "./queue.js";
import type { Scheduler } from "./scheduler.js";
import type { Worker } from "./worker.js";

export const QUEUE_STORE_TOKEN: Token<QueueStore> = createToken<QueueStore>("QueueStore");
export const QUEUE_MANAGER_TOKEN: Token<QueueManager> = createToken<QueueManager>("QueueManager");
export const JOB_MANAGER_TOKEN: Token<JobManager> = createToken<JobManager>("JobManager");
export const WORKER_TOKEN: Token<Worker> = createToken<Worker>("JobsWorker");
export const SCHEDULER_STORE_TOKEN: Token<JobSchedulerStore> =
  createToken<JobSchedulerStore>("JobSchedulerStore");
export const SCHEDULER_TOKEN: Token<Scheduler> = createToken<Scheduler>("JobsScheduler");
export const JOB_EVENT_PUBLISHER_TOKEN: Token<JobEventPublisher> =
  createToken<JobEventPublisher>("JobEventPublisher");

const queueTokenCache = new Map<string, Token<QueueManager>>();
const jobManagerTokenCache = new Map<string, Token<JobManager>>();

export function getQueueToken(name = "default"): Token<QueueManager> {
  let token = queueTokenCache.get(name);
  if (token === undefined) {
    token = createToken<QueueManager>(`QueueManager:${name}`);
    queueTokenCache.set(name, token);
  }
  return token;
}

export function getJobManagerToken(name = "default"): Token<JobManager> {
  let token = jobManagerTokenCache.get(name);
  if (token === undefined) {
    token = createToken<JobManager>(`JobManager:${name}`);
    jobManagerTokenCache.set(name, token);
  }
  return token;
}
