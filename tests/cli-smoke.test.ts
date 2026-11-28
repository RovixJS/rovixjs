import { mkdtemp, rm } from "node:fs/promises";
import { get } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { generateProject } from "create-rovixjs";
import { describe, expect, it } from "vitest";

function httpGetJson(url: string): Promise<{ body: Record<string, unknown>; statusCode: number }> {
  return new Promise((resolve, reject) => {
    const req = get(url, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.once("end", () => {
        try {
          const raw = Buffer.concat(chunks).toString("utf8");
          const parsed = JSON.parse(raw) as Record<string, unknown>;
          resolve({ body: parsed, statusCode: res.statusCode ?? 500 });
        } catch (err: unknown) {
          reject(err instanceof Error ? err : new Error(String(err)));
        }
      });
    });
    req.once("error", reject);
  });
}

describe("create-rovixjs end-to-end starter smoke test", () => {
  it("scaffolds Minimal Starter and boots runnable HTTP application", async () => {
    const tempParent = await mkdtemp(join(tmpdir(), "rovix-smoke-"));
    const targetDir = join(tempParent, "smoke-app");

    try {
      const result = await generateProject({
        database: "none",
        initializeGit: false,
        installDependencies: false,
        packageManager: "pnpm",
        projectName: "smoke-app",
        starter: "minimal",
        targetDirectory: targetDir,
      });

      expect(result.projectName).toBe("smoke-app");
      expect(result.filesCreated.length).toBeGreaterThan(10);

      // Dynamically import generated createApp
      const appModuleUrl = pathToFileURL(join(targetDir, "src", "app.ts")).href;
      const { createApp } = (await import(appModuleUrl)) as {
        createApp: (config: {
          corsOrigin: string;
          host: string;
          isDevelopment: boolean;
          port: number;
        }) => {
          address?: { port: number; host: string } | undefined;
          initialize: () => Promise<void>;
          shutdown: () => Promise<void>;
          state: string;
        };
      };

      const app = createApp({
        corsOrigin: "http://localhost:3000",
        host: "127.0.0.1",
        isDevelopment: true,
        port: 0,
      });

      await app.initialize();

      expect(app.state).toBe("ready");
      const port = app.address?.port;
      expect(port).toBeDefined();

      if (port === undefined) {
        throw new Error("Application port was not assigned.");
      }

      // Test /health/live
      const liveRes = await httpGetJson(`http://127.0.0.1:${port.toString()}/health/live`);
      expect(liveRes.statusCode).toBe(200);
      expect(liveRes.body["status"]).toBe("ok");

      // Test /health/ready
      const readyRes = await httpGetJson(`http://127.0.0.1:${port.toString()}/health/ready`);
      expect(readyRes.statusCode).toBe(200);
      expect(readyRes.body["status"]).toBe("ready");

      // Test /api/greeting
      const greetingRes = await httpGetJson(`http://127.0.0.1:${port.toString()}/api/greeting`);
      expect(greetingRes.statusCode).toBe(200);
      expect(greetingRes.body["message"]).toBe("Hello from RovixJS!");

      await app.shutdown();
      expect(app.state).toBe("stopped");
    } finally {
      await rm(tempParent, { force: true, recursive: true });
    }
  });
});
