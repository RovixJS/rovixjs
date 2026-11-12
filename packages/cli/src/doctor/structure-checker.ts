import { access } from "node:fs/promises";
import { join } from "node:path";

import type { DoctorDiagnostic, ProjectContext } from "../types.js";

async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

export async function checkProjectStructure(
  context: ProjectContext,
): Promise<readonly DoctorDiagnostic[]> {
  const diagnostics: DoctorDiagnostic[] = [];

  const srcDir = join(context.projectRoot, "src");
  const hasSrc = await fileExists(srcDir);

  if (hasSrc) {
    diagnostics.push({
      category: "structure",
      file: srcDir,
      message: "Standard application source directory 'src/' exists.",
      status: "pass",
      title: "Source Directory",
    });
  } else {
    diagnostics.push({
      category: "structure",
      file: srcDir,
      message: "Standard source directory 'src/' was not found in project root.",
      remediation: "Organize your application code inside a 'src/' directory.",
      status: "warn",
      title: "Source Directory",
    });
  }

  // Check application entrypoints
  const possibleEntries = [
    join(context.projectRoot, "src", "server.ts"),
    join(context.projectRoot, "src", "app.ts"),
    join(context.projectRoot, "src", "index.ts"),
  ];

  let foundEntry: string | undefined;
  for (const entry of possibleEntries) {
    if (await fileExists(entry)) {
      foundEntry = entry;
      break;
    }
  }

  if (foundEntry) {
    diagnostics.push({
      category: "structure",
      file: foundEntry,
      message: `Recognized application entrypoint at "${foundEntry}".`,
      status: "pass",
      title: "Application Entrypoint",
    });
  } else {
    diagnostics.push({
      category: "structure",
      file: join(context.projectRoot, "src"),
      message:
        "No standard application entrypoint (server.ts, app.ts, or index.ts) found in 'src/'.",
      remediation: "Create 'src/server.ts' or 'src/app.ts' to bootstrap your RovixJS application.",
      status: "warn",
      title: "Application Entrypoint",
    });
  }

  const featuresDir = join(context.projectRoot, "src", "features");
  if (await fileExists(featuresDir)) {
    diagnostics.push({
      category: "structure",
      file: featuresDir,
      message: "Feature-oriented modular directory 'src/features/' is present.",
      status: "pass",
      title: "Features Directory",
    });
  } else {
    diagnostics.push({
      category: "structure",
      file: featuresDir,
      message:
        "No 'src/features/' directory found. RovixJS encourages feature-oriented architecture.",
      remediation: "Run 'rovix generate feature <name>' to create modular domain features.",
      status: "info",
      title: "Features Directory",
    });
  }

  return diagnostics;
}
