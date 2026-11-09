import { spawnSync } from "node:child_process";
import { access, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const workspaceRoot = resolve(scriptDirectory, "..");
const packageDirectories = ["core", "http", "node", "router"];
const packageNames = packageDirectories.map((name) => `@rovixjs-internal/${name}`);
const temporaryRoot = await mkdtemp(join(tmpdir(), "rovixjs-package-validation-"));
const expectedTemporaryParent = resolve(tmpdir()) + sep;
const resolvedTemporaryRoot = resolve(temporaryRoot);
const isolatedPnpmEnvironment = {
  ...process.env,
  LOCALAPPDATA: join(temporaryRoot, "pnpm-local-data"),
  XDG_DATA_HOME: join(temporaryRoot, "pnpm-xdg-data"),
  XDG_STATE_HOME: join(temporaryRoot, "pnpm-xdg-state"),
};

if (!resolvedTemporaryRoot.startsWith(expectedTemporaryParent)) {
  throw new Error(`Refusing to use unexpected temporary path: ${resolvedTemporaryRoot}`);
}

function run(command, args, cwd, environment = process.env) {
  const result = spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    env: environment,
    windowsHide: true,
  });

  if (result.status !== 0) {
    throw new Error(
      [`Command failed: ${command} ${args.join(" ")}`, result.stdout, result.stderr]
        .filter(Boolean)
        .join("\n"),
    );
  }

  return result.stdout.trim();
}

function runPnpm(args, cwd) {
  const pnpmCli = process.env["npm_execpath"];

  if (pnpmCli === undefined) {
    throw new Error("Package validation must run through a pnpm package script.");
  }

  const pnpmExtension = extname(pnpmCli).toLowerCase();

  if ([".cjs", ".js", ".mjs"].includes(pnpmExtension)) {
    return run(process.execPath, [pnpmCli, ...args], cwd, isolatedPnpmEnvironment);
  }

  return run(pnpmCli, args, cwd, isolatedPnpmEnvironment);
}

try {
  const packDirectory = join(temporaryRoot, "packs");

  await mkdir(packDirectory);

  for (const packageDirectory of packageDirectories) {
    const distributionDirectory = join(workspaceRoot, "packages", packageDirectory, "dist");

    await Promise.all(
      ["index.d.ts", "index.d.ts.map", "index.js", "index.js.map"].map((fileName) =>
        access(join(distributionDirectory, fileName)),
      ),
    );

    runPnpm(
      ["pack", "--pack-destination", packDirectory],
      join(workspaceRoot, "packages", packageDirectory),
    );
  }

  const tarballs = (await readdir(packDirectory))
    .filter((fileName) => fileName.endsWith(".tgz"))
    .map((fileName) => join(packDirectory, fileName));

  if (tarballs.length !== packageDirectories.length) {
    throw new Error(`Expected ${packageDirectories.length} tarballs, found ${tarballs.length}.`);
  }

  const consumerDirectory = join(temporaryRoot, "consumer");
  const consumerManifest = {
    name: "rovixjs-packed-consumer-smoke",
    version: "0.0.0",
    private: true,
    type: "module",
  };
  const runtimeImports = packageNames.map((name) => `await import(${JSON.stringify(name)});`);
  const typeImports = packageNames.map((name) => `import ${JSON.stringify(name)};`);
  const coreRuntimeSmoke = `
const { createApplication } = await import("@rovixjs-internal/core");
const application = createApplication({
  configuration: { input: { consumer: "packed" }, validate: (value) => value },
});
await application.initialize();
if (application.state !== "ready") throw new Error("Packed core application was not ready.");
await application.shutdown();`;
  const coreTypeSmoke = `
import { createApplication, type ApplicationState } from "@rovixjs-internal/core";
const application = createApplication({
  configuration: { input: { consumer: "packed" }, validate: (value) => value },
});
const state: ApplicationState = application.state;
void state;`;

  await mkdir(consumerDirectory);

  await writeFile(
    join(consumerDirectory, "package.json"),
    `${JSON.stringify(consumerManifest, null, 2)}\n`,
    { flag: "wx" },
  );
  await writeFile(
    join(consumerDirectory, "index.mjs"),
    `${runtimeImports.join("\n")}\n${coreRuntimeSmoke}\nprocess.stdout.write("Packed ESM imports passed.\\n");\n`,
    { flag: "wx" },
  );
  await writeFile(
    join(consumerDirectory, "index.ts"),
    `${typeImports.filter((name) => !name.includes("core")).join("\n")}\n${coreTypeSmoke}\n`,
    { flag: "wx" },
  );

  runPnpm(
    [
      "add",
      "--offline",
      "--ignore-scripts",
      "--store-dir",
      join(temporaryRoot, "pnpm-store"),
      ...tarballs,
    ],
    consumerDirectory,
  );
  run(process.execPath, ["index.mjs"], consumerDirectory);

  const typeScriptCli = join(workspaceRoot, "node_modules", "typescript", "bin", "tsc");
  run(
    process.execPath,
    [
      typeScriptCli,
      "--module",
      "NodeNext",
      "--moduleResolution",
      "NodeNext",
      "--noEmit",
      "--strict",
      "--target",
      "ES2022",
      "index.ts",
    ],
    consumerDirectory,
  );

  process.stdout.write(
    `Validated ${packageDirectories.length} packed packages in a clean ESM and TypeScript consumer.\n`,
  );
} finally {
  await rm(resolvedTemporaryRoot, { force: true, recursive: true });
}
