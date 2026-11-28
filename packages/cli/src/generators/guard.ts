import { join } from "node:path";

import { toKebabCase, toPascalCase, validateGeneratorName, writeGeneratedFiles } from "./common.js";

import type { GeneratedFile, GenerateOptions, GenerateResult } from "../types.js";

export async function generateGuard(options: GenerateOptions): Promise<GenerateResult> {
  validateGeneratorName(options.name, "Guard");

  const kebabName = toKebabCase(options.name);
  const pascalName = toPascalCase(options.name);
  const scope = options.packageScope ?? "@rovixjs";
  const style = options.style ?? "functional";

  let content: string;

  if (style === "functional") {
    content = `import { UnauthorizedError, type HttpMiddleware, type HttpResponse } from "${scope}/http";
import type { NodeHttpRequest } from "${scope}/node";
import type { RouteContext } from "${scope}/router";

export interface ${pascalName}GuardOptions {
  readonly requiredRole?: string;
}

/**
 * ${pascalName} Guard
 * 
 * IMPORTANT: This guard provides a structural authentication template.
 * Replace the placeholder token extraction with your verified identity provider.
 */
export function create${pascalName}Guard(
  options: ${pascalName}GuardOptions = {},
): HttpMiddleware<RouteContext<NodeHttpRequest>, HttpResponse> {
  return async (context, next) => {
    const authHeader = context.request.headers["authorization"];

    if (typeof authHeader !== "string" || !authHeader.startsWith("Bearer ")) {
      throw new UnauthorizedError("Missing or invalid authorization header.");
    }

    const token = authHeader.slice(7).trim();
    if (token.length === 0) {
      throw new UnauthorizedError("Bearer token must not be empty.");
    }

    // Role verification hook
    if (options.requiredRole !== undefined) {
      // Validate role claims against decoded token
    }

    return next();
  };
}
`;
  } else {
    content = `import { UnauthorizedError, type HttpMiddleware, type HttpResponse } from "${scope}/http";
import type { NodeHttpRequest } from "${scope}/node";
import type { RouteContext } from "${scope}/router";

export interface ${pascalName}GuardOptions {
  readonly requiredRole?: string;
}

/**
 * ${pascalName} Guard
 * 
 * IMPORTANT: This guard provides a structural authentication template.
 * Replace the placeholder token extraction with your verified identity provider.
 */
export class ${pascalName}Guard {
  private readonly options: ${pascalName}GuardOptions;

  constructor(options: ${pascalName}GuardOptions = {}) {
    this.options = options;
  }

  readonly handle: HttpMiddleware<RouteContext<NodeHttpRequest>, HttpResponse> = async (
    context,
    next,
  ) => {
    const authHeader = context.request.headers["authorization"];

    if (typeof authHeader !== "string" || !authHeader.startsWith("Bearer ")) {
      throw new UnauthorizedError("Missing or invalid authorization header.");
    }

    const token = authHeader.slice(7).trim();
    if (token.length === 0) {
      throw new UnauthorizedError("Bearer token must not be empty.");
    }

    if (this.options.requiredRole !== undefined) {
      // Validate role claims against decoded token
    }

    return next();
  };
}
`;
  }

  const targetDir = options.directory ? options.directory : join("src", "guards");
  const filePath = join(targetDir, `${kebabName}.guard.ts`);

  const files: GeneratedFile[] = [{ content, path: filePath }];

  return writeGeneratedFiles(options.projectRoot, files, {
    dryRun: options.dryRun,
    overwrite: options.overwrite,
  });
}
