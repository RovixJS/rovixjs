import { access, readdir } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

import type {
  VsCodeDefinitionProvider,
  VsCodeHost,
  VsCodeLocation,
  VsCodePosition,
  VsCodeTextDocument,
} from "./vscode-api.js";
import type { InspectReport } from "@rovixjs-internal/cli";

const FEATURE_FILE_SUFFIXES = [
  ".feature.ts",
  ".route.ts",
  ".controller.ts",
  ".service.ts",
  ".repository.ts",
  ".validator.ts",
  ".middleware.ts",
  ".guard.ts",
  ".test.ts",
  ".spec.ts",
] as const;

export interface RelatedFileCandidate {
  readonly absolutePath: string;
  readonly label: string;
  readonly role: string;
}

export function extractFeatureStem(filePath: string): string {
  const fileName = basename(filePath);
  for (const suffix of FEATURE_FILE_SUFFIXES) {
    if (fileName.endsWith(suffix)) {
      return fileName.slice(0, fileName.length - suffix.length);
    }
  }
  return fileName.replace(/\.(?:ts|mts|js|mjs)$/, "");
}

export async function findRelatedFiles(
  currentFilePath: string,
): Promise<readonly RelatedFileCandidate[]> {
  const dir = dirname(currentFilePath);
  const currentBase = basename(currentFilePath);
  const stem = extractFeatureStem(currentFilePath);

  const candidates: RelatedFileCandidate[] = [];
  let entries: string[];
  try {
    entries = await readdir(dir);
  } catch {
    return [];
  }

  for (const entry of entries.sort()) {
    if (entry === currentBase) continue;
    for (const suffix of FEATURE_FILE_SUFFIXES) {
      if (entry === `${stem}${suffix}`) {
        const full = join(dir, entry);
        try {
          await access(full);
          candidates.push({
            absolutePath: full,
            label: entry,
            role: suffix.slice(1, -3),
          });
        } catch {
          // Ignore inaccessible files
        }
        break;
      }
    }
  }

  return candidates;
}

export class RovixTokenDefinitionProvider implements VsCodeDefinitionProvider {
  private readonly host: VsCodeHost;
  private report: InspectReport | undefined;

  constructor(host: VsCodeHost) {
    this.host = host;
  }

  setReport(report: InspectReport | undefined): void {
    this.report = report;
  }

  provideDefinition(
    document: VsCodeTextDocument,
    position: VsCodePosition,
  ): VsCodeLocation | undefined {
    if (this.report === undefined) {
      return undefined;
    }

    const lineText = document.lineAt(position.line).text;
    const wordRange = document.getWordRangeAtPosition?.(position);
    let symbol = "";
    if (wordRange !== undefined) {
      symbol = document.getText(wordRange);
    } else {
      const left = lineText.slice(0, position.character).match(/[A-Za-z0-9_$]+$/)?.[0] ?? "";
      const right = lineText.slice(position.character).match(/^[A-Za-z0-9_$]+/)?.[0] ?? "";
      symbol = `${left}${right}`;
    }

    if (symbol.length === 0) {
      return undefined;
    }

    const token = this.report.tokens.find((t) => t.variableName === symbol);
    if (token !== undefined) {
      const lineIndex = Math.max(0, token.line - 1);
      return {
        range: {
          end: { character: 0, line: lineIndex },
          start: { character: 0, line: lineIndex },
        },
        uri: this.host.uriFile(join(this.report.projectRoot, token.file)),
      };
    }

    const component = this.report.components.find((c) => c.name === symbol);
    if (component !== undefined) {
      const lineIndex = Math.max(0, component.line - 1);
      return {
        range: {
          end: { character: 0, line: lineIndex },
          start: { character: 0, line: lineIndex },
        },
        uri: this.host.uriFile(join(this.report.projectRoot, component.file)),
      };
    }

    return undefined;
  }
}
