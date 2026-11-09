const packageNames = [
  "@rovixjs-internal/core",
  "@rovixjs-internal/http",
  "@rovixjs-internal/node",
  "@rovixjs-internal/router",
];

const { createApplication } = await import("@rovixjs-internal/core");
const application = createApplication({
  configuration: {
    input: { consumer: "workspace" },
    validate: (value) => value,
  },
});

await application.initialize();

if (application.state !== "ready") {
  throw new Error("Core application did not become ready in the workspace consumer.");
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
