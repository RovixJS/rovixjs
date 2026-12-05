import { createTodoApp } from "./app.js";

async function main(): Promise<void> {
  const { app, logger } = createTodoApp({
    gracefulShutdown: true,
    host: process.env["HOST"] ?? "127.0.0.1",
    port: process.env["PORT"] !== undefined ? Number(process.env["PORT"]) : 3000,
  });

  const address = await app.start();
  logger.info(`Todo API listening at http://${address.host}:${String(address.port)}`);
}

main().catch((err: unknown) => {
  console.error("Fatal Todo API startup error:", err);
  process.exitCode = 1;
});
