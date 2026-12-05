import { join } from "node:path";

import { toCamelCase, toKebabCase, validateGeneratorName, writeGeneratedFiles } from "./common.js";

import type { GeneratedFile, GenerateOptions, GenerateResult } from "../types.js";

export async function generateFeature(options: GenerateOptions): Promise<GenerateResult> {
  validateGeneratorName(options.name, "Feature");

  const kebabName = toKebabCase(options.name);
  const camelName = toCamelCase(options.name);
  const scope = options.packageScope ?? "@rovixjs";

  const content = `import { defineFeature } from "${scope}/node";

export const ${camelName}Feature = defineFeature({
  name: "${kebabName}",
  routes(routes) {
    routes.get("/api/${kebabName}", (context) =>
      context.json({ feature: "${kebabName}", status: "ok", timestamp: Date.now() }),
    );
  },
});
`;

  const targetDir = options.directory ? options.directory : join("src", "features", kebabName);
  const filePath = join(targetDir, `${kebabName}.feature.ts`);

  const files: GeneratedFile[] = [{ content, path: filePath }];

  return writeGeneratedFiles(options.projectRoot, files, {
    dryRun: options.dryRun,
    overwrite: options.overwrite,
  });
}
