import { join } from "node:path";

import { toKebabCase, toPascalCase, validateGeneratorName, writeGeneratedFiles } from "./common.js";

import type { GeneratedFile, GenerateOptions, GenerateResult } from "../types.js";

export async function generateQueue(options: GenerateOptions): Promise<GenerateResult> {
  validateGeneratorName(options.name, "Queue");

  const kebabName = toKebabCase(options.name);
  const pascalName = toPascalCase(options.name);
  const scope = options.packageScope ?? "@rovixjs";
  const style = options.style ?? "functional";

  let content: string;

  if (style === "functional") {
    content = `import {
  createQueue,
  MemoryQueueStore,
  type QueueManager,
  type QueueStore,
} from "${scope}/jobs";

export function create${pascalName}Queue(store: QueueStore = new MemoryQueueStore()): QueueManager {
  return createQueue({
    name: "${kebabName}",
    retry: {
      attempts: 5,
      backoff: "exponential",
      initialDelayMs: 1000,
      maxDelayMs: 60_000,
    },
    store,
  });
}
`;
  } else {
    content = `import {
  createQueue,
  QUEUE_STORE_TOKEN,
  type QueueManager,
  type QueueStats,
  type QueueStore,
} from "${scope}/jobs";

export class ${pascalName}QueueService {
  static readonly inject = [QUEUE_STORE_TOKEN] as const;

  readonly queue: QueueManager;

  constructor(store: QueueStore) {
    this.queue = createQueue({
      name: "${kebabName}",
      retry: {
        attempts: 5,
        backoff: "exponential",
        initialDelayMs: 1000,
        maxDelayMs: 60_000,
      },
      store,
    });
  }

  async stats(): Promise<QueueStats> {
    return this.queue.getStats();
  }
}
`;
  }

  const targetDir = options.directory ? options.directory : join("src", "jobs");
  const filePath = join(targetDir, `${kebabName}.queue.ts`);

  const files: GeneratedFile[] = [{ content, path: filePath }];

  return writeGeneratedFiles(options.projectRoot, files, {
    dryRun: options.dryRun,
    overwrite: options.overwrite,
  });
}
