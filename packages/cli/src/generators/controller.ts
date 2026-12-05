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
  static readonly prefix = "/api/${kebabName}";
  static readonly routes = {
    "GET /": "list",
    "GET /:id": "getById",
  } as const;

  async list(context: RouteContext<NodeHttpRequest>): Promise<HttpResponse> {
    return context.json({ message: "List ${kebabName} items", timestamp: Date.now() });
  }

  async getById(context: RouteContext<NodeHttpRequest>): Promise<HttpResponse> {
    const id = context.params["id"];
    return context.json({ id, message: "Get ${kebabName} by id" });
  }
}
`;
  } else {
    content = `import type { NodeHttpRequest } from "${scope}/node";
import type { RouteRegistry } from "${scope}/router";

export function register${pascalName}Controller(
  routes: RouteRegistry<NodeHttpRequest>,
): void {
  routes.get("/api/${kebabName}", (context) =>
    context.json({ message: "List ${kebabName} items", timestamp: Date.now() }),
  );

  routes.get("/api/${kebabName}/:id", (context) =>
    context.json({ id: context.params.id, message: "Get ${kebabName} by id" }),
  );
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
