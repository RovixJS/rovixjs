import type { DoctorDiagnostic, ProjectContext } from "../types.js";

export function checkDependencies(context: ProjectContext): readonly DoctorDiagnostic[] {
  const diagnostics: DoctorDiagnostic[] = [];

  const deps = (context.packageJson["dependencies"] ?? {}) as Record<string, string>;
  const devDeps = (context.packageJson["devDependencies"] ?? {}) as Record<string, string>;
  const allDeps = { ...deps, ...devDeps };

  const scope = context.packageScope;

  // 1. Core runtime requirements
  const requiredPackages = [`${scope}/core`, `${scope}/node`, `${scope}/router`];
  for (const pkg of requiredPackages) {
    if (allDeps[pkg] !== undefined) {
      diagnostics.push({
        category: "dependencies",
        file: context.packageJsonPath,
        message: `Required runtime package "${pkg}" is declared (${allDeps[pkg]}).`,
        status: "pass",
        title: `Dependency: ${pkg}`,
      });
    } else {
      diagnostics.push({
        category: "dependencies",
        file: context.packageJsonPath,
        message: `Missing required runtime package "${pkg}".`,
        remediation: `Install ${pkg} in your project: npm install ${pkg}`,
        status: "error",
        title: `Dependency: ${pkg}`,
      });
    }
  }

  // 2. Package scope consistency
  const publicRovixPackages = Object.keys(allDeps).filter((name) => name.startsWith("@rovixjs/"));
  const internalRovixPackages = Object.keys(allDeps).filter((name) =>
    name.startsWith("@rovixjs-internal/"),
  );

  if (publicRovixPackages.length > 0 && internalRovixPackages.length > 0) {
    diagnostics.push({
      category: "dependencies",
      file: context.packageJsonPath,
      message: `Mixed package scopes detected: ${publicRovixPackages.join(", ")} and ${internalRovixPackages.join(", ")}.`,
      remediation:
        "Align all RovixJS dependencies to a single package scope (@rovixjs for public releases or @rovixjs-internal for local development).",
      status: "error",
      title: "Package Scope Consistency",
    });
  } else {
    diagnostics.push({
      category: "dependencies",
      file: context.packageJsonPath,
      message: `Package scopes are consistent under "${scope}".`,
      status: "pass",
      title: "Package Scope Consistency",
    });
  }

  // 3. Optional Database Integrations
  const hasPrisma = allDeps["@prisma/client"] !== undefined || allDeps["prisma"] !== undefined;
  const hasDrizzle = allDeps["drizzle-orm"] !== undefined;
  const hasMongoose = allDeps["mongoose"] !== undefined;

  if (hasPrisma) {
    const adapterPkg = `${scope}/db-prisma`;
    if (allDeps[adapterPkg] === undefined) {
      diagnostics.push({
        category: "dependencies",
        file: context.packageJsonPath,
        message: `Prisma ORM is installed but the official adapter "${adapterPkg}" is missing.`,
        remediation: `Install the adapter: npm install ${adapterPkg}`,
        status: "warn",
        title: "Prisma Adapter Integration",
      });
    } else {
      diagnostics.push({
        category: "dependencies",
        file: context.packageJsonPath,
        message: `Prisma ORM and official adapter "${adapterPkg}" are properly paired.`,
        status: "pass",
        title: "Prisma Adapter Integration",
      });
    }
  }

  if (hasDrizzle) {
    const adapterPkg = `${scope}/db-drizzle`;
    if (allDeps[adapterPkg] === undefined) {
      diagnostics.push({
        category: "dependencies",
        file: context.packageJsonPath,
        message: `Drizzle ORM is installed but the official adapter "${adapterPkg}" is missing.`,
        remediation: `Install the adapter: npm install ${adapterPkg}`,
        status: "warn",
        title: "Drizzle Adapter Integration",
      });
    } else {
      diagnostics.push({
        category: "dependencies",
        file: context.packageJsonPath,
        message: `Drizzle ORM and official adapter "${adapterPkg}" are properly paired.`,
        status: "pass",
        title: "Drizzle Adapter Integration",
      });
    }
  }

  if (hasMongoose) {
    const adapterPkg = `${scope}/db-mongoose`;
    if (allDeps[adapterPkg] === undefined) {
      diagnostics.push({
        category: "dependencies",
        file: context.packageJsonPath,
        message: `Mongoose is installed but the official adapter "${adapterPkg}" is missing.`,
        remediation: `Install the adapter: npm install ${adapterPkg}`,
        status: "warn",
        title: "Mongoose Adapter Integration",
      });
    } else {
      diagnostics.push({
        category: "dependencies",
        file: context.packageJsonPath,
        message: `Mongoose and official adapter "${adapterPkg}" are properly paired.`,
        status: "pass",
        title: "Mongoose Adapter Integration",
      });
    }
  }

  // 4. Observability and Logging Integrations
  const observabilityPkg = `${scope}/observability`;
  if (allDeps[observabilityPkg] !== undefined) {
    diagnostics.push({
      category: "dependencies",
      file: context.packageJsonPath,
      message: `Observability package "${observabilityPkg}" is declared (${allDeps[observabilityPkg]}).`,
      status: "pass",
      title: "Observability Foundation",
    });
  }

  const hasPino = allDeps["pino"] !== undefined;
  const loggerPkg = `${scope}/logger-pino`;
  if (hasPino && allDeps[loggerPkg] === undefined) {
    diagnostics.push({
      category: "dependencies",
      file: context.packageJsonPath,
      message: `Pino is installed but the official integration "${loggerPkg}" is missing.`,
      remediation: `Install the official logger integration: npm install ${loggerPkg}`,
      status: "warn",
      title: "Pino Logger Integration",
    });
  } else if (allDeps[loggerPkg] !== undefined) {
    diagnostics.push({
      category: "dependencies",
      file: context.packageJsonPath,
      message: `Official Pino logging package "${loggerPkg}" is declared (${allDeps[loggerPkg]}).`,
      status: "pass",
      title: "Pino Logger Integration",
    });
  }

  // 5. Security & Validation Foundation
  const securityPkg = `${scope}/security`;
  const validationPkg = `${scope}/validation`;
  if (allDeps[securityPkg] !== undefined && allDeps[validationPkg] !== undefined) {
    diagnostics.push({
      category: "dependencies",
      file: context.packageJsonPath,
      message: "Security and validation foundation packages are declared.",
      status: "pass",
      title: "Security and Validation",
    });
  }

  return diagnostics;
}
