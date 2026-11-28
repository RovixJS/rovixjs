import { spawnSync } from "node:child_process";
import { access, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const workspaceRoot = resolve(scriptDirectory, "..");
const packageDirectories = [
  "core",
  "http",
  "node",
  "router",
  "security",
  "validation",
  "database",
  "db-prisma",
  "db-drizzle",
  "db-mongoose",
  "logger-pino",
  "observability",
  "testing",
  "create-rovixjs",
  "cli",
];
const packageNames = packageDirectories.map((name) =>
  name === "create-rovixjs" ? "create-rovixjs" : `@rovixjs-internal/${name}`,
);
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

  const localPackageSpecifiers = Object.fromEntries(
    packageDirectories.map((packageDirectory) => {
      const tarballName =
        packageDirectory === "create-rovixjs"
          ? "create-rovixjs-0.0.0.tgz"
          : `rovixjs-internal-${packageDirectory}-0.0.0.tgz`;
      const packageName =
        packageDirectory === "create-rovixjs"
          ? "create-rovixjs"
          : `@rovixjs-internal/${packageDirectory}`;
      const tarball = tarballs.find((candidate) => candidate.endsWith(tarballName));

      if (tarball === undefined) {
        throw new Error(`Packed tarball for ${packageDirectory} was not found.`);
      }

      return [packageName, `file:${tarball.replaceAll("\\", "/")}`];
    }),
  );

  const consumerDirectory = join(temporaryRoot, "consumer");
  const consumerManifest = {
    dependencies: localPackageSpecifiers,
    name: "rovixjs-packed-consumer-smoke",
    version: "0.0.0",
    private: true,
    type: "module",
  };
  const runtimeImports = packageNames.map((name) => `await import(${JSON.stringify(name)});`);
  const typeImports = packageNames.map((name) => `import ${JSON.stringify(name)};`);
  const coreRuntimeSmoke = `
const { createNodeHttpApplication } = await import("@rovixjs-internal/node");
const { createRouter } = await import("@rovixjs-internal/router");
const router = createRouter((routes) => {
  routes.get("/packed/:value", ({ params, queryString }) => ({
    body: params.value + "|" + queryString,
    statusCode: 200,
  }));
});
const application = createNodeHttpApplication({
  configuration: { input: { consumer: "packed" }, validate: (value) => value },
  handler: router.handle,
  http: { host: "127.0.0.1", port: 0 },
});
await application.initialize();
if (application.state !== "ready" || application.address === undefined) {
  throw new Error("Packed HTTP application was not ready.");
}
const { get } = await import("node:http");
const responseBody = await new Promise((resolve, reject) => {
  const request = get(
    { agent: false, host: "127.0.0.1", path: "/packed/http?consumer=esm", port: application.address.port },
    (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.once("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    },
  );
  request.once("error", reject);
});
if (responseBody !== "http|consumer=esm") throw new Error("Unexpected packed HTTP response.");
await application.shutdown();
const { withTestApplication } = await import("@rovixjs-internal/testing");
await withTestApplication(
  {
    routes: (routes) => {
      routes.get("/packed-test", (ctx) => ctx.json({ packed: true }));
    },
  },
  async ({ client }) => {
    const res = await client.get("/packed-test");
    if (res.statusCode !== 200 || res.json().packed !== true) {
      throw new Error("Packed @rovixjs-internal/testing injection failed.");
    }
  },
);`;
  const coreTypeSmoke = `
import { createApplication, type ApplicationState } from "@rovixjs-internal/core";
import { type HttpResponse, resolveHttpServerConfiguration, type HttpMiddleware } from "@rovixjs-internal/http";
import { createNodeHttpApplication, type NodeHttpRequest } from "@rovixjs-internal/node";
import { createRouter, type RouteContext } from "@rovixjs-internal/router";
import { createTestApplication, type TestApplication } from "@rovixjs-internal/testing";
const application = createApplication({
  configuration: { input: { consumer: "packed" }, validate: (value) => value },
});
const state: ApplicationState = application.state;
const response: HttpResponse = { statusCode: 204 };
const middleware: HttpMiddleware<RouteContext<NodeHttpRequest>> = async (_context, next) => next();
const router = createRouter<NodeHttpRequest>((routes) => {
  routes.use(middleware);
  routes.get("/packed/:id", ({ params }) => ({ body: params["id"] ?? "", statusCode: 200 }));
});
const httpApplication = createNodeHttpApplication({
  configuration: { input: { consumer: "packed" }, validate: (value) => value },
  handler: router.handle,
  http: resolveHttpServerConfiguration({ port: 0 }),
});
const testApplication: TestApplication = createTestApplication();
void state;
void response;
void httpApplication;
void testApplication;`;

  await mkdir(consumerDirectory);

  await writeFile(
    join(consumerDirectory, "package.json"),
    `${JSON.stringify(consumerManifest, null, 2)}\n`,
    { flag: "wx" },
  );
  await writeFile(
    join(consumerDirectory, "pnpm-workspace.yaml"),
    [
      "packages: []",
      "overrides:",
      ...Object.entries(localPackageSpecifiers).map(
        ([name, specifier]) => `  '${name}': '${specifier.replaceAll("'", "''")}'`,
      ),
      "",
    ].join("\n"),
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
    ["install", "--offline", "--ignore-scripts", "--store-dir", join(temporaryRoot, "pnpm-store")],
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
      "--types",
      "node",
      "--typeRoots",
      join(workspaceRoot, "node_modules", "@types"),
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
