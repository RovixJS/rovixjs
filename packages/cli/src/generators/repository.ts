import { join } from "node:path";

import { toKebabCase, toPascalCase, validateGeneratorName, writeGeneratedFiles } from "./common.js";

import type { GeneratedFile, GenerateOptions, GenerateResult } from "../types.js";

export async function generateRepository(options: GenerateOptions): Promise<GenerateResult> {
  validateGeneratorName(options.name, "Repository");

  const kebabName = toKebabCase(options.name);
  const pascalName = toPascalCase(options.name);
  const style = options.style ?? "class";

  let content: string;

  if (style === "class") {
    content = `export interface ${pascalName}Entity {
  readonly createdAt: Date;
  readonly id: string;
}

export class ${pascalName}Repository {
  async findById(id: string): Promise<${pascalName}Entity | null> {
    void id;
    return null;
  }

  async save(
    entity: Omit<${pascalName}Entity, "createdAt" | "id">,
  ): Promise<${pascalName}Entity> {
    return {
      createdAt: new Date(),
      id: "entity-" + Date.now().toString(),
      ...entity,
    };
  }

  async delete(id: string): Promise<boolean> {
    void id;
    return true;
  }
}
`;
  } else {
    content = `export interface ${pascalName}Entity {
  readonly createdAt: Date;
  readonly id: string;
}

export interface ${pascalName}Repository {
  delete(id: string): Promise<boolean>;
  findById(id: string): Promise<${pascalName}Entity | null>;
  save(entity: Omit<${pascalName}Entity, "createdAt" | "id">): Promise<${pascalName}Entity>;
}

export function create${pascalName}Repository(): ${pascalName}Repository {
  return {
    async findById(id: string) {
      void id;
      return null;
    },
    async save(entity) {
      return {
        createdAt: new Date(),
        id: "entity-" + Date.now().toString(),
        ...entity,
      };
    },
    async delete(id: string) {
      void id;
      return true;
    },
  };
}
`;
  }

  const targetDir = options.directory ? options.directory : join("src", "features", kebabName);
  const filePath = join(targetDir, `${kebabName}.repository.ts`);

  const files: GeneratedFile[] = [{ content, path: filePath }];

  return writeGeneratedFiles(options.projectRoot, files, {
    dryRun: options.dryRun,
    overwrite: options.overwrite,
  });
}
