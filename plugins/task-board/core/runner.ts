// Описания для отчёта пишет агент одним вызовом CLI, без инструментов, MCP,
// хуков и сохранения сессии: этот вызов не попадает ни в треды bb, ни в
// завтрашний отчёт.
//
//   claude - Claude Code: claude -p, своя инструкция вместо системной;
//   codex  - Codex: codex exec в песочнице только для чтения, без своего config.toml.

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export type Engine = "claude" | "codex";

export const DEFAULT_MODEL: Record<Engine, string> = { claude: "sonnet", codex: "" };
const TIMEOUT = 4 * 60_000;

function isExecutable(file: string): boolean {
  try {
    if (!fs.statSync(file).isFile()) return false;
    if (process.platform !== "win32") fs.accessSync(file, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** Где лежит CLI: PATH, затем обычные места установки. */
export function findCli(engine: Engine, env: NodeJS.ProcessEnv = process.env, home = os.homedir()): string | null {
  const exes = process.platform === "win32" ? [`${engine}.exe`, `${engine}.cmd`] : [engine];
  const dirs = (env.PATH ?? "").split(path.delimiter).filter(Boolean);
  dirs.push(
    path.join(home, ".local", "bin"),
    path.join(home, ".claude", "local"),
    path.join(home, ".npm-global", "bin"),
    path.join(home, ".bun", "bin"),
    "/usr/local/bin",
    "/opt/homebrew/bin",
  );
  try {
    const base = path.join(home, ".nvm", "versions", "node");
    for (const v of fs.readdirSync(base).sort().reverse()) dirs.push(path.join(base, v, "bin"));
  } catch {
    // nvm нет
  }
  if (process.platform === "win32" && env.APPDATA) dirs.push(path.join(env.APPDATA, "npm"));
  for (const dir of dirs) {
    for (const exe of exes) {
      const file = path.join(dir, exe);
      if (isExecutable(file)) return file;
    }
  }
  return null;
}

interface Run {
  cli: string;
  args: string[];
  input: string;
  cwd: string;
  timeout: number;
  signal?: AbortSignal;
}

function run({ cli, args, input, cwd, timeout, signal }: Run): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const env = { ...process.env };
    // Вызов не должен считать себя вложенным в чужую сессию агента.
    for (const k of ["CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CODE_SSE_PORT", "CODEX_THREAD_ID"]) delete env[k];
    const child = spawn(cli, args, {
      cwd,
      env,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      shell: process.platform === "win32" && cli.endsWith(".cmd"),
    });
    const out: Buffer[] = [];
    const errs: Buffer[] = [];
    let done = false;
    const finish = (fn: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      fn();
    };
    const onAbort = () => {
      child.kill();
      finish(() => reject(new Error("отчёт отменён")));
    };
    const timer = setTimeout(() => {
      child.kill();
      finish(() => reject(new Error(`агент не ответил за ${Math.round(timeout / 60_000)} мин`)));
    }, timeout);
    signal?.addEventListener("abort", onAbort);
    child.stdout.on("data", (b: Buffer) => out.push(b));
    child.stderr.on("data", (b: Buffer) => errs.push(b));
    child.on("error", (err) => finish(() => reject(new Error(`не запустился ${path.basename(cli)}: ${err.message}`))));
    child.on("close", (code) =>
      finish(() =>
        resolve({
          code,
          stdout: Buffer.concat(out).toString("utf8").trim(),
          stderr: Buffer.concat(errs).toString("utf8").trim(),
        }),
      ),
    );
    child.stdin.on("error", () => undefined);
    child.stdin.end(input);
  });
}

const short = (s: string, n = 300) => (s.length > n ? `${s.slice(0, n)}…` : s);

/**
 * Спросить агента. Возвращает текст ответа; сбой - исключение с понятным текстом.
 * system - инструкция, prompt - сводка дня.
 */
export async function ask(
  engine: Engine,
  cli: string,
  system: string,
  prompt: string,
  options: { model?: string; timeout?: number; signal?: AbortSignal } = {},
): Promise<string> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bb-task-board-"));
  const timeout = options.timeout ?? TIMEOUT;
  const model = options.model || DEFAULT_MODEL[engine];
  try {
    if (engine === "claude") {
      const systemFile = path.join(dir, "system.md");
      fs.writeFileSync(systemFile, system);
      const args = [
        "-p",
        "--output-format", "json",
        "--tools", "",
        "--strict-mcp-config",
        "--setting-sources", "project",
        "--settings", '{"disableAllHooks":true}',
        "--disable-slash-commands",
        "--no-session-persistence",
        "--system-prompt-file", systemFile,
      ];
      if (model) args.push("--model", model);
      const r = await run({ cli, args, input: prompt, cwd: dir, timeout, signal: options.signal });
      let res: unknown = null;
      try {
        res = JSON.parse(r.stdout);
      } catch {
        res = null;
      }
      if (res && typeof res === "object" && !Array.isArray(res) && "result" in res) {
        const o = res as { result?: unknown; is_error?: boolean; subtype?: string };
        if (o.is_error) throw new Error(`Claude: ${short(String(o.result ?? o.subtype ?? "ошибка"), 200)}`);
        return String(o.result ?? "");
      }
      if (r.code !== 0) throw new Error(`claude завершился с кодом ${r.code}${r.stderr || r.stdout ? `: ${short(r.stderr || r.stdout)}` : ""}`);
      return r.stdout;
    }
    const outFile = path.join(dir, "answer.md");
    const args = [
      "exec",
      "--skip-git-repo-check",
      "--ephemeral",
      "--ignore-user-config",
      "--ignore-rules",
      "--sandbox", "read-only",
      "--color", "never",
      "-c", 'model_reasoning_effort="low"',
      "--output-last-message", outFile,
    ];
    if (model) args.push("--model", model);
    args.push("-");
    const r = await run({ cli, args, input: `${system}\n\n${prompt}`, cwd: dir, timeout, signal: options.signal });
    let answer = "";
    try {
      answer = fs.readFileSync(outFile, "utf8").trim();
    } catch {
      answer = "";
    }
    if (answer) return answer;
    throw new Error(`codex не ответил${r.code ? ` (код ${r.code})` : ""}${r.stderr ? `: ${short(r.stderr)}` : ""}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
