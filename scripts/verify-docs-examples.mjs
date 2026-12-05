import { verifyDocumentationExamples } from "../tooling/docs-verification/index.mjs";

const jsonMode = process.argv.includes("--json");
const summary = await verifyDocumentationExamples();

if (jsonMode) {
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
} else {
  process.stdout.write(
    [
      `Documentation files audited: ${String(summary.docFilesCount)}`,
      `Code blocks discovered: ${String(summary.totalBlocks)} (unclassified: ${String(summary.unclassifiedCount)})`,
      `Links & anchors checked: ${String(summary.linksChecked)} (errors: ${String(summary.linkErrors.length)})`,
      `TypeScript compilations: ${String(summary.compilationsPassed)}/${String(summary.compilationsTotal)} passed`,
      `Runtime executions: ${String(summary.executionsPassed)}/${String(summary.executionsTotal)} passed`,
      `JSON blocks validated: ${String(summary.jsonTotal - summary.failedJson.length)}/${String(summary.jsonTotal)} passed`,
      `Signature/fragment AST checks: ${String(summary.syntaxTotal - summary.failedSyntax.length)}/${String(summary.syntaxTotal)} passed`,
      `CLI parity checks: ${String(summary.cliChecksPassed)}/${String(summary.cliChecksTotal)} passed`,
    ].join("\n") + "\n",
  );

  if (!summary.passed) {
    if (summary.unclassified.length > 0) {
      process.stderr.write(
        `Unclassified blocks:\n${JSON.stringify(summary.unclassified, null, 2)}\n`,
      );
    }
    if (summary.linkErrors.length > 0) {
      process.stderr.write(
        `Link/accessibility errors:\n${JSON.stringify(summary.linkErrors, null, 2)}\n`,
      );
    }
    if (summary.failedCompilations.length > 0) {
      process.stderr.write(
        `Failed compilations:\n${JSON.stringify(summary.failedCompilations, null, 2)}\n`,
      );
    }
    if (summary.failedExecutions.length > 0) {
      process.stderr.write(
        `Failed executions:\n${JSON.stringify(summary.failedExecutions, null, 2)}\n`,
      );
    }
    if (summary.failedJson.length > 0) {
      process.stderr.write(`Failed JSON blocks:\n${JSON.stringify(summary.failedJson, null, 2)}\n`);
    }
    if (summary.failedSyntax.length > 0) {
      process.stderr.write(
        `Failed syntax blocks:\n${JSON.stringify(summary.failedSyntax, null, 2)}\n`,
      );
    }
    if (summary.failedCli.length > 0) {
      process.stderr.write(`Failed CLI checks:\n${JSON.stringify(summary.failedCli, null, 2)}\n`);
    }
  }
}

if (!summary.passed) {
  process.exitCode = 1;
}
