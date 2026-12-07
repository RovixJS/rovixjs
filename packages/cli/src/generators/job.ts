import { join } from "node:path";

import { toKebabCase, toPascalCase, validateGeneratorName, writeGeneratedFiles } from "./common.js";

import type { GeneratedFile, GenerateOptions, GenerateResult } from "../types.js";

export async function generateJob(options: GenerateOptions): Promise<GenerateResult> {
  validateGeneratorName(options.name, "Job");

  const kebabName = toKebabCase(options.name);
  const pascalName = toPascalCase(options.name);
  const scope = options.packageScope ?? "@rovixjs";
  const style = options.style ?? "functional";

  let content: string;

  if (style === "functional") {
    content = `import { defineJob, type JobDefinition, type JobExecutionContext } from "${scope}/jobs";

export interface ${pascalName}Payload {
  readonly id: string;
}

export interface ${pascalName}Result {
  readonly completed: boolean;
}

export const ${kebabName.replace(/-([a-z])/g, (_m, c: string) => c.toUpperCase())}Job: JobDefinition<
  ${pascalName}Payload,
  ${pascalName}Result
> = defineJob({
  name: "${kebabName}",
  async handler(
    payload: ${pascalName}Payload,
    context: JobExecutionContext<${pascalName}Payload>,
  ): Promise<${pascalName}Result> {
    await context.updateProgress({ current: 1, total: 1 });
    void payload;
    return { completed: true };
  },
});
`;
  } else {
    content = `import type { JobExecutionContext, JobHandlerInstance } from "${scope}/jobs";

export interface ${pascalName}Payload {
  readonly id: string;
}

export interface ${pascalName}Result {
  readonly completed: boolean;
}

export class ${pascalName}Job implements JobHandlerInstance<${pascalName}Payload, ${pascalName}Result> {
  static readonly jobName = "${kebabName}";
  static readonly inject = [] as const;

  async handle(
    payload: ${pascalName}Payload,
    context: JobExecutionContext<${pascalName}Payload>,
  ): Promise<${pascalName}Result> {
    await context.updateProgress({ current: 1, total: 1 });
    void payload;
    return { completed: true };
  }
}
`;
  }

  const targetDir = options.directory ? options.directory : join("src", "jobs");
  const filePath = join(targetDir, `${kebabName}.job.ts`);

  const files: GeneratedFile[] = [{ content, path: filePath }];

  return writeGeneratedFiles(options.projectRoot, files, {
    dryRun: options.dryRun,
    overwrite: options.overwrite,
  });
}
