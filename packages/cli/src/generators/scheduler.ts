import { join } from "node:path";

import { toKebabCase, toPascalCase, validateGeneratorName, writeGeneratedFiles } from "./common.js";

import type { GeneratedFile, GenerateOptions, GenerateResult } from "../types.js";

export async function generateScheduler(options: GenerateOptions): Promise<GenerateResult> {
  validateGeneratorName(options.name, "Scheduler");

  const kebabName = toKebabCase(options.name);
  const pascalName = toPascalCase(options.name);
  const scope = options.packageScope ?? "@rovixjs";
  const style = options.style ?? "functional";

  let content: string;

  if (style === "functional") {
    content = `import {
  createScheduler,
  type JobSchedulerStore,
  type QueueManager,
  type Scheduler,
} from "${scope}/jobs";

export async function create${pascalName}Scheduler(
  queue: QueueManager,
  store?: JobSchedulerStore,
): Promise<Scheduler> {
  const scheduler = createScheduler({
    queue,
    schedulerId: "${kebabName}-scheduler",
    store,
  });

  await scheduler.schedule({
    cron: "0 * * * *",
    job: "${kebabName}",
    name: "${kebabName}-hourly",
    timezone: "UTC",
  });

  return scheduler;
}
`;
  } else {
    content = `import {
  createScheduler,
  QUEUE_MANAGER_TOKEN,
  SCHEDULER_STORE_TOKEN,
  type JobSchedulerStore,
  type QueueManager,
  type Scheduler,
} from "${scope}/jobs";

export class ${pascalName}SchedulerService {
  static readonly inject = [QUEUE_MANAGER_TOKEN, SCHEDULER_STORE_TOKEN] as const;

  readonly scheduler: Scheduler;

  constructor(queue: QueueManager, store: JobSchedulerStore) {
    this.scheduler = createScheduler({
      queue,
      schedulerId: "${kebabName}-scheduler",
      store,
    });
  }

  async registerDefaults(): Promise<void> {
    await this.scheduler.schedule({
      cron: "0 * * * *",
      job: "${kebabName}",
      name: "${kebabName}-hourly",
      timezone: "UTC",
    });
  }

  start(): void {
    this.scheduler.start();
  }

  async stop(): Promise<void> {
    await this.scheduler.stop();
  }
}
`;
  }

  const targetDir = options.directory ? options.directory : join("src", "jobs");
  const filePath = join(targetDir, `${kebabName}.scheduler.ts`);

  const files: GeneratedFile[] = [{ content, path: filePath }];

  return writeGeneratedFiles(options.projectRoot, files, {
    dryRun: options.dryRun,
    overwrite: options.overwrite,
  });
}
