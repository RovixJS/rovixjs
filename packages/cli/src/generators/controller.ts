import { join } from "node:path";

import { toKebabCase, toPascalCase, validateGeneratorName, writeGeneratedFiles } from "./common.js";

import type { GeneratedFile, GenerateOptions, GenerateResult } from "../types.js";

export async function generateController(options: GenerateOptions): Promise<GenerateResult> {
  validateGeneratorName(options.name, "Controller");

  const kebabName = toKebabCase(options.name);
  const pascalName = toPascalCase(options.name);
  const scope = options.packageScope ?? "@rovixjs";
  const style = options.style ?? "class";

  let content: string;

  if (style === "class") {
    content = `import type { HttpResponse } from "${scope}/http";
import type { NodeHttpRequest } from "${scope}/node";
import type { RouteContext } from "${scope}/router";

export class ${pascalName}Controller {
  async list(context: RouteContext<NodeHttpRequest>): Promise<HttpResponse> {
    void context;
    return {
      body: JSON.stringify({ message: "List ${kebabName} items", timestamp: Date.now() }),
      headers: { "content-type": "application/json" },
      statusCode: 200,
    };
  }

  async getById(context: RouteContext<NodeHttpRequest>): Promise<HttpResponse> {
    const id = context.params["id"];

    return {
      body: JSON.stringify({ id, message: "Get ${kebabName} by id" }),
      headers: { "content-type": "application/json" },
      statusCode: 200,
    };
  }
}
`;
  } else {
    content = `import type { HttpResponse } from "${scope}/http";
import type { NodeHttpRequest } from "${scope}/node";
import type { RouteRegistry } from "${scope}/router";

export function register${pascalName}Controller(
  routes: RouteRegistry<NodeHttpRequest>,
): void {
  routes.get("/api/${kebabName}", async (): Promise<HttpResponse> => {
    return {
      body: JSON.stringify({ message: "List ${kebabName} items", timestamp: Date.now() }),
      headers: { "content-type": "application/json" },
      statusCode: 200,
    };
  });

  routes.get("/api/${kebabName}/:id", async (context): Promise<HttpResponse> => {
    return {
      body: JSON.stringify({ id: context.params["id"], message: "Get ${kebabName} by id" }),
      headers: { "content-type": "application/json" },
      statusCode: 200,
    };
  });
}
`;
  }

  const targetDir = options.directory ? options.directory : join("src", "features", kebabName);
  const filePath = join(targetDir, `${kebabName}.controller.ts`);

  const files: GeneratedFile[] = [{ content, path: filePath }];

  return writeGeneratedFiles(options.projectRoot, files, {
    dryRun: options.dryRun,
    overwrite: options.overwrite,
  });
}
