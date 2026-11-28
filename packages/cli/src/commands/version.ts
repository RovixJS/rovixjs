import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export async function getCliVersion(): Promise<string> {
  try {
    const currentDir = dirname(fileURLToPath(import.meta.url));
    const pkgPath = join(currentDir, "..", "..", "package.json");
    const content = await readFile(pkgPath, "utf8");
    const parsed = JSON.parse(content) as { version?: string };
    return parsed.version ?? "0.0.0";
  } catch {
    return "0.0.0";
  }
}

export async function printCliVersion(): Promise<void> {
  const version = await getCliVersion();
  console.log(`rovix v${version}`);
}
