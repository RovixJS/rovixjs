import { access, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

import type { ProjectContext } from "../types.js";

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

export async function findProjectRoot(startDir = process.cwd()): Promise<string | undefined> {
  let current = resolve(startDir);

  for (;;) {
    const pkgPath = join(current, "package.json");
    if (await fileExists(pkgPath)) {
      return current;
    }

    const parent = dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }

  return undefined;
}

export async function resolveProjectContext(
  targetDir = process.cwd(),
): Promise<ProjectContext | undefined> {
  const root = await findProjectRoot(targetDir);
  if (!root) {
    return undefined;
  }

  const pkgPath = join(root, "package.json");
  let packageJson: Record<string, unknown>;

  try {
    const content = await readFile(pkgPath, "utf8");
    packageJson = JSON.parse(content) as Record<string, unknown>;
  } catch {
    return undefined;
  }

  const deps = (packageJson["dependencies"] ?? {}) as Record<string, string>;
  const devDeps = (packageJson["devDependencies"] ?? {}) as Record<string, string>;
  const allDeps = { ...deps, ...devDeps };

  let packageScope: "@rovixjs" | "@rovixjs-internal" = "@rovixjs";

  if (
    allDeps["@rovixjs-internal/core"] !== undefined ||
    allDeps["@rovixjs-internal/node"] !== undefined ||
    allDeps["@rovixjs-internal/cli"] !== undefined
  ) {
    packageScope = "@rovixjs-internal";
  } else if (
    allDeps["@rovixjs/core"] !== undefined ||
    allDeps["@rovixjs/node"] !== undefined ||
    allDeps["@rovixjs/cli"] !== undefined
  ) {
    packageScope = "@rovixjs";
  } else if (process.env["ROVIXJS_PUBLIC_PACKAGES"] === "true") {
    packageScope = "@rovixjs";
  } else if (process.env["ROVIXJS_INTERNAL_PACKAGES"] === "true") {
    packageScope = "@rovixjs-internal";
  }

  const hasTypeScript = await fileExists(join(root, "tsconfig.json"));

  return {
    hasTypeScript,
    packageJson,
    packageJsonPath: pkgPath,
    packageScope,
    projectRoot: root,
  };
}
