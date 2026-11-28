import { join } from "node:path";

import { toKebabCase, toPascalCase, validateGeneratorName, writeGeneratedFiles } from "./common.js";

import type { GeneratedFile, GenerateOptions, GenerateResult } from "../types.js";

export async function generateRoute(options: GenerateOptions): Promise<GenerateResult> {
  validateGeneratorName(options.name, "Route");

  const kebabName = toKebabCase(options.name);
  const pascalName = toPascalCase(options.name);
  const scope = options.packageScope ?? "@rovixjs";
  const style = options.style ?? "functional";

  let content: string;

  if (style === "class") {
    content = `import type { HttpResponse } from "${scope}/http";
import type { NodeHttpRequest } from "${scope}/node";
import type { RouteContext } from "${scope}/router";

export class ${pascalName}Route {
  static readonly prefix = "/api/${kebabName}";
  static readonly routes = {
    "GET /": "list",
    "GET /:id": "getById",
    "POST /": "create",
  } as const;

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

  async create(context: RouteContext<NodeHttpRequest>): Promise<HttpResponse> {
    return {
      body: JSON.stringify({ message: "Created ${kebabName}", received: context.body ?? null }),
      headers: { "content-type": "application/json" },
      statusCode: 201,
    };
  }
}
`;
  } else {
    content = `import type { HttpResponse } from "${scope}/http";
import type { NodeHttpRequest } from "${scope}/node";
import type { RouteRegistry } from "${scope}/router";

export function register${pascalName}Routes(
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

  routes.post("/api/${kebabName}", async (context): Promise<HttpResponse> => {
    return {
      body: JSON.stringify({ message: "Created ${kebabName}", received: context.body ?? null }),
      headers: { "content-type": "application/json" },
      statusCode: 201,
    };
  });
}
`;
  }

  const targetDir = options.directory ? options.directory : join("src", "features", kebabName);
  const filePath = join(targetDir, `${kebabName}.route.ts`);

  const files: GeneratedFile[] = [{ content, path: filePath }];

  return writeGeneratedFiles(options.projectRoot, files, {
    dryRun: options.dryRun,
    overwrite: options.overwrite,
  });
}
