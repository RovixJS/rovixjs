import { join } from "node:path";

import { toKebabCase, toPascalCase, validateGeneratorName, writeGeneratedFiles } from "./common.js";

import type { GeneratedFile, GenerateOptions, GenerateResult } from "../types.js";

export async function generateMiddleware(options: GenerateOptions): Promise<GenerateResult> {
  validateGeneratorName(options.name, "Middleware");

  const kebabName = toKebabCase(options.name);
  const pascalName = toPascalCase(options.name);
  const scope = options.packageScope ?? "@rovixjs";
  const style = options.style ?? "functional";

  let content: string;

  if (style === "functional") {
    content = `import type { HttpMiddleware, HttpResponse } from "${scope}/http";
import type { NodeHttpRequest } from "${scope}/node";
import type { RouteContext } from "${scope}/router";

export function create${pascalName}Middleware(): HttpMiddleware<
  RouteContext<NodeHttpRequest>,
  HttpResponse
> {
  return async (context, next) => {
    // Pre-handler logic
    const start = Date.now();

    const response = await next();

    // Post-handler logic
    const duration = Date.now() - start;
    void duration;

    return response;
  };
}
`;
  } else {
    content = `import type { HttpMiddleware, HttpResponse } from "${scope}/http";
import type { NodeHttpRequest } from "${scope}/node";
import type { RouteContext } from "${scope}/router";

export class ${pascalName}Middleware {
  readonly handle: HttpMiddleware<RouteContext<NodeHttpRequest>, HttpResponse> = async (
    context,
    next,
  ) => {
    // Pre-handler logic
    const start = Date.now();

    const response = await next();

    // Post-handler logic
    const duration = Date.now() - start;
    void duration;

    return response;
  };
}
`;
  }

  const targetDir = options.directory ? options.directory : join("src", "middleware");
  const filePath = join(targetDir, `${kebabName}.middleware.ts`);

  const files: GeneratedFile[] = [{ content, path: filePath }];

  return writeGeneratedFiles(options.projectRoot, files, {
    dryRun: options.dryRun,
    overwrite: options.overwrite,
  });
}
