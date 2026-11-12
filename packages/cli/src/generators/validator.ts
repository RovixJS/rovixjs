import { join } from "node:path";

import { toKebabCase, toPascalCase, validateGeneratorName, writeGeneratedFiles } from "./common.js";

import type { GeneratedFile, GenerateOptions, GenerateResult } from "../types.js";

export async function generateValidator(options: GenerateOptions): Promise<GenerateResult> {
  validateGeneratorName(options.name, "Validator");

  const kebabName = toKebabCase(options.name);
  const pascalName = toPascalCase(options.name);
  const scope = options.packageScope ?? "@rovixjs";
  const style = options.style ?? "functional";

  let content: string;

  if (style === "functional") {
    content = `import { ValidationError } from "${scope}/validation";

export interface ${pascalName}Input {
  readonly email?: string | undefined;
  readonly name?: string | undefined;
}

/**
 * Functional validator for ${pascalName} payloads.
 * Conforms to standard function validation contracts in RovixJS.
 */
export function validate${pascalName}(value: unknown): ${pascalName}Input {
  if (typeof value !== "object" || value === null) {
    throw new ValidationError([{ message: "Payload must be a non-null object." }]);
  }

  const record = value as Record<string, unknown>;

  if (record.email !== undefined && typeof record.email !== "string") {
    throw new ValidationError([
      { message: "Field 'email' must be a string.", path: ["email"] },
    ]);
  }

  if (record.name !== undefined && typeof record.name !== "string") {
    throw new ValidationError([
      { message: "Field 'name' must be a string.", path: ["name"] },
    ]);
  }

  return {
    email: record.email as string | undefined,
    name: record.name as string | undefined,
  };
}
`;
  } else {
    content = `import type { ValidationResult, ValidationSchema } from "${scope}/validation";

export interface ${pascalName}Input {
  readonly email?: string | undefined;
  readonly name?: string | undefined;
}

/**
 * Class-based schema validator for ${pascalName} payloads.
 * Implements ValidationSchema<unknown, ${pascalName}Input>.
 */
export class ${pascalName}Validator implements ValidationSchema<unknown, ${pascalName}Input> {
  validate(value: unknown): ValidationResult<${pascalName}Input> {
    if (typeof value !== "object" || value === null) {
      return {
        issues: [{ message: "Payload must be a non-null object.", path: [] }],
        success: false,
      };
    }

    const record = value as Record<string, unknown>;

    if (record.email !== undefined && typeof record.email !== "string") {
      return {
        issues: [{ message: "Field 'email' must be a string.", path: ["email"] }],
        success: false,
      };
    }

    if (record.name !== undefined && typeof record.name !== "string") {
      return {
        issues: [{ message: "Field 'name' must be a string.", path: ["name"] }],
        success: false,
      };
    }

    return {
      data: {
        email: record.email as string | undefined,
        name: record.name as string | undefined,
      },
      success: true,
    };
  }
}
`;
  }

  const targetDir = options.directory ? options.directory : join("src", "validators");
  const filePath = join(targetDir, `${kebabName}.validator.ts`);

  const files: GeneratedFile[] = [{ content, path: filePath }];

  return writeGeneratedFiles(options.projectRoot, files, {
    dryRun: options.dryRun,
    overwrite: options.overwrite,
  });
}
