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

async function askLine(
  question: string,
  input: NodeJS.ReadableStream = defaultInput,
  output: NodeJS.WritableStream = defaultOutput,
): Promise<string> {
  const rl = createInterface({ input, output });
  try {
    return await rl.question(question);
  } finally {
    rl.close();
  }
}

function formatChoiceLine<T extends string>(choice: SelectChoice<T>, isSelected: boolean): string {
  const desc = choice.description ? ` ${colors.dim(choice.description)}` : "";
  if (isSelected) {
    return `  ${colors.cyan("❯")} ${colors.bold(colors.cyan(choice.label))}${desc}`;
  }
  return `    ${choice.label}${desc}`;
}

export async function selectOption<T extends string>(prompt: SelectPromptOptions<T>): Promise<T> {
  const { title, choices } = prompt;
  if (choices.length === 0) {
    throw new Error("selectOption requires at least one choice.");
  }

  const input = prompt.input ?? defaultInput;
  const output = prompt.output ?? defaultOutput;
  const initialIndex =
    prompt.defaultIndex !== undefined &&
    prompt.defaultIndex >= 0 &&
    prompt.defaultIndex < choices.length
      ? prompt.defaultIndex
      : 0;

  // Fallback for non-TTY environments (e.g. piped input)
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
    for (;;) {
      const answer = await askLine(
        `Choose [1-${String(choices.length)}] ${colors.dim(`(${String(defaultNumber)})`)}: `,
        input,
        output,
      );
      const trimmed = answer.trim();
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
  }

  let selectedIndex = initialIndex;

  const renderChoices = (isInitial: boolean): void => {
    if (!isInitial) {
      output.write(`\x1b[${String(choices.length)}A`);
    }
    for (let i = 0; i < choices.length; i++) {
      const choice = choices.at(i);
      if (choice === undefined) {
        continue;
      }
      const line = formatChoiceLine(choice, i === selectedIndex);
      output.write(`\r\x1b[2K${line}\n`);
    }
  };

  output.write(`\n${colors.bold(title)} ${colors.dim("(Use ↑/↓ arrows, Enter to select)")}\n`);
  output.write("\x1b[?25l");
  renderChoices(true);

  return await new Promise<T>((resolve, reject) => {
    let cleanedUp = false;

    const cleanup = (): void => {
      if (cleanedUp) {
        return;
      }
      cleanedUp = true;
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
      output.write("\n");
      reject(new Error(reason));
    };

    const onResize = (): void => {
      renderChoices(false);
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
      const key = typeof chunk === "string" ? chunk : chunk.toString("utf8");

      if (key === "\x03") {
        cancelPrompt("Prompt cancelled by user.");
        return;
      }

      if (key === "\r" || key === "\n" || key === "\r\n") {
        const chosen = choices.at(selectedIndex);
        if (chosen === undefined) {
          return;
        }
        cleanup();
        output.write(`\x1b[${String(choices.length + 1)}A\r\x1b[J`);
        output.write(`${colors.green("✔")} ${colors.bold(title)} ${colors.cyan(chosen.label)}\n`);
        resolve(chosen.value);
        return;
      }

      if (key === "\x1b[A" || key === "\x1bOA") {
        selectedIndex = (selectedIndex - 1 + choices.length) % choices.length;
        renderChoices(false);
        return;
      }

      if (key === "\x1b[B" || key === "\x1bOB") {
        selectedIndex = (selectedIndex + 1) % choices.length;
        renderChoices(false);
        return;
      }

      if (key === "\x1b[H" || key === "\x1bOH") {
        selectedIndex = 0;
        renderChoices(false);
        return;
      }

      if (key === "\x1b[F" || key === "\x1bOF") {
        selectedIndex = choices.length - 1;
        renderChoices(false);
        return;
      }

      const num = Number(key);
      if (key.length === 1 && Number.isInteger(num) && num >= 1 && num <= choices.length) {
        selectedIndex = num - 1;
        renderChoices(false);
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

export async function runInteractiveWizard(options: CliOptions): Promise<ProjectPlan> {
  // 1. Project name
  let projectName = options.projectName ?? "my-app";
  for (;;) {
    const answer = await askLine(
      `${colors.bold("Project name:")} ${colors.dim(`(${projectName})`)} `,
    );
    const chosen = answer.trim().length > 0 ? answer.trim() : projectName;
    const validation = validateProjectName(chosen);
    if (validation.valid) {
      projectName = chosen;
      break;
    }
    console.log(`  ${colors.red("✖")} ${validation.error ?? "Invalid project name."}`);
  }

  // 2. Starter type
  let starter: StarterType = options.starter ?? "minimal";
  if (options.starter === undefined) {
    starter = await selectOption<StarterType>({
      title: "Select a starter template:",
      choices: [
        {
          value: "minimal",
          label: "Minimal Starter",
          description: "(Stateless, zero DB dependencies)",
        },
        {
          value: "database",
          label: "Database Starter",
          description: "(With real ORM/ODM integration)",
        },
      ],
    });
  }

  // 3. Database & Dialect
  let database: DatabaseType = "none";
  let dialect: SqlDialect | undefined;

  if (starter === "database") {
    if (options.database !== undefined) {
      database = options.database;
    } else {
      database = await selectOption<Exclude<DatabaseType, "none">>({
        title: "Select database integration:",
        choices: [
          {
            value: "prisma",
            label: "Prisma",
            description: "(PostgreSQL recommended)",
          },
          {
            value: "drizzle",
            label: "Drizzle ORM",
            description: "(PostgreSQL recommended)",
          },
          {
            value: "mongoose",
            label: "Mongoose",
            description: "(MongoDB)",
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
          title: "Select SQL dialect:",
          choices: [
            {
              value: "postgresql",
              label: "PostgreSQL",
              description: "(Recommended)",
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
      title: "Select package manager:",
      defaultIndex,
      choices: [
        {
          value: "pnpm",
          label: "pnpm",
          description: detectedPm === "pnpm" ? "(Detected)" : undefined,
        },
        {
          value: "npm",
          label: "npm",
          description: detectedPm === "npm" ? "(Detected)" : undefined,
        },
        {
          value: "yarn",
          label: "yarn",
          description: detectedPm === "yarn" ? "(Detected)" : undefined,
        },
      ],
    });
  }

  // 5. Install dependencies
  let installDependencies = options.install ?? true;
  if (options.install === undefined) {
    const answer = await askLine(
      `\n${colors.bold("Install dependencies now?")} ${colors.dim("(Y/n)")}: `,
    );
    const choice = answer.trim().toLowerCase();
    installDependencies = choice === "" || choice === "y" || choice === "yes";
  }

  // 6. Initialize git
  let initializeGit = options.git ?? true;
  if (options.git === undefined) {
    const answer = await askLine(
      `${colors.bold("Initialize git repository?")} ${colors.dim("(Y/n)")}: `,
    );
    const choice = answer.trim().toLowerCase();
    initializeGit = choice === "" || choice === "y" || choice === "yes";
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
