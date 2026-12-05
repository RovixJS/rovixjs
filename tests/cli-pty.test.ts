import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { describe, expect, it } from "vitest";

const workspaceRoot = resolve(import.meta.dirname, "..");
const cliBinPath = join(workspaceRoot, "packages", "rovixjs", "bin", "rovixjs.js");

const CONPTY_CSHARP = `
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using Microsoft.Win32.SafeHandles;

public class PtyStep {
    public string waitFor { get; set; }
    public string[] send { get; set; }
}

public class RovixConPtyRunner {
    [StructLayout(LayoutKind.Sequential)]
    public struct COORD { public short X; public short Y; }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct STARTUPINFOEX {
        public int cb;
        public string lpReserved;
        public string lpDesktop;
        public string lpTitle;
        public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags;
        public short wShowWindow, cbReserved2;
        public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError, lpAttributeList;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct PROCESS_INFORMATION {
        public IntPtr hProcess, hThread;
        public int dwProcessId, dwThreadId;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct SECURITY_ATTRIBUTES {
        public int nLength;
        public IntPtr lpSecurityDescriptor;
        public int bInheritHandle;
    }

    const int PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE = 0x00020016;
    const uint EXTENDED_STARTUPINFO_PRESENT = 0x00080000;

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool CreatePipe(out SafeFileHandle hReadPipe, out SafeFileHandle hWritePipe, ref SECURITY_ATTRIBUTES lpPipeAttributes, int nSize);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern int CreatePseudoConsole(COORD size, SafeFileHandle hInput, SafeFileHandle hOutput, uint dwFlags, out IntPtr phPC);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern void ClosePseudoConsole(IntPtr hPC);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool InitializeProcThreadAttributeList(IntPtr lpAttributeList, int dwAttributeCount, int dwFlags, ref IntPtr lpSize);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool UpdateProcThreadAttribute(IntPtr lpAttributeList, uint dwFlags, IntPtr Attribute, IntPtr lpValue, IntPtr cbSize, IntPtr lpPreviousValue, IntPtr lpReturnSize);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern void DeleteProcThreadAttributeList(IntPtr lpAttributeList);

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool CreateProcess(string lpApplicationName, string lpCommandLine, IntPtr lpProcessAttributes, IntPtr lpThreadAttributes, bool bInheritHandles, uint dwCreationFlags, IntPtr lpEnvironment, string lpCurrentDirectory, ref STARTUPINFOEX lpStartupInfo, out PROCESS_INFORMATION lpProcessInformation);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern uint WaitForSingleObject(IntPtr hHandle, uint dwMilliseconds);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool GetExitCodeProcess(IntPtr hProcess, out uint lpExitCode);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool CloseHandle(IntPtr hObject);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool TerminateProcess(IntPtr hProcess, uint uExitCode);

    static string StripAnsi(string s) {
        return Regex.Replace(s, (char)27 + @"\\[[0-9;?]*[A-Za-z]", "");
    }

    public static string Run(string commandLine, string workingDir, PtyStep[] steps, int keyDelayMs) {
        var sa = new SECURITY_ATTRIBUTES { nLength = Marshal.SizeOf<SECURITY_ATTRIBUTES>(), bInheritHandle = 0 };
        SafeFileHandle inRead, inWrite, outRead, outWrite;
        CreatePipe(out inRead, out inWrite, ref sa, 0);
        CreatePipe(out outRead, out outWrite, ref sa, 0);

        IntPtr hPC;
        int hr = CreatePseudoConsole(new COORD { X = 100, Y = 30 }, inRead, outWrite, 0, out hPC);
        if (hr != 0) throw new Exception("CreatePseudoConsole failed: " + hr);

        inRead.Dispose();
        outWrite.Dispose();

        IntPtr lpSize = IntPtr.Zero;
        InitializeProcThreadAttributeList(IntPtr.Zero, 1, 0, ref lpSize);
        IntPtr attrList = Marshal.AllocHGlobal(lpSize);
        InitializeProcThreadAttributeList(attrList, 1, 0, ref lpSize);
        UpdateProcThreadAttribute(attrList, 0, (IntPtr)PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE, hPC, (IntPtr)IntPtr.Size, IntPtr.Zero, IntPtr.Zero);

        var si = new STARTUPINFOEX {
            cb = Marshal.SizeOf<STARTUPINFOEX>(),
            dwFlags = 0x00000100,
            lpAttributeList = attrList
        };
        PROCESS_INFORMATION pi;
        if (!CreateProcess(null, commandLine, IntPtr.Zero, IntPtr.Zero, false, EXTENDED_STARTUPINFO_PRESENT, IntPtr.Zero, workingDir, ref si, out pi)) {
            throw new Exception("CreateProcess failed: " + Marshal.GetLastWin32Error());
        }

        var sb = new StringBuilder();
        var readThread = new Thread(() => {
            using (var fs = new FileStream(outRead, FileAccess.Read)) {
                byte[] buf = new byte[4096];
                int n;
                try {
                    while ((n = fs.Read(buf, 0, buf.Length)) > 0) {
                        lock (sb) { sb.Append(Encoding.UTF8.GetString(buf, 0, n)); }
                    }
                } catch {}
            }
        });
        readThread.IsBackground = true;
        readThread.Start();

        using (var writer = new FileStream(inWrite, FileAccess.Write)) {
            int searchOffset = 0;
            foreach (var step in steps) {
                if (!string.IsNullOrEmpty(step.waitFor)) {
                    long deadline = DateTime.UtcNow.Ticks + TimeSpan.FromSeconds(10).Ticks;
                    while (DateTime.UtcNow.Ticks < deadline) {
                        string plain;
                        lock (sb) { plain = StripAnsi(sb.ToString()); }
                        int idx = plain.IndexOf(step.waitFor, searchOffset, StringComparison.Ordinal);
                        if (idx >= 0) {
                            searchOffset = idx + step.waitFor.Length;
                            break;
                        }
                        Thread.Sleep(25);
                    }
                    // Give raw-mode listener a brief moment to attach after prompt header renders
                    Thread.Sleep(80);
                }
                foreach (var inp in step.send) {
                    byte[] bytes = Encoding.UTF8.GetBytes(inp);
                    writer.Write(bytes, 0, bytes.Length);
                    writer.Flush();
                    Thread.Sleep(keyDelayMs);
                }
            }
        }

        uint wait = WaitForSingleObject(pi.hProcess, 15000);
        uint exitCode = 999;
        if (wait != 0) {
            TerminateProcess(pi.hProcess, 124);
        } else {
            GetExitCodeProcess(pi.hProcess, out exitCode);
        }

        ClosePseudoConsole(hPC);
        readThread.Join(1000);
        DeleteProcThreadAttributeList(attrList);
        Marshal.FreeHGlobal(attrList);
        CloseHandle(pi.hThread);
        CloseHandle(pi.hProcess);

        string captured;
        lock (sb) { captured = sb.ToString(); }
        return exitCode.ToString() + "\\n" + Convert.ToBase64String(Encoding.UTF8.GetBytes(captured));
    }
}
`;

const POSIX_PTY_PYTHON = `
import base64, fcntl, json, os, pty, re, select, struct, subprocess, sys, termios, time

payload = json.loads(sys.argv[1])
cmd = payload["cmd"]
cwd = payload["cwd"]
steps = payload["steps"]
key_delay_s = payload["keyDelayMs"] / 1000.0
ansi_re = re.compile(r"\\x1b\\[[0-9;?]*[A-Za-z]")

master, slave = pty.openpty()
fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", 30, 100, 0, 0))

proc = subprocess.Popen(
    cmd,
    cwd=cwd,
    stdin=slave,
    stdout=slave,
    stderr=slave,
    preexec_fn=os.setsid,
    close_fds=True,
)
os.close(slave)

chunks = []
def drain(timeout_s):
    end = time.monotonic() + timeout_s
    while time.monotonic() < end:
        r, _, _ = select.select([master], [], [], 0.02)
        if not r:
            continue
        try:
            data = os.read(master, 4096)
            if not data:
                break
            chunks.append(data)
        except OSError:
            break

search_offset = 0
for step in steps:
    wait_for = step.get("waitFor", "")
    if wait_for:
        deadline = time.monotonic() + 10.0
        while time.monotonic() < deadline:
            drain(0.03)
            plain = ansi_re.sub("", b"".join(chunks).decode("utf-8", "replace"))
            idx = plain.find(wait_for, search_offset)
            if idx >= 0:
                search_offset = idx + len(wait_for)
                break
        time.sleep(0.06)
    for item in step["send"]:
        os.write(master, item.encode("utf-8"))
        drain(key_delay_s)

deadline = time.monotonic() + 15.0
while proc.poll() is None and time.monotonic() < deadline:
    drain(0.05)

if proc.poll() is None:
    proc.kill()

drain(0.1)
os.close(master)
output_b64 = base64.b64encode(b"".join(chunks)).decode("ascii")
print(json.dumps({"exitCode": proc.returncode if proc.returncode is not None else 124, "outputB64": output_b64}))
`;

interface PtyStep {
  readonly waitFor: string;
  readonly send: readonly string[];
}

interface PtyRunResult {
  readonly exitCode: number;
  readonly output: string;
}

async function runCliInRealPty(
  args: readonly string[],
  cwd: string,
  steps: readonly PtyStep[],
  keyDelayMs = 80,
): Promise<PtyRunResult> {
  if (process.platform === "win32") {
    const tempDir = await mkdtemp(join(tmpdir(), "rovix-conpty-"));
    try {
      const csPath = join(tempDir, "RovixConPtyRunner.cs");
      const psPath = join(tempDir, "run.ps1");
      const payloadJsonPath = join(tempDir, "payload.json");

      const commandLine = [process.execPath, cliBinPath, ...args]
        .map((part) => (/\s/.test(part) ? `"${part}"` : part))
        .join(" ");

      await writeFile(csPath, CONPTY_CSHARP, "utf8");
      await writeFile(
        payloadJsonPath,
        JSON.stringify({ commandLine, cwd, keyDelayMs, steps }),
        "utf8",
      );

      const psScript = [
        `$ErrorActionPreference = "Stop"`,
        `Add-Type -Path "${csPath}"`,
        `$payload = Get-Content "${payloadJsonPath}" -Raw | ConvertFrom-Json`,
        `$steps = @($payload.steps | ForEach-Object { $s = New-Object PtyStep; $s.waitFor = [string]$_.waitFor; $s.send = [string[]]$_.send; $s })`,
        `$res = [RovixConPtyRunner]::Run([string]$payload.commandLine, [string]$payload.cwd, [PtyStep[]]$steps, [int]$payload.keyDelayMs)`,
        `Write-Output $res`,
      ].join("\n");
      await writeFile(psPath, psScript, "utf8");

      const result = spawnSync(
        "powershell.exe",
        ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", psPath],
        {
          encoding: "utf8",
          windowsHide: true,
        },
      );

      if (result.status !== 0) {
        throw new Error(`ConPTY harness failed: ${result.stderr || result.stdout}`);
      }

      const lines = result.stdout.trim().split(/\r?\n/);
      const exitCode = Number(lines[0] ?? "1");
      const b64 = lines[1] ?? "";
      return {
        exitCode,
        output: Buffer.from(b64, "base64").toString("utf8"),
      };
    } finally {
      await rm(tempDir, { force: true, recursive: true });
    }
  }

  const payload = JSON.stringify({
    cmd: [process.execPath, cliBinPath, ...args],
    cwd,
    keyDelayMs,
    steps,
  });
  const result = spawnSync("python3", ["-c", POSIX_PTY_PYTHON, payload], {
    encoding: "utf8",
    windowsHide: true,
  });

  if (result.status !== 0) {
    throw new Error(`POSIX PTY harness failed: ${result.stderr || result.stdout}`);
  }

  const parsed = JSON.parse(result.stdout.trim()) as { exitCode: number; outputB64: string };
  return {
    exitCode: parsed.exitCode,
    output: Buffer.from(parsed.outputB64, "base64").toString("utf8"),
  };
}

// eslint-disable-next-line no-control-regex
const ANSI_REGEX = /\x1b\[[0-9;?]*[A-Za-z]/g;
function stripAnsi(text: string): string {
  return text.replace(ANSI_REGEX, "");
}

describe("built CLI real PTY interactive navigation", () => {
  it(
    "navigates starter and package manager menus with Arrow Up/Down and scaffolds Minimal Starter",
    { timeout: 45_000 },
    async () => {
      const workDir = await mkdtemp(join(tmpdir(), "rovix-pty-minimal-"));
      try {
        const result = await runCliInRealPty(["--skip-install", "--skip-git"], workDir, [
          { send: ["pty-minimal-app\r"], waitFor: "Project name:" },
          { send: ["\x1b[B", "\x1b[A", "\r"], waitFor: "Select a starter template" },
          { send: ["\x1b[H", "\x1b[B", "\r"], waitFor: "Select your package manager" },
        ]);

        expect(result.exitCode).toBe(0);
        const plain = stripAnsi(result.output);
        expect(plain).toContain("Select a starter template");
        expect(plain).toContain("↑/↓ Navigate");
        expect(plain).toContain("✔ Project name: pty-minimal-app");
        expect(plain).toContain("✔ Select a starter template: Minimal Starter");
        expect(plain).toContain("✔ Select your package manager: npm");
        expect(result.output).toContain("\x1b[?25h");

        const projectRoot = join(workDir, "pty-minimal-app");
        expect(existsSync(join(projectRoot, "src", "app.ts"))).toBe(true);
        const pkg = JSON.parse(await readFile(join(projectRoot, "package.json"), "utf8")) as {
          name: string;
          dependencies: Record<string, string>;
        };
        expect(pkg.name).toBe("pty-minimal-app");
        expect(pkg.dependencies["@rovixjs/database"]).toBeUndefined();
      } finally {
        await rm(workDir, { force: true, recursive: true });
      }
    },
  );

  it(
    "navigates ORM/ODM, SQL dialect, and Home/End keys to scaffold Database Starter (Drizzle + MySQL)",
    { timeout: 45_000 },
    async () => {
      const workDir = await mkdtemp(join(tmpdir(), "rovix-pty-db-"));
      try {
        const result = await runCliInRealPty(["--skip-install", "--skip-git"], workDir, [
          { send: ["pty-db-app\r"], waitFor: "Project name:" },
          { send: ["\x1b[B", "\r"], waitFor: "Select a starter template" },
          { send: ["\x1b[B", "\r"], waitFor: "Select your ORM/ODM" },
          { send: ["\x1b[F", "\x1b[A", "\r"], waitFor: "Select your database" },
          { send: ["\x1b[F", "\x1b[H", "\r"], waitFor: "Select your package manager" },
        ]);

        expect(result.exitCode).toBe(0);
        const plain = stripAnsi(result.output);
        expect(plain).toContain("✔ Select a starter template: Database Starter");
        expect(plain).toContain("✔ Select your ORM/ODM: Drizzle ORM");
        expect(plain).toContain("✔ Select your database: MySQL");
        expect(plain).toContain("✔ Select your package manager: pnpm");

        const projectRoot = join(workDir, "pty-db-app");
        expect(existsSync(join(projectRoot, "drizzle.config.ts"))).toBe(true);
        const envExample = await readFile(join(projectRoot, ".env.example"), "utf8");
        expect(envExample).toContain("mysql://");
      } finally {
        await rm(workDir, { force: true, recursive: true });
      }
    },
  );

  it(
    "cancels gracefully on Ctrl+C during interactive menu and restores terminal cursor",
    { timeout: 45_000 },
    async () => {
      const workDir = await mkdtemp(join(tmpdir(), "rovix-pty-cancel-"));
      try {
        const result = await runCliInRealPty([], workDir, [
          { send: ["cancelled-app\r"], waitFor: "Project name:" },
          { send: ["\x03"], waitFor: "Select a starter template" },
        ]);

        expect(result.exitCode).not.toBe(0);
        const plain = stripAnsi(result.output);
        expect(plain).toContain("Setup cancelled.");
        expect(result.output).toContain("\x1b[?25h");
        expect(existsSync(join(workDir, "cancelled-app"))).toBe(false);
      } finally {
        await rm(workDir, { force: true, recursive: true });
      }
    },
  );

  it(
    "executes non-TTY invocation cleanly without hanging on interactive prompts",
    { timeout: 30_000 },
    async () => {
      const workDir = await mkdtemp(join(tmpdir(), "rovix-nontty-"));
      try {
        const result = spawnSync(
          process.execPath,
          [cliBinPath, "non-tty-app", "--skip-install", "--skip-git"],
          {
            cwd: workDir,
            encoding: "utf8",
            stdio: ["ignore", "pipe", "pipe"],
            windowsHide: true,
          },
        );
        expect(result.status).toBe(0);
        expect(result.stderr).not.toContain("DEP0190");
        expect(existsSync(join(workDir, "non-tty-app", "src", "app.ts"))).toBe(true);
      } finally {
        await rm(workDir, { force: true, recursive: true });
      }
    },
  );
});
