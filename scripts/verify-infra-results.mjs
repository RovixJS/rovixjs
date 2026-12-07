import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

const reportPath = resolve(process.argv[2] ?? ".artifacts/infra-results.json");
const raw = await readFile(reportPath, "utf8");
const report = JSON.parse(raw);

const requiredFiles = [
  "tests/infra-verification.test.ts",
  "tests/storage-redis.test.ts",
  "tests/storage-postgres.test.ts",
  "tests/jobs-redis.test.ts",
];

const results = Array.isArray(report.testResults) ? report.testResults : [];
const executedNames = results.map((entry) => String(entry.name ?? "").replaceAll("\\", "/"));

for (const file of requiredFiles) {
  if (!executedNames.some((name) => name.endsWith(file))) {
    throw new Error(`Required infrastructure test file did not execute: ${file}`);
  }
}

const passed = Number(report.numPassedTests ?? 0);
const failed = Number(report.numFailedTests ?? 0);
const pending = Number(report.numPendingTests ?? 0);
const todo = Number(report.numTodoTests ?? 0);

if (failed > 0 || pending > 0 || todo > 0 || passed < 24) {
  throw new Error(
    `Strict infra verification failed: passed=${String(passed)}, failed=${String(failed)}, skipped=${String(pending)}, todo=${String(todo)}`,
  );
}

process.stdout.write(
  `Verified live infrastructure execution: ${String(passed)} passed, 0 skipped, 0 failed across ${String(requiredFiles.length)} test files.\n`,
);
