import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { generateBaseFiles } from "./base.js";
import { generateDrizzleFiles } from "./drizzle.js";
import { generateMinimalFiles } from "./minimal.js";
import { generateMongooseFiles } from "./mongoose.js";
import { generatePrismaFiles } from "./prisma.js";

import type { ProjectPlan } from "../types.js";
import type { TemplateFile } from "./types.js";

export function getPackageScope(plan: ProjectPlan): string {
  return (
    plan.packageScope ??
    (process.env["ROVIXJS_PUBLIC_PACKAGES"] === "true" ? "@rovixjs" : "@rovixjs-internal")
  );
}

export function composePackageJson(plan: ProjectPlan): Record<string, unknown> {
  const scope = getPackageScope(plan);

  const dependencies: Record<string, string> = {
    [`${scope}/core`]: "^0.0.0",
    [`${scope}/http`]: "^0.0.0",
    [`${scope}/node`]: "^0.0.0",
    [`${scope}/router`]: "^0.0.0",
    [`${scope}/security`]: "^0.0.0",
    [`${scope}/validation`]: "^0.0.0",
    [`${scope}/observability`]: "^0.0.0",
    [`${scope}/logger-pino`]: "^0.0.0",
  };

  const devDependencies: Record<string, string> = {
    [`${scope}/cli`]: "^0.0.0",
    "@types/node": "^24.0.0",
    tsx: "^4.19.0",
    typescript: "^5.6.0",
    vitest: "^2.1.0",
  };

  const scripts: Record<string, string> = {
    build: "rovix build",
    dev: "rovix start --watch",
    generate: "rovix",
    start: "rovix start",
    "start:debug": "rovix start --debug --watch",
    "start:dev": "rovix start --watch",
    "start:prod": "rovix start --prod",
    test: "vitest run",
    typecheck: "tsc --noEmit",
  };

  if (plan.starter === "database") {
    dependencies[`${scope}/database`] = "^0.0.0";

    if (plan.database === "prisma") {
      dependencies[`${scope}/db-prisma`] = "^0.0.0";
      dependencies["@prisma/client"] = "^5.22.0";
      devDependencies["prisma"] = "^5.22.0";
      scripts["db:generate"] = "prisma generate";
      scripts["db:migrate"] = "prisma migrate dev";
      scripts["db:studio"] = "prisma studio";
    } else if (plan.database === "drizzle") {
      dependencies[`${scope}/db-drizzle`] = "^0.0.0";
      dependencies["drizzle-orm"] = "^0.36.0";
      devDependencies["drizzle-kit"] = "^0.28.0";
      scripts["db:generate"] = "drizzle-kit generate";
      scripts["db:migrate"] = "drizzle-kit migrate";
      scripts["db:studio"] = "drizzle-kit studio";

      if (plan.dialect === "mysql") {
        dependencies["mysql2"] = "^3.11.4";
      } else if (plan.dialect === "sqlite") {
        dependencies["better-sqlite3"] = "^11.5.0";
        devDependencies["@types/better-sqlite3"] = "^7.6.11";
      } else {
        dependencies["pg"] = "^8.13.1";
        devDependencies["@types/pg"] = "^8.11.10";
      }
    } else if (plan.database === "mongoose") {
      dependencies[`${scope}/db-mongoose`] = "^0.0.0";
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
