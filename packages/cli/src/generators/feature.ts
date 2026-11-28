import { join } from "node:path";

import {
  toCamelCase,
  toKebabCase,
  toPascalCase,
  validateGeneratorName,
  writeGeneratedFiles,
} from "./common.js";

import type { GeneratedFile, GenerateOptions, GenerateResult } from "../types.js";

export async function generateFeature(options: GenerateOptions): Promise<GenerateResult> {
  validateGeneratorName(options.name, "Feature");

  const kebabName = toKebabCase(options.name);
  const camelName = toCamelCase(options.name);
  const pascalName = toPascalCase(options.name);
  const scope = options.packageScope ?? "@rovixjs";

  const content = `import { defineFeature } from "${scope}/core";
import type { HttpResponse } from "${scope}/http";
import type { NodeHttpRequest } from "${scope}/node";
import type { RouteRegistry } from "${scope}/router";

export const ${camelName}Feature = defineFeature({
  name: "${kebabName}",
});

export function register${pascalName}Routes(routes: RouteRegistry<NodeHttpRequest>): void {
  routes.get("/api/${kebabName}", async (): Promise<HttpResponse> => {
    return {
      body: JSON.stringify({ feature: "${kebabName}", status: "ok", timestamp: Date.now() }),
      headers: { "content-type": "application/json" },
      statusCode: 200,
    };
  });
}
`;

  const targetDir = options.directory ? options.directory : join("src", "features", kebabName);
  const filePath = join(targetDir, `${kebabName}.feature.ts`);

  const files: GeneratedFile[] = [{ content, path: filePath }];

  return writeGeneratedFiles(options.projectRoot, files, {
    dryRun: options.dryRun,
    overwrite: options.overwrite,
  });
}
