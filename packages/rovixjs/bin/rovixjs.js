#!/usr/bin/env node
import { runCli } from "../dist/index.js";

runCli(process.argv.slice(2)).catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  if (message === "Prompt cancelled by user.") {
    process.exit(130);
  }
  console.error(message);
  process.exit(1);
});
