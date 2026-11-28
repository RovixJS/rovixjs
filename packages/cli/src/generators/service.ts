import { join } from "node:path";

import { toKebabCase, toPascalCase, validateGeneratorName, writeGeneratedFiles } from "./common.js";

import type { GeneratedFile, GenerateOptions, GenerateResult } from "../types.js";

export async function generateService(options: GenerateOptions): Promise<GenerateResult> {
  validateGeneratorName(options.name, "Service");

  const kebabName = toKebabCase(options.name);
  const pascalName = toPascalCase(options.name);
  const style = options.style ?? "class";

  let content: string;

  if (style === "class") {
    content = `export interface ${pascalName}Item {
  readonly id: string;
  readonly name: string;
}

export class ${pascalName}Service {
  async findAll(): Promise<readonly ${pascalName}Item[]> {
    return [];
  }

  async findById(id: string): Promise<${pascalName}Item | undefined> {
    return undefined;
  }

  async create(data: { readonly name: string }): Promise<${pascalName}Item> {
    return {
      id: "item-" + Date.now().toString(),
      name: data.name,
    };
  }
}
`;
  } else {
    content = `export interface ${pascalName}Item {
  readonly id: string;
  readonly name: string;
}

export interface ${pascalName}Service {
  create(data: { readonly name: string }): Promise<${pascalName}Item>;
  findAll(): Promise<readonly ${pascalName}Item[]>;
  findById(id: string): Promise<${pascalName}Item | undefined>;
}

export function create${pascalName}Service(): ${pascalName}Service {
  return {
    async findAll() {
      return [];
    },
    async findById(id: string) {
      return undefined;
    },
    async create(data: { readonly name: string }) {
      return {
        id: "item-" + Date.now().toString(),
        name: data.name,
      };
    },
  };
}
`;
  }

  const targetDir = options.directory ? options.directory : join("src", "features", kebabName);
  const filePath = join(targetDir, `${kebabName}.service.ts`);

  const files: GeneratedFile[] = [{ content, path: filePath }];

  return writeGeneratedFiles(options.projectRoot, files, {
    dryRun: options.dryRun,
    overwrite: options.overwrite,
  });
}
