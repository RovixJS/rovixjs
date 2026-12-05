import { spawnSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const workspaceRoot = resolve(scriptDirectory, "..");
const packagesRoot = join(workspaceRoot, "packages");
const isDryRun = process.argv.includes("--dry-run");
const isCiProvenance = Boolean(process.env["ACTIONS_ID_TOKEN_REQUEST_URL"]);

function runCommand(command, args, cwd, stdio = "inherit") {
  if (process.platform === "win32") {
    const comspec = process.env["ComSpec"] ?? "cmd.exe";
    const escaped = [command, ...args]
      .map((part) => (/\s/.test(part) ? `"${part}"` : part))
      .join(" ");
    return spawnSync(comspec, ["/d", "/s", "/c", escaped], {
      cwd,
      encoding: "utf8",
      stdio,
      windowsHide: true,
    });
  }

  return spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    stdio,
    windowsHide: true,
  });
}

function isVersionPublished(packageName, version) {
  const result = runCommand(
    "npm",
    ["view", `${packageName}@${version}`, "version"],
    workspaceRoot,
    "pipe",
  );
  return result.status === 0 && result.stdout.trim() === version;
}

function isPackageActiveOnRegistry(packageName) {
  const result = runCommand("npm", ["view", packageName, "version"], workspaceRoot, "pipe");
  return result.status === 0 && result.stdout.trim().length > 0;
}

function publishDirectory(packageDir, packageName, version, tool = "pnpm") {
  if (isVersionPublished(packageName, version)) {
    console.log(`Skipping ${packageName}@${version} (already published).`);
    return;
  }

  console.log(`${isDryRun ? "[dry-run] " : ""}Publishing ${packageName}@${version}...`);
  const args =
    tool === "pnpm"
      ? ["publish", "--access", "public", "--no-git-checks"]
      : ["publish", "--access", "public"];
  if (isCiProvenance) {
    args.push("--provenance");
  }
  if (isDryRun) {
    args.push("--dry-run");
  }

  const result = runCommand(tool, args, packageDir, "inherit");
  if (result.status !== 0) {
    throw new Error(
      `Failed to publish ${packageName}@${version} (exit code ${String(result.status)}).`,
    );
  }
}

async function publishCreateRovixjsFromInitializer(rovixjsDir, manifest) {
  const stageRoot = await mkdtemp(join(tmpdir(), "create-rovixjs-publish-"));
  try {
    await mkdir(join(stageRoot, "bin"), { recursive: true });
    await cp(join(rovixjsDir, "dist"), join(stageRoot, "dist"), { recursive: true });
    await cp(join(rovixjsDir, "LICENSE"), join(stageRoot, "LICENSE"));
    await cp(join(rovixjsDir, "bin", "rovixjs.js"), join(stageRoot, "bin", "create-rovixjs.js"));

    const stagedManifest = {
      ...manifest,
      bin: {
        "create-rovixjs": "bin/create-rovixjs.js",
      },
      keywords: [
        "create-rovixjs",
        ...(Array.isArray(manifest.keywords)
          ? manifest.keywords.filter((kw) => kw !== "create-rovixjs")
          : []),
      ],
      name: "create-rovixjs",
    };

    await writeFile(
      join(stageRoot, "package.json"),
      `${JSON.stringify(stagedManifest, null, 2)}\n`,
      "utf8",
    );

    const readme = await readFile(join(rovixjsDir, "README.md"), "utf8");
    const updatedReadme = readme
      .replace(/^# rovixjs/m, "# create-rovixjs")
      .replaceAll("npx rovixjs@latest", "npx create-rovixjs@latest")
      .replaceAll("pnpm dlx rovixjs@latest", "pnpm create rovixjs@latest")
      .replaceAll("yarn dlx rovixjs", "yarn create rovixjs")
      .replaceAll("npx rovixjs ", "npx create-rovixjs ");

    await writeFile(join(stageRoot, "README.md"), updatedReadme, "utf8");

    publishDirectory(stageRoot, "create-rovixjs", manifest.version, "npm");
  } finally {
    await rm(stageRoot, { force: true, recursive: true });
  }
}

const entries = await readdir(packagesRoot, { withFileTypes: true });
for (const entry of entries) {
  if (!entry.isDirectory()) {
    continue;
  }

  const pkgDir = join(packagesRoot, entry.name);
  const manifest = JSON.parse(await readFile(join(pkgDir, "package.json"), "utf8"));
  if (manifest.private === true) {
    continue;
  }

  if (manifest.name === "rovixjs") {
    await publishCreateRovixjsFromInitializer(pkgDir, manifest);
    if (process.env["PUBLISH_ROVIXJS"] === "true" || isPackageActiveOnRegistry("rovixjs")) {
      publishDirectory(pkgDir, manifest.name, manifest.version, "pnpm");
    } else {
      console.log("Skipping rovixjs alias (not active on registry; create-rovixjs is active).");
    }
    continue;
  }

  publishDirectory(pkgDir, manifest.name, manifest.version, "pnpm");
}
