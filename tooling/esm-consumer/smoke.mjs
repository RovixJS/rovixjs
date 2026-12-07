const packageNames = [
  "@rovixjs/core",
  "@rovixjs/http",
  "@rovixjs/node",
  "@rovixjs/router",
  "@rovixjs/security",
  "@rovixjs/validation",
  "@rovixjs/database",
  "@rovixjs/db-prisma",
  "@rovixjs/db-drizzle",
  "@rovixjs/db-mongoose",
  "@rovixjs/logger-pino",
  "@rovixjs/observability",
  "@rovixjs/auth",
  "@rovixjs/auth-jwt",
  "@rovixjs/auth-session",
  "@rovixjs/auth-testing",
  "@rovixjs/cache",
  "@rovixjs/storage-redis",
  "@rovixjs/storage-postgres",
  "@rovixjs/telemetry-opentelemetry",
  "@rovixjs/jobs",
  "@rovixjs/stream",
  "@rovixjs/websocket",
  "@rovixjs/testing",
  "@rovixjs/cli",
  "rovixjs",
];

const { createNodeHttpApplication } = await import("@rovixjs/node");
const { createRouter } = await import("@rovixjs/router");
const router = createRouter((routes) => {
  routes.get("/workspace/:value", ({ params, queryString }) => ({
    body: `${params.value}|${queryString}`,
    statusCode: 200,
  }));
});
const application = createNodeHttpApplication({
  configuration: {
    input: { consumer: "workspace" },
    validate: (value) => value,
  },
  handler: router.handle,
  http: { host: "127.0.0.1", port: 0 },
});

await application.initialize();

if (application.state !== "ready" || application.address === undefined) {
  throw new Error("HTTP application did not become ready in the workspace consumer.");
}

const { get } = await import("node:http");
const responseBody = await new Promise((resolve, reject) => {
  const request = get(
    {
      agent: false,
      host: "127.0.0.1",
      path: "/workspace/http?consumer=esm",
      port: application.address.port,
    },
    (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.once("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    },
  );
  request.once("error", reject);
});

if (responseBody !== "http|consumer=esm") {
  throw new Error("HTTP application returned an unexpected workspace-consumer response.");
}

await application.shutdown();

const { createTestApplication } = await import("@rovixjs/testing");
const testApp = createTestApplication();
testApp.get("/testing-smoke", (ctx) => ctx.json({ ok: true }));
const injected = await testApp.inject("/testing-smoke");
if (injected.statusCode !== 200 || injected.json().ok !== true) {
  throw new Error("Testing package socket-free injection failed in workspace consumer.");
}
await testApp.shutdown();

for (const packageName of packageNames) {
  await import(packageName);

  let privateImportWasBlocked = false;

  try {
    await import(`${packageName}/internal`);
  } catch (error) {
    privateImportWasBlocked = error?.code === "ERR_PACKAGE_PATH_NOT_EXPORTED";
  }

  if (!privateImportWasBlocked) {
    throw new Error(`Private subpath import was not blocked for ${packageName}`);
  }
}

process.stdout.write(`Validated ${packageNames.length} workspace ESM package exports.\n`);
