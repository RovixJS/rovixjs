import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { dirname, extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const workspaceRoot = resolve(scriptDir, "..");

const outFlagIndex = process.argv.indexOf("--out");
const rawTargetDir =
  outFlagIndex !== -1 && process.argv[outFlagIndex + 1] !== undefined
    ? process.argv[outFlagIndex + 1]
    : (process.env["ROVIXJS_PACK_DIR"] ??
      resolve(workspaceRoot, "..", "rovixjs-website", ".packages"));

const targetDir = resolve(rawTargetDir);
if (!existsSync(targetDir)) {
  mkdirSync(targetDir, { recursive: true });
}

const packageDirectories = [
  "core",
  "http",
  "router",
  "node",
  "validation",
  "security",
  "database",
  "db-prisma",
  "db-drizzle",
  "db-mongoose",
  "logger-pino",
  "observability",
  "auth",
  "auth-jwt",
  "auth-session",
  "auth-testing",
  "cache",
  "storage-redis",
  "storage-postgres",
  "telemetry-opentelemetry",
  "jobs",
  "stream",
  "websocket",
  "testing",
  "rovixjs",
  "cli",
];

function runPnpm(args, cwd) {
  const npmExecPath = process.env["npm_execpath"];
  if (
    npmExecPath !== undefined &&
    [".cjs", ".js", ".mjs"].includes(extname(npmExecPath).toLowerCase())
  ) {
    return spawnSync(process.execPath, [npmExecPath, ...args], {
      cwd,
      encoding: "utf8",
      windowsHide: true,
    });
  }

  const pnpmBin = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
  return spawnSync(pnpmBin, args, {
    cwd,
    encoding: "utf8",
    shell: process.platform === "win32",
    windowsHide: true,
  });
}

for (const pkg of packageDirectories) {
  const pkgDir = resolve(workspaceRoot, "packages", pkg);
  const label = pkg === "rovixjs" ? pkg : `@rovixjs/${pkg}`;
  process.stdout.write(`Packing ${label}...\n`);
  const result = runPnpm(["pack", "--pack-destination", targetDir], pkgDir);
  if (result.status !== 0) {
    throw new Error(
      [`Failed packing ${label}`, result.stdout, result.stderr].filter(Boolean).join("\n"),
    );
  }
  process.stdout.write(`  -> ${result.stdout.trim()}\n`);
}

process.stdout.write(
  `Successfully packed ${String(packageDirectories.length)} packages into ${targetDir}.\n`,
);
