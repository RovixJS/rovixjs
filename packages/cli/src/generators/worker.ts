import { join } from "node:path";

import {
  toCamelCase,
  toKebabCase,
  toPascalCase,
  validateGeneratorName,
  writeGeneratedFiles,
} from "./common.js";

import type { GeneratedFile, GenerateOptions, GenerateResult } from "../types.js";

export async function generateWorker(options: GenerateOptions): Promise<GenerateResult> {
  validateGeneratorName(options.name, "Worker");

  const kebabName = toKebabCase(options.name);
  const pascalName = toPascalCase(options.name);
  const camelName = toCamelCase(options.name);
  const scope = options.packageScope ?? "@rovixjs";
  const style = options.style ?? "functional";

  let content: string;

  if (style === "functional") {
    content = `import {
  createWorker,
  type JobManager,
  type Worker,
} from "${scope}/jobs";

export function create${pascalName}Worker(jobManager: JobManager): Worker {
  return createWorker({
    concurrency: 5,
    jobManager,
    workerId: "${kebabName}-worker",
  });
}
`;
  } else {
    content = `import {
  createWorker,
  JOB_MANAGER_TOKEN,
  type JobManager,
  type Worker,
  type WorkerHealthStatus,
} from "${scope}/jobs";

export class ${pascalName}WorkerService {
  static readonly inject = [JOB_MANAGER_TOKEN] as const;

  readonly #worker: Worker;

  constructor(jobManager: JobManager) {
    this.#worker = createWorker({
      concurrency: 5,
      jobManager,
      workerId: "${kebabName}-worker",
    });
  }

  get worker(): Worker {
    return this.#worker;
  }

  start(): void {
    this.#worker.start();
  }

  async stop(): Promise<void> {
    await this.#worker.stop();
  }

  getStatus(): WorkerHealthStatus {
    return this.#worker.getStatus();
  }
}

export const ${camelName}WorkerId = "${kebabName}-worker";
`;
  }

  const targetDir = options.directory ? options.directory : join("src", "jobs");
  const filePath = join(targetDir, `${kebabName}.worker.ts`);

  const files: GeneratedFile[] = [{ content, path: filePath }];

  return writeGeneratedFiles(options.projectRoot, files, {
    dryRun: options.dryRun,
    overwrite: options.overwrite,
  });
}
