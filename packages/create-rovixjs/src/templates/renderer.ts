import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { generateBaseFiles } from "./base.js";
import { generateDrizzleFiles } from "./drizzle.js";
import { generateMinimalFiles } from "./minimal.js";
import { generateMongooseFiles } from "./mongoose.js";
import { generatePrismaFiles } from "./prisma.js";

import type { ProjectPlan } from "../types.js";
import type { TemplateFile } from "./types.js";

export function composePackageJson(plan: ProjectPlan): Record<string, unknown> {
  const dependencies: Record<string, string> = {
    "@rovixjs-internal/core": "^0.0.0",
    "@rovixjs-internal/http": "^0.0.0",
    "@rovixjs-internal/node": "^0.0.0",
    "@rovixjs-internal/router": "^0.0.0",
    "@rovixjs-internal/security": "^0.0.0",
    "@rovixjs-internal/validation": "^0.0.0",
  };

  const devDependencies: Record<string, string> = {
    "@types/node": "^24.0.0",
    tsx: "^4.19.0",
    typescript: "^5.6.0",
    vitest: "^2.1.0",
  };

  const scripts: Record<string, string> = {
    build: "tsc",
    dev: "tsx watch src/server.ts",
    generate: "rovix",
    start: "node dist/server.js",
    test: "vitest run",
    typecheck: "tsc --noEmit",
  };

  if (plan.starter === "database") {
    dependencies["@rovixjs-internal/database"] = "^0.0.0";

    if (plan.database === "prisma") {
      dependencies["@rovixjs-internal/db-prisma"] = "^0.0.0";
      dependencies["@prisma/client"] = "^5.22.0";
      devDependencies["prisma"] = "^5.22.0";
      scripts["db:generate"] = "prisma generate";
      scripts["db:migrate"] = "prisma migrate dev";
      scripts["db:studio"] = "prisma studio";
    } else if (plan.database === "drizzle") {
      dependencies["@rovixjs-internal/db-drizzle"] = "^0.0.0";
      dependencies["drizzle-orm"] = "^0.36.0";
      dependencies["pg"] = "^8.13.1";
      devDependencies["@types/pg"] = "^8.11.10";
      devDependencies["drizzle-kit"] = "^0.28.0";
      scripts["db:generate"] = "drizzle-kit generate";
      scripts["db:migrate"] = "drizzle-kit migrate";
      scripts["db:studio"] = "drizzle-kit studio";
    } else if (plan.database === "mongoose") {
      dependencies["@rovixjs-internal/db-mongoose"] = "^0.0.0";
      dependencies["mongoose"] = "^8.8.0";
    }
  }

  return {
    description: `A RovixJS application built with the ${plan.starter} starter`,
    name: plan.projectName,
    private: true,
    scripts,
    type: "module",
    version: "0.0.0",
    dependencies,
    devDependencies,
  };
}

export function composeTemplateFiles(plan: ProjectPlan): TemplateFile[] {
  const files: TemplateFile[] = [...generateBaseFiles()];

  if (plan.starter === "minimal") {
    files.push(...generateMinimalFiles(plan));
  } else {
    if (plan.database === "prisma") {
      files.push(...generatePrismaFiles(plan));
    } else if (plan.database === "drizzle") {
      files.push(...generateDrizzleFiles(plan));
    } else if (plan.database === "mongoose") {
      files.push(...generateMongooseFiles(plan));
    }
  }

  const packageJsonObj = composePackageJson(plan);
  files.push({
    content: JSON.stringify(packageJsonObj, null, 2) + "\n",
    path: "package.json",
  });

  return files;
}

export async function renderTemplatesToDirectory(
  plan: ProjectPlan,
  destinationDirectory: string,
): Promise<readonly string[]> {
  const files = composeTemplateFiles(plan);
  const createdPaths: string[] = [];

  for (const file of files) {
    const fullPath = join(destinationDirectory, file.path);
    const parent = dirname(fullPath);
    await mkdir(parent, { recursive: true });
    await writeFile(fullPath, file.content, "utf8");
    createdPaths.push(file.path);
  }

  return Object.freeze(createdPaths);
}
