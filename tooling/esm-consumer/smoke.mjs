const packageNames = [
  "@rovixjs-internal/core",
  "@rovixjs-internal/http",
  "@rovixjs-internal/node",
  "@rovixjs-internal/router",
];

const { createNodeHttpApplication } = await import("@rovixjs-internal/node");
const application = createNodeHttpApplication({
  configuration: {
    input: { consumer: "workspace" },
    validate: (value) => value,
  },
  handler: () => ({ body: "workspace-http", statusCode: 200 }),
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

if (responseBody !== "workspace-http") {
  throw new Error("HTTP application returned an unexpected workspace-consumer response.");
}

await application.shutdown();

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
