// Обращения агента к файлам задач - по элементам ленты треда bb: чтение файла,
// правка, команда в терминале, вызов инструмента.
//
// Полное обращение (прочитать целиком, создать, поправить) переключает тред на
// задачу; peek (часть файла, поиск: sed -n, grep, head) - так агент смотрит
// чужую задачу - не переключает.

import path from "node:path";
import { commandWords, peekKind, shellCommands, type SimpleCommand } from "./shell.ts";

export interface Touch {
  /** Имя файла в папке задач. */
  file: string;
  peek: boolean;
}

/** Элемент ленты bb (item/completed), только нужные поля. */
export interface ItemLike {
  type?: string;
  path?: string;
  changes?: { path?: string }[];
  command?: string;
  cwd?: string;
  tool?: string;
  arguments?: unknown;
}

export interface Matcher {
  dir: string;
  isTaskFile(file: string): boolean;
  /** Обращения к файлам задач в элементе, по порядку. cwd - рабочий каталог треда. */
  touched(item: ItemLike, cwd: string): Touch[];
}

const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function taskMatcher(options: { dir: string; home: string; names: readonly string[] }): Matcher {
  const home = options.home.replace(/\/+$/, "");
  const dir = path.posix.resolve(options.dir.replace(/^~(?=\/|$)/, home));
  const names = options.names;
  const tilde = dir.startsWith(home + "/") ? `~${dir.slice(home.length)}` : "";
  const marks = [dir, tilde].filter(Boolean).map(esc).join("|");
  const inCommand = new RegExp(`(?:${marks})[\\\\/]([^\\s'"\`;|&)(<>*?]+\\.md)\\b`, "g");
  // Маска (`cat ~/tasks/0007-*`): файл задачи, если под неё подходит ровно один.
  const inMask = new RegExp(`(?:${marks})[\\\\/]([^\\s'"\`;|&)(<>\\\\/]*[*?][^\\s'"\`;|&)(<>\\\\/]*)`, "g");
  // Имя или маска без каталога (`sed -n 1,60p 0007-...md`, `f=$(ls 0007-*)`).
  const bare = /(^|[\s'"`=(])([^\s'"`;|&()<>\\/=$]+\.md|[^\s'"`;|&()<>\\/=$]*[*?][^\s'"`;|&()<>\\/=$]*)(?=$|[\s'"`;|&()<>])/g;

  const absolute = (f: string, base?: string) => {
    const p = String(f).replace(/^~(?=\/|$)/, home);
    return path.posix.isAbsolute(p) ? path.posix.normalize(p) : path.posix.resolve(base || home, p);
  };
  const isTaskFile = (f: string) => {
    const abs = absolute(f);
    return path.posix.dirname(abs) === dir && abs.endsWith(".md");
  };
  const isDir = (p: string | undefined, base?: string) => !!p && absolute(p, base) === dir;
  const byMask = (mask: string) => {
    const re = new RegExp(`^${[...mask].map((ch) => (ch === "*" ? ".*" : ch === "?" ? "." : esc(ch))).join("")}$`);
    const hits = names.filter((n) => re.test(n));
    return hits.length === 1 ? hits[0]! : "";
  };
  const inFolder = (name: string) => (/[\\/]/.test(name) ? "" : name);

  /** Куски команды, которые выполняются в папке задач: от `cd` в неё до следующего `cd`. */
  const dirRanges = (commands: SimpleCommand[], length: number, cwd: string) => {
    const ranges: [number, number][] = [];
    let from = isDir(cwd) ? 0 : -1;
    for (const s of [...commands].sort((a, b) => a.from - b.from)) {
      const w = commandWords(s);
      if (!w || w[0] !== "cd") continue;
      if (from >= 0) ranges.push([from, s.from]);
      const to = w[1];
      const base = from >= 0 ? dir : cwd;
      const target = !to ? home : absolute(to, base || home);
      from = isDir(target) ? s.to : -1;
    }
    if (from >= 0) ranges.push([from, length]);
    return ranges;
  };

  const inBash = (command: string, cwd: string): Touch[] => {
    const commands = shellCommands(command);
    const hits: [number, string][] = [
      ...[...command.matchAll(inCommand)].map((m): [number, string] => [m.index ?? 0, inFolder(m[1]!)]),
      ...[...command.matchAll(inMask)].map((m): [number, string] => [m.index ?? 0, byMask(m[1]!)]),
    ];
    for (const [from, to] of dirRanges(commands, command.length, cwd)) {
      for (const m of command.slice(from, to).matchAll(bare)) {
        const name = m[2]!;
        const at = from + (m.index ?? 0) + m[1]!.length;
        hits.push([at, /[*?]/.test(name) ? byMask(name) : names.includes(name) ? name : ""]);
      }
    }
    // Имя в подстановке - что делает внешняя команда; в присваивании или в заголовке
    // цикла - что делает команда целиком.
    const whole = commands.every((s) => peekKind(s) !== false);
    return hits
      .filter((h) => h[1])
      .sort((a, b) => a[0] - b[0])
      .map(([at, name]) => {
        let own = commands
          .filter((s) => s.from <= at && at < s.to)
          .sort((a, b) => a.to - a.from - (b.to - b.from))[0];
        while (own && own.parent) own = own.parent;
        const kind = own ? peekKind(own) : null;
        return { file: name, peek: kind === null ? whole : kind };
      });
  };

  return {
    dir,
    isTaskFile,
    touched(item, cwd) {
      const out: Touch[] = [];
      const add = (f: unknown, peek: boolean) => {
        if (typeof f === "string" && f && isTaskFile(f)) out.push({ file: path.posix.basename(absolute(f)), peek });
      };
      switch (item.type) {
        case "fileRead":
          add(item.path, false);
          break;
        case "fileChange":
          for (const c of item.changes ?? []) add(c?.path, false);
          break;
        case "commandExecution":
          if (typeof item.command === "string") out.push(...inBash(item.command, item.cwd || cwd));
          break;
        case "toolCall": {
          const args = (item.arguments && typeof item.arguments === "object" ? item.arguments : {}) as Record<string, unknown>;
          const f = args.file_path ?? args.notebook_path ?? args.path;
          add(f, item.tool === "Read" && (args.offset != null || args.limit != null));
          if (typeof args.command === "string") out.push(...inBash(args.command, cwd));
          break;
        }
        default:
          break;
      }
      return out;
    },
  };
}
