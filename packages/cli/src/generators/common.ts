import { access, mkdir, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative } from "node:path";

import {
  assertSafePathWithinRoot,
  toPosixPath,
  validateIdentifierName,
} from "../utils/path-safety.js";

import type { GeneratedFile, GenerateResult } from "../types.js";

export function toPascalCase(str: string): string {
  const parts = str.split(/[-_]+/).filter(Boolean);
  if (parts.length === 0) return "";
  return parts.map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join("");
}

export function toCamelCase(str: string): string {
  const pascal = toPascalCase(str);
  if (pascal.length === 0) return "";
  return pascal.charAt(0).toLowerCase() + pascal.slice(1);
}

export function toKebabCase(str: string): string {
  return str
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/[_\s]+/g, "-")
    .toLowerCase();
}

async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

export async function writeGeneratedFiles(
  projectRoot: string,
  files: readonly GeneratedFile[],
  options: { readonly dryRun?: boolean | undefined; readonly overwrite?: boolean | undefined },
): Promise<GenerateResult> {
  const root = projectRoot || process.cwd();
  const writtenFiles: string[] = [];
  const skippedFiles: string[] = [];

  for (const file of files) {
    const fullPath = isAbsolute(file.path) ? file.path : join(root, file.path);
    assertSafePathWithinRoot(fullPath, root);

    const exists = await fileExists(fullPath);
    if (exists && !options.overwrite) {
      skippedFiles.push(toPosixPath(relative(root, fullPath)));
      continue;
    }

    if (!options.dryRun) {
      await mkdir(dirname(fullPath), { recursive: true });
      await writeFile(fullPath, file.content, "utf8");
    }

    writtenFiles.push(toPosixPath(relative(root, fullPath)));
  }

  if (skippedFiles.length > 0 && writtenFiles.length === 0) {
    return {
      error: `Conflict: File(s) already exist: ${skippedFiles.join(", ")}. Use --overwrite to replace.`,
      files,
      skippedFiles,
      success: false,
      writtenFiles: [],
    };
  }

  return {
    files,
    skippedFiles,
    success: true,
    writtenFiles,
  };
}

export function validateGeneratorName(name: string, type: string): void {
  const check = validateIdentifierName(name, `${type} name`);
  if (!check.valid) {
    throw new Error(check.error);
  }
}
