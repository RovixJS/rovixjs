import { stdin as defaultInput, stdout as defaultOutput } from "node:process";
import { createInterface } from "node:readline/promises";

import { colors } from "./diagnostics.js";
import { detectPackageManager } from "./package-manager.js";
import { resolveProjectPath, validateProjectName } from "./validator.js";

import type {
  CliOptions,
  DatabaseType,
  PackageManager,
  ProjectPlan,
  SqlDialect,
  StarterType,
} from "./types.js";

export interface SelectChoice<T extends string> {
  readonly value: T;
  readonly label: string;
  readonly description?: string | undefined;
}

export interface SelectPromptOptions<T extends string> {
  readonly title: string;
  readonly choices: readonly SelectChoice<T>[];
  readonly defaultIndex?: number | undefined;
  readonly input?: NodeJS.ReadStream | undefined;
  readonly output?: NodeJS.WriteStream | undefined;
}

type KeyToken =
  | { readonly type: "up" }
  | { readonly type: "down" }
  | { readonly type: "home" }
  | { readonly type: "end" }
  | { readonly type: "enter" }
  | { readonly type: "ctrl-c" }
  | { readonly type: "number"; readonly value: number }
  | { readonly type: "unknown" };

// eslint-disable-next-line no-control-regex
const ANSI_ESCAPE_REGEX = /\x1b\[[0-9;?]*[A-Za-z]/g;

function stripAnsi(text: string): string {
  return text.replace(ANSI_ESCAPE_REGEX, "");
}

function countPhysicalRows(lines: readonly string[], columns: number | undefined): number {
  const width = columns !== undefined && columns > 0 ? columns : Number.POSITIVE_INFINITY;
  let rows = 0;
  for (const line of lines) {
    const visibleLength = stripAnsi(line).length;
    rows += visibleLength === 0 ? 1 : Math.floor((visibleLength - 1) / width) + 1;
  }
  return rows;
}

function parseCsiToken(params: string, finalChar: string): KeyToken {
  switch (finalChar) {
    case "A":
      return { type: "up" };
    case "B":
      return { type: "down" };
    case "H":
      return { type: "home" };
    case "F":
      return { type: "end" };
    case "~":
      if (params === "1" || params === "7") {
        return { type: "home" };
      }
      if (params === "4" || params === "8") {
        return { type: "end" };
      }
      return { type: "unknown" };
    default:
      return { type: "unknown" };
  }
}

function parseSs3Token(codeChar: string): KeyToken {
  switch (codeChar) {
    case "A":
      return { type: "up" };
    case "B":
      return { type: "down" };
    case "H":
      return { type: "home" };
    case "F":
      return { type: "end" };
    default:
      return { type: "unknown" };
  }
}

export function consumeKeyTokens(buffer: string): {
  readonly tokens: readonly KeyToken[];
  readonly pending: string;
} {
  const tokens: KeyToken[] = [];
  let index = 0;

  while (index < buffer.length) {
    const ch = buffer.charAt(index);

    if (ch === "\x03") {
      tokens.push({ type: "ctrl-c" });
      index += 1;
      continue;
    }

    if (ch === "\r") {
      tokens.push({ type: "enter" });
      index += buffer.charAt(index + 1) === "\n" ? 2 : 1;
      continue;
    }

    if (ch === "\n") {
      tokens.push({ type: "enter" });
      index += 1;
      continue;
    }

    if (ch === "\x1b") {
      if (index + 1 >= buffer.length) {
        return { pending: buffer.slice(index), tokens };
      }

      const next = buffer.charAt(index + 1);
      if (next === "[") {
        let scan = index + 2;
        while (scan < buffer.length && scan - index <= 32) {
          const code = buffer.charCodeAt(scan);
          if (code >= 0x40 && code <= 0x7e) {
            const params = buffer.slice(index + 2, scan);
            const finalChar = buffer.charAt(scan);
            tokens.push(parseCsiToken(params, finalChar));
            index = scan + 1;
            break;
          }
          scan += 1;
        }
        if (scan >= buffer.length && scan - index <= 32) {
          return { pending: buffer.slice(index), tokens };
        }
        if (scan - index > 32) {
          tokens.push({ type: "unknown" });
          index += 1;
        }
        continue;
      }

      if (next === "O") {
        if (index + 2 >= buffer.length) {
          return { pending: buffer.slice(index), tokens };
        }
        tokens.push(parseSs3Token(buffer.charAt(index + 2)));
        index += 3;
        continue;
      }

      tokens.push({ type: "unknown" });
      index += 2;
      continue;
    }

    if (ch >= "1" && ch <= "9") {
      tokens.push({ type: "number", value: Number(ch) });
      index += 1;
      continue;
    }

    tokens.push({ type: "unknown" });
    index += 1;
  }

  return { pending: "", tokens };
}

async function askLine(
  question: string,
  input: NodeJS.ReadableStream = defaultInput,
  output: NodeJS.WritableStream = defaultOutput,
): Promise<string> {
  const rl = createInterface({ input, output });
  try {
    return await rl.question(question);
  } catch (error: unknown) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error("Prompt cancelled by user.", { cause: error });
    }
    throw error;
  } finally {
    rl.close();
  }
}

function buildChoiceLines<T extends string>(
  choice: SelectChoice<T>,
  isSelected: boolean,
): readonly string[] {
  const lines: string[] = [];
  if (isSelected) {
    lines.push(
      `  ${colors.cyan("❯")} ${colors.cyan("◉")} ${colors.bold(colors.cyan(choice.label))}`,
    );
  } else {
    lines.push(`    ${colors.dim("○")} ${choice.label}`);
  }
  if (choice.description !== undefined && choice.description.length > 0) {
    lines.push(`      ${colors.dim(choice.description)}`);
  }
  return lines;
}

function buildSelectMenuLines<T extends string>(
  title: string,
  choices: readonly SelectChoice<T>[],
  selectedIndex: number,
): readonly string[] {
  const cleanTitle = title.replace(/:\s*$/, "");
  const lines: string[] = ["", `  ${colors.cyan("?")} ${colors.bold(cleanTitle)}`, ""];

  for (let i = 0; i < choices.length; i++) {
    const choice = choices.at(i);
    if (choice === undefined) {
      continue;
    }
    lines.push(...buildChoiceLines(choice, i === selectedIndex));
    lines.push("");
  }

  lines.push(`  ${colors.dim("─────────────────────────────────────")}`);
  lines.push("");
  lines.push(`  ${colors.dim("↑/↓ Navigate    Enter Select    Ctrl+C Cancel")}`);

  return lines;
}

export async function selectOption<T extends string>(prompt: SelectPromptOptions<T>): Promise<T> {
  const { title, choices } = prompt;
  if (choices.length === 0) {
    throw new Error("selectOption requires at least one choice.");
  }

  const input = prompt.input ?? defaultInput;
  const output = prompt.output ?? defaultOutput;
  const cleanTitle = title.replace(/:\s*$/, "");
  const initialIndex =
    prompt.defaultIndex !== undefined &&
    prompt.defaultIndex >= 0 &&
    prompt.defaultIndex < choices.length
      ? prompt.defaultIndex
      : 0;

  // Non-TTY environments (e.g. piped input) intentionally use line-based input
  if (!input.isTTY || typeof input.setRawMode !== "function") {
    output.write(`\n${colors.bold(title)}\n`);
    for (let i = 0; i < choices.length; i++) {
      const choice = choices.at(i);
      if (choice === undefined) {
        continue;
      }
      const desc = choice.description ? ` ${colors.dim(choice.description)}` : "";
      output.write(`  ${colors.cyan(`${String(i + 1)})`)} ${choice.label}${desc}\n`);
    }

    const defaultNumber = initialIndex + 1;
    const rl = createInterface({ input, output });
    const iterator = rl[Symbol.asyncIterator]();
    try {
      for (;;) {
        output.write(
          `Choose [1-${String(choices.length)}] ${colors.dim(`(${String(defaultNumber)})`)}: `,
        );
        const next = await iterator.next();
        if (next.done) {
          throw new Error("Input stream closed before selection.");
        }
        const trimmed = next.value.trim();
        const chosenIndex = trimmed === "" ? initialIndex : Number(trimmed) - 1;
        const chosen =
          Number.isInteger(chosenIndex) && chosenIndex >= 0 ? choices.at(chosenIndex) : undefined;
        if (chosen !== undefined) {
          return chosen.value;
        }
        output.write(
          `  ${colors.red("✖")} Invalid choice. Enter a number from 1 to ${String(choices.length)}.\n`,
        );
      }
    } catch (error: unknown) {
      if (error instanceof Error && error.name === "AbortError") {
        throw new Error("Prompt cancelled by user.", { cause: error });
      }
      throw error;
    } finally {
      rl.close();
    }
  }

  let selectedIndex = initialIndex;
  let renderedPhysicalRows = 0;
  let pendingInput = "";
  let escapeTimer: ReturnType<typeof setTimeout> | undefined;

  const renderMenu = (isInitial: boolean): void => {
    const lines = buildSelectMenuLines(cleanTitle, choices, selectedIndex);
    const frame = `${lines.join("\n")}\n`;
    if (!isInitial && renderedPhysicalRows > 0) {
      output.write(`\x1b[${String(renderedPhysicalRows)}A\r\x1b[J${frame}`);
    } else {
      output.write(frame);
    }
    renderedPhysicalRows = countPhysicalRows(lines, output.columns);
  };

  output.write("\x1b[?25l");
  renderMenu(true);

  return await new Promise<T>((resolve, reject) => {
    let cleanedUp = false;

    const clearEscapeTimer = (): void => {
      if (escapeTimer !== undefined) {
        clearTimeout(escapeTimer);
        escapeTimer = undefined;
      }
    };

    const cleanup = (): void => {
      if (cleanedUp) {
        return;
      }
      cleanedUp = true;
      clearEscapeTimer();
      input.removeListener("data", onData);
      input.removeListener("end", onEnd);
      input.removeListener("error", onError);
      output.removeListener("resize", onResize);
      process.removeListener("SIGINT", onSigint);
      output.write("\x1b[?25h");
      try {
        input.setRawMode(false);
      } catch {
        // Ignore if stream is already closed
      }
      input.pause();
    };

    const cancelPrompt = (reason: string): void => {
      cleanup();
      output.write(`\n  ${colors.red("✖")} ${colors.dim("Setup cancelled.")}\n`);
      reject(new Error(reason));
    };

    const confirmSelection = (): void => {
      const chosen = choices.at(selectedIndex);
      if (chosen === undefined) {
        return;
      }
      cleanup();
      const clearPrefix =
        renderedPhysicalRows > 0 ? `\x1b[${String(renderedPhysicalRows)}A\r\x1b[J` : "\r\x1b[J";
      output.write(
        `${clearPrefix}  ${colors.green("✔")} ${colors.bold(`${cleanTitle}:`)} ${colors.cyan(chosen.label)}\n`,
      );
      resolve(chosen.value);
    };

    const processTokens = (tokens: readonly KeyToken[]): void => {
      let moved = false;

      for (const token of tokens) {
        switch (token.type) {
          case "ctrl-c":
            cancelPrompt("Prompt cancelled by user.");
            return;
          case "enter":
            confirmSelection();
            return;
          case "up":
            selectedIndex = (selectedIndex - 1 + choices.length) % choices.length;
            moved = true;
            break;
          case "down":
            selectedIndex = (selectedIndex + 1) % choices.length;
            moved = true;
            break;
          case "home":
            selectedIndex = 0;
            moved = true;
            break;
          case "end":
            selectedIndex = choices.length - 1;
            moved = true;
            break;
          case "number":
            if (token.value >= 1 && token.value <= choices.length) {
              selectedIndex = token.value - 1;
              moved = true;
            }
            break;
          case "unknown":
            break;
        }
      }

      if (moved) {
        renderMenu(false);
      }
    };

    const onResize = (): void => {
      renderMenu(false);
    };

    const onSigint = (): void => {
      cancelPrompt("Prompt cancelled by user.");
    };

    const onEnd = (): void => {
      cancelPrompt("Input stream closed before selection.");
    };

    const onError = (error: Error): void => {
      cleanup();
      output.write("\n");
      reject(error);
    };

    const onData = (chunk: Buffer | string): void => {
      clearEscapeTimer();
      const text = typeof chunk === "string" ? chunk : chunk.toString("utf8");
      const combined = `${pendingInput}${text}`;
      const { tokens, pending } = consumeKeyTokens(combined);
      pendingInput = pending;

      if (tokens.length > 0) {
        processTokens(tokens);
      }

      if (!cleanedUp && pendingInput.length > 0) {
        escapeTimer = setTimeout(() => {
          escapeTimer = undefined;
          pendingInput = "";
        }, 25);
      }
    };

    input.setRawMode(true);
    input.resume();
    input.on("data", onData);
    input.once("end", onEnd);
    input.once("error", onError);
    output.on("resize", onResize);
    process.once("SIGINT", onSigint);
  });
}

async function promptConfirm(
  label: string,
  defaultValue = true,
  input: NodeJS.ReadStream = defaultInput,
  output: NodeJS.WriteStream = defaultOutput,
): Promise<boolean> {
  const hint = defaultValue ? "(Y/n)" : "(y/N)";
  const prefix = output.isTTY
    ? `  ${colors.cyan("?")} ${colors.bold(label)} ${colors.dim(hint)}: `
    : `${colors.bold(label)} ${colors.dim(hint)}: `;
  const answer = await askLine(prefix, input, output);
  const choice = answer.trim().toLowerCase();
  const result = choice === "" ? defaultValue : choice === "y" || choice === "yes" ? true : false;

  if (output.isTTY) {
    output.write(
      `\x1b[1A\r\x1b[2K  ${colors.green("✔")} ${colors.bold(`${label}:`)} ${
        result ? colors.cyan("yes") : colors.dim("no")
      }\n`,
    );
  }
  return result;
}

export async function runInteractiveWizard(options: CliOptions): Promise<ProjectPlan> {
  // 1. Project name
  let projectName = options.projectName ?? "my-app";
  for (;;) {
    const promptLabel = defaultOutput.isTTY
      ? `  ${colors.cyan("?")} ${colors.bold("Project name:")} ${colors.dim(`(${projectName})`)} `
      : `${colors.bold("Project name:")} ${colors.dim(`(${projectName})`)} `;
    const answer = await askLine(promptLabel);
    const chosen = answer.trim().length > 0 ? answer.trim() : projectName;
    const validation = validateProjectName(chosen);
    if (validation.valid) {
      projectName = chosen;
      if (defaultOutput.isTTY) {
        defaultOutput.write(
          `\x1b[1A\r\x1b[2K  ${colors.green("✔")} ${colors.bold("Project name:")} ${colors.cyan(projectName)}\n`,
        );
      }
      break;
    }
    console.log(`  ${colors.red("✖")} ${validation.error ?? "Invalid project name."}`);
  }

  // 2. Starter type
  let starter: StarterType = options.starter ?? "minimal";
  if (options.starter === undefined) {
    starter = await selectOption<StarterType>({
      title: "Select a starter template",
      choices: [
        {
          value: "minimal",
          label: "Minimal Starter",
          description: "Stateless, zero DB dependencies",
        },
        {
          value: "database",
          label: "Database Starter",
          description: "With real ORM/ODM integration",
        },
      ],
    });
  }

  // 3. ORM/ODM & Database Dialect
  let database: DatabaseType = "none";
  let dialect: SqlDialect | undefined;

  if (starter === "database") {
    if (options.database !== undefined) {
      database = options.database;
    } else {
      database = await selectOption<Exclude<DatabaseType, "none">>({
        title: "Select your ORM/ODM",
        choices: [
          {
            value: "prisma",
            label: "Prisma",
            description: "Type-safe ORM with schema migrations",
          },
          {
            value: "drizzle",
            label: "Drizzle ORM",
            description: "Lightweight SQL ORM with zero overhead",
          },
          {
            value: "mongoose",
            label: "Mongoose",
            description: "MongoDB ODM integration",
          },
        ],
      });
    }

    // SQL dialect selection
    if (database === "prisma" || database === "drizzle") {
      if (options.dialect !== undefined) {
        dialect = options.dialect;
      } else {
        dialect = await selectOption<SqlDialect>({
          title: "Select your database",
          choices: [
            {
              value: "postgresql",
              label: "PostgreSQL",
              description: "Recommended",
            },
            { value: "mysql", label: "MySQL" },
            { value: "sqlite", label: "SQLite" },
          ],
        });
      }
    }
  }

  // 4. Package manager
  const detectedPm = detectPackageManager();
  let packageManager: PackageManager = options.packageManager ?? detectedPm;
  if (options.packageManager === undefined) {
    const defaultIndex = detectedPm === "pnpm" ? 0 : detectedPm === "npm" ? 1 : 2;
    packageManager = await selectOption<PackageManager>({
      title: "Select your package manager",
      defaultIndex,
      choices: [
        {
          value: "pnpm",
          label: "pnpm",
          description: detectedPm === "pnpm" ? "Detected" : undefined,
        },
        {
          value: "npm",
          label: "npm",
          description: detectedPm === "npm" ? "Detected" : undefined,
        },
        {
          value: "yarn",
          label: "yarn",
          description: detectedPm === "yarn" ? "Detected" : undefined,
        },
      ],
    });
  }

  // 5. Install dependencies
  let installDependencies = options.install ?? true;
  if (options.install === undefined) {
    if (defaultOutput.isTTY) {
      defaultOutput.write("\n");
    }
    installDependencies = await promptConfirm("Install dependencies now?", true);
  }

  // 6. Initialize git
  let initializeGit = options.git ?? true;
  if (options.git === undefined) {
    initializeGit = await promptConfirm("Initialize git repository?", true);
  }

  if (defaultOutput.isTTY) {
    defaultOutput.write("\n");
  }

  const targetDirectory = resolveProjectPath(projectName);

  return {
    database,
    dialect,
    dryRun: options.dryRun,
    initializeGit,
    installDependencies,
    packageManager,
    projectName,
    starter,
    targetDirectory,
  };
}
