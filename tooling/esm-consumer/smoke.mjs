const packageNames = [
  "@rovixjs-internal/core",
  "@rovixjs-internal/http",
  "@rovixjs-internal/node",
  "@rovixjs-internal/router",
];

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
