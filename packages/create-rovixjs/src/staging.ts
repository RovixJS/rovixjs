import { randomUUID } from "node:crypto";
import { access, mkdir, readFile, readdir, rename, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";

export interface StagingSession {
  readonly stagingDirectory: string;
  readonly destinationDirectory: string;
  readonly cleanup: () => Promise<void>;
  readonly publish: () => Promise<void>;
}

const activeCleanups = new Set<() => Promise<void>>();

let signalHandlersRegistered = false;

function registerProcessSignalHandlers(): void {
  if (signalHandlersRegistered) {
    return;
  }
  signalHandlersRegistered = true;

  const handleSignal = (signal: string): void => {
    const cleanups = Array.from(activeCleanups);
    activeCleanups.clear();
    void Promise.all(cleanups.map((fn) => fn().catch(() => {}))).finally(() => {
      process.stderr.write(`\nReceived ${signal}. Staging directory cleaned up.\n`);
      process.exit(130);
    });
  };

  process.once("SIGINT", () => {
    handleSignal("SIGINT");
  });
  process.once("SIGTERM", () => {
    handleSignal("SIGTERM");
  });
}

export async function createStagingSession(destinationDirectory: string): Promise<StagingSession> {
  registerProcessSignalHandlers();

  const parentDirectory = dirname(destinationDirectory);

  // Ensure parent directory exists so staging can be created inside the same filesystem volume
  await mkdir(parentDirectory, { recursive: true });

  const stagingDirectoryName = `.rovixjs-staging-${randomUUID().slice(0, 8)}`;
  const stagingDirectory = join(parentDirectory, stagingDirectoryName);

  await mkdir(stagingDirectory, { mode: 0o700, recursive: true });

  let published = false;
  let cleaned = false;

  const cleanup = async (): Promise<void> => {
    if (cleaned || published) {
      return;
    }
    cleaned = true;
    activeCleanups.delete(cleanup);
    try {
      await rm(stagingDirectory, { force: true, recursive: true });
    } catch {
      // Ignored during shutdown/cleanup
    }
  };

  activeCleanups.add(cleanup);

  const publish = async (): Promise<void> => {
    if (cleaned) {
      throw new Error("Cannot publish a staging session that has already been cleaned up.");
    }
    if (published) {
      return;
    }

    try {
      // On Windows (and some platforms), fs.rename fails with EPERM if destinationDirectory already exists,
      // even when it is completely empty. If destinationDirectory exists, verify it is empty
      // and remove it immediately prior to rename to ensure atomic cross-platform publication.
      try {
        const destStat = await stat(destinationDirectory);
        if (destStat.isDirectory()) {
          const entries = await readdir(destinationDirectory);
          if (entries.length > 0) {
            throw new Error(
              `Destination directory "${destinationDirectory}" exists and is not empty.`,
            );
          }
          await rm(destinationDirectory, { force: true, recursive: true });
        }
      } catch (err: unknown) {
        if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
          throw err;
        }
      }

      // Because stagingDirectory and destinationDirectory are siblings in parentDirectory,
      // fs.rename performs an atomic pointer update on POSIX and supported filesystems.
      await rename(stagingDirectory, destinationDirectory);
      published = true;
      activeCleanups.delete(cleanup);
    } catch (cause: unknown) {
      await cleanup();
      const message = cause instanceof Error ? cause.message : String(cause);
      throw new Error(
        `Failed to atomically publish project from staging to destination: ${message}. ` +
          `Staging was cleaned up safely to prevent leaving an incomplete project.`,
        { cause },
      );
    }
  };

  return {
    cleanup,
    destinationDirectory,
    publish,
    stagingDirectory,
  };
}

export async function verifyStagingIntegrity(
  stagingDirectory: string,
  requiredRelativePaths: readonly string[],
): Promise<void> {
  // 1. Verify required files exist
  for (const relPath of requiredRelativePaths) {
    const fullPath = join(stagingDirectory, relPath);
    try {
      await access(fullPath);
    } catch {
      throw new Error(
        `Staging integrity verification failed: required file "${relPath}" was not generated in staging.`,
      );
    }
  }

  // 2. Verify package.json syntax & required fields
  const packageJsonPath = join(stagingDirectory, "package.json");
  const packageJsonText = await readFile(packageJsonPath, "utf8");
  let manifest: Record<string, unknown>;
  try {
    manifest = JSON.parse(packageJsonText) as Record<string, unknown>;
  } catch (cause) {
    throw new Error(
      `Staging integrity verification failed: generated package.json is invalid JSON.`,
      { cause },
    );
  }

  if (typeof manifest["name"] !== "string" || manifest["name"].length === 0) {
    throw new Error(
      `Staging integrity verification failed: package.json missing required "name" field.`,
    );
  }

  if (manifest["type"] !== "module") {
    throw new Error(
      `Staging integrity verification failed: package.json must have "type": "module".`,
    );
  }

  // 3. Verify tsconfig.json syntax
  const tsconfigPath = join(stagingDirectory, "tsconfig.json");
  const tsconfigText = await readFile(tsconfigPath, "utf8");
  try {
    JSON.parse(tsconfigText);
  } catch (cause) {
    throw new Error(
      `Staging integrity verification failed: generated tsconfig.json is invalid JSON.`,
      { cause },
    );
  }
}
