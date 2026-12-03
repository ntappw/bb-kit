// Что было за день - по истории тредов bb: какие треды работали, запросы
// человека, итоги ходов агента, изменённые файлы, коммиты, обращения к файлам
// задач. Дальше day.ts раскладывает это по задачам и проектам, а здесь же к
// задачам добавляются название, ссылка и «Отчёт по дням» из их файлов.

import os from "node:os";
import path from "node:path";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { collectEntries, dayRange, type DayEvent, type ThreadDay } from "./day.ts";
import type { DayEntry } from "./report.ts";
import { commitMessage } from "./shell.ts";
import { dayNotes, parseTask, TASK_FILE, type TaskInfo } from "./taskfile.ts";
import { taskMatcher, type ItemLike, type Matcher, type Touch } from "./touches.ts";

type Sdk = BbPluginApi["sdk"];
type ThreadRow = Awaited<ReturnType<Sdk["threads"]["list"]>>[number];
type EventRow = Awaited<ReturnType<Sdk["threads"]["events"]["list"]>>[number];
type EventTypes = NonNullable<Parameters<Sdk["threads"]["events"]["list"]>[0]["types"]>;

const THREADS_PAGE = 200;
const EVENTS_PAGE = 100;
/** Сколько событий до начала дня смотреть, чтобы найти задачу, с которой тред начал день. */
const LOOK_BACK = 4000;
/** Родители дочерних тредов: сколько поколений вверх подтягивать. */
const PARENT_DEPTH = 3;
const TYPES = ["client/turn/requested", "turn/started", "turn/completed", "item/started", "item/completed"] as unknown as EventTypes;
/** Ожидание человека, а не работа: время такого вызова не считаем. */
const WAITING_TOOLS = new Set(["AskUserQuestion", "ExitPlanMode"]);

type Item = ItemLike & { id?: string; text?: string };

export interface CollectOptions {
  day: string;
  /** Папка задач (уже без «~»); пусто - работа раскладывается только по проектам. */
  tasksDir: string;
  home?: string;
  signal?: AbortSignal;
  log?: (message: string) => void;
}

export interface Collected {
  entries: DayEntry[];
  threads: number;
}

export function expandHome(dir: string, home = os.homedir()): string {
  const s = dir.trim().replace(/[\\/]+$/, "");
  return s.replace(/^~(?=$|[\\/])/, home);
}

/** Имена файлов задач в папке; папки нет - пустой список. */
export async function taskFileNames(sdk: Sdk, dir: string): Promise<string[]> {
  const result = await sdk.files.listPaths({
    path: dir,
    includeFiles: true,
    includeDirectories: false,
    includeHidden: false,
    limit: 5000,
  });
  const names = new Set<string>();
  for (const entry of result.paths) {
    const name = entry.path.startsWith(`${dir}/`) ? entry.path.slice(dir.length + 1) : entry.path;
    if (!name.includes("/") && TASK_FILE.test(name)) names.add(name);
  }
  return [...names];
}

async function listThreads(
  sdk: Sdk,
  keep: (t: ThreadRow) => boolean,
  extra: { threadIds?: string[] } = {},
  signal?: AbortSignal,
): Promise<ThreadRow[]> {
  const out = new Map<string, ThreadRow>();
  for (const archived of [false, true]) {
    for (let offset = 0; ; ) {
      const page = await sdk.threads.list({ ...extra, archived, includeHidden: true, limit: THREADS_PAGE, offset, signal });
      if (!page.length) break;
      for (const t of page) if (!t.deletedAt && keep(t)) out.set(t.id, t);
      offset += page.length;
      if (extra.threadIds) break;
    }
  }
  return [...out.values()];
}

function itemOf(row: EventRow): Item | null {
  const data = (row.data ?? {}) as { item?: unknown };
  return data.item && typeof data.item === "object" ? (data.item as Item) : null;
}

function touchesOf(item: Item, matcher: Matcher | null, cwd: string): Touch[] {
  if (!matcher) return [];
  return matcher.touched(item, cwd).filter((x) => TASK_FILE.test(x.file));
}

/** События треда за день (по возрастанию) и последнее полное обращение к задаче до него. */
async function threadEvents(
  sdk: Sdk,
  thread: ThreadRow,
  range: [number, number],
  matcher: Matcher | null,
  signal?: AbortSignal,
): Promise<{ events: EventRow[]; before: ThreadDay["before"] }> {
  const [from, to] = range;
  const cwd = thread.environmentPath ?? "";
  const events: EventRow[] = [];
  let before: ThreadDay["before"] = null;
  let beforeSeq: string | undefined;
  let looked = 0;
  scan: for (;;) {
    const page = await sdk.threads.events.list({
      threadId: thread.id,
      order: "desc",
      limit: String(EVENTS_PAGE),
      types: TYPES,
      signal,
      ...(beforeSeq ? { beforeSeq } : {}),
    });
    if (!page.length) break;
    for (const row of page) {
      if (row.createdAt >= to) continue;
      if (row.createdAt >= from) {
        events.push(row);
        continue;
      }
      if (!matcher) break scan;
      if (row.type === "item/completed") {
        const item = itemOf(row);
        const full = item ? touchesOf(item, matcher, item.cwd || cwd).filter((x) => !x.peek) : [];
        if (full.length) {
          before = { t: row.createdAt, file: full[full.length - 1]!.file };
          break scan;
        }
      }
      if (++looked >= LOOK_BACK) break scan;
    }
    beforeSeq = String(page[page.length - 1]!.seq);
  }
  return { events: events.reverse(), before };
}

function promptText(data: Record<string, unknown>): string {
  if (data.initiator !== "user" || data.senderThreadId) return "";
  const input = Array.isArray(data.input) ? data.input : [];
  const text = input
    .map((x) => (x && typeof x === "object" && (x as { type?: unknown }).type === "text" ? (x as { text?: unknown }).text : ""))
    .filter((x): x is string => typeof x === "string")
    .join("\n")
    .trim();
  return text.startsWith("[bb message from thread:") ? "" : text;
}

function shortPath(file: string, cwd: string, home: string): string {
  if (cwd && file.startsWith(`${cwd}/`)) return file.slice(cwd.length + 1);
  if (home && file.startsWith(`${home}/`)) return `~${file.slice(home.length)}`;
  return file;
}

function dayEvents(rows: EventRow[], thread: ThreadRow, matcher: Matcher | null, home: string): DayEvent[] {
  const cwd = thread.environmentPath ?? "";
  const started = new Map<string, number>();
  const out: DayEvent[] = [];
  for (const row of rows) {
    const t = row.createdAt;
    const data = (row.data ?? {}) as Record<string, unknown>;
    if (row.type === "client/turn/requested") {
      const prompt = promptText(data);
      out.push(prompt ? { t, prompt } : { t });
      continue;
    }
    if (row.type === "turn/completed") {
      out.push({ t, turnEnd: true });
      continue;
    }
    const item = itemOf(row);
    if (row.type === "item/started") {
      if (item?.id) started.set(item.id, t);
      out.push({ t });
      continue;
    }
    if (row.type !== "item/completed" || !item) {
      out.push({ t });
      continue;
    }
    const e: DayEvent = { t };
    const since = item.id ? started.get(item.id) : undefined;
    if (since !== undefined && t > since && !(item.type === "toolCall" && WAITING_TOOLS.has(String(item.tool)))) {
      e.span = [since, t];
    }
    const at = item.cwd || cwd;
    switch (item.type) {
      case "agentMessage":
        if (typeof item.text === "string" && item.text.trim()) e.text = item.text.trim();
        break;
      case "fileChange": {
        const files = (item.changes ?? [])
          .map((c) => (typeof c?.path === "string" ? c.path : ""))
          .filter((f) => f && !matcher?.isTaskFile(f))
          .map((f) => shortPath(path.posix.normalize(f), cwd, home));
        if (files.length) e.files = [...new Set(files)];
        break;
      }
      case "commandExecution": {
        const commit = typeof item.command === "string" ? commitMessage(item.command) : "";
        if (commit) e.commits = [commit];
        break;
      }
      case "toolCall": {
        const args = (item.arguments && typeof item.arguments === "object" ? item.arguments : {}) as Record<string, unknown>;
        if (item.tool === "Skill" && typeof args.skill === "string") e.skills = [args.skill.replace(/^.*:/, "")];
        if (typeof args.command === "string") {
          const commit = commitMessage(args.command);
          if (commit) e.commits = [commit];
        }
        break;
      }
      default:
        break;
    }
    const touches = touchesOf(item, matcher, at);
    if (touches.length) e.touches = touches;
    out.push(e);
  }
  return out;
}

async function readTask(sdk: Sdk, dir: string, file: string, day: string): Promise<{ info: TaskInfo; notes: string }> {
  try {
    const read = await sdk.files.read({ path: `${dir}/${file}`, rootPath: dir });
    if (read.contentEncoding === "utf8") return { info: parseTask(file, read.content), notes: dayNotes(read.content, day) };
  } catch {
    // Файл удалён или переименован - название из имени.
  }
  return { info: parseTask(file, ""), notes: "" };
}

/** Записи отчёта за день: задачи и проекты bb, с данными для описаний. */
export async function collectDay(sdk: Sdk, o: CollectOptions): Promise<Collected> {
  const home = o.home ?? os.homedir();
  const range = dayRange(o.day);
  const [from, to] = range;
  const dir = o.tasksDir ? expandHome(o.tasksDir, home) : "";

  let names: string[] = [];
  if (dir) {
    try {
      names = await taskFileNames(sdk, dir);
    } catch (err) {
      o.log?.(`папка задач ${dir} не читается: ${(err as Error).message}`);
    }
  }
  const matcher = dir ? taskMatcher({ dir, home, names }) : null;

  const threads = await listThreads(sdk, (t) => t.updatedAt >= from && t.createdAt < to, {}, o.signal);
  const days: ThreadDay[] = [];
  const known = new Set<string>();
  const add = async (list: ThreadRow[]) => {
    for (const thread of list) {
      if (known.has(thread.id)) continue;
      known.add(thread.id);
      const { events, before } = await threadEvents(sdk, thread, range, matcher, o.signal);
      days.push({
        id: thread.id,
        parentId: thread.parentThreadId ?? null,
        projectId: thread.projectId ?? "",
        projectName: "",
        events: dayEvents(events, thread, matcher, home),
        before,
      });
    }
  };
  await add(threads);
  // Дочерний тред без своих обращений к задачам работает на задачу родителя:
  // родителей, которые сами в этот день не работали, тоже смотрим.
  for (let depth = 0; depth < PARENT_DEPTH; depth++) {
    const missing = [...new Set(days.map((d) => d.parentId).filter((p): p is string => !!p && !known.has(p)))];
    if (!missing.length) break;
    for (let i = 0; i < missing.length; i += 200) {
      await add(await listThreads(sdk, () => true, { threadIds: missing.slice(i, i + 200) }, o.signal));
    }
    for (const id of missing) known.add(id);
  }

  const projects = new Map<string, string>();
  try {
    for (const p of await sdk.projects.list({ includePersonal: true })) projects.set(p.id, p.name);
  } catch (err) {
    o.log?.(`список проектов не получен: ${(err as Error).message}`);
  }
  for (const d of days) d.projectName = projects.get(d.projectId) ?? "";

  const entries: DayEntry[] = [];
  for (const e of collectEntries(days)) {
    let title = e.projects[0] || projects.get(e.projectId) || "Без проекта";
    let number = "";
    let link = "";
    let notes = "";
    if (e.kind === "task") {
      const task = await readTask(sdk, dir, e.file, o.day);
      title = task.info.title;
      number = task.info.number;
      link = task.info.link;
      notes = task.notes;
    }
    entries.push({
      key: e.key,
      kind: e.kind,
      title,
      number,
      link,
      projects: e.projects,
      threads: e.threads,
      first: e.first,
      last: e.last,
      minutes: e.minutes,
      prompts: e.prompts,
      finals: e.finals,
      files: e.files,
      commits: e.commits,
      skills: e.skills,
      notes,
    });
  }
  return { entries, threads: threads.length };
}
