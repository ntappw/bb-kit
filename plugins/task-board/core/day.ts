// Что агенты делали за день - по тредам bb, разложено по задачам и проектам.
//
// Тред работает на задачу, с файлом которой он последним работал целиком:
// прочитал, создал, поправил. Заглянуть в файл (peek) задачу треда не меняет;
// переключением это считается, только если следующее полное обращение - к тому
// же файлу (на задачу перешли, читая её частями) или полных обращений нет вовсе.
// Что было до первого обращения к файлу задачи (агент заводил файл, искал
// задачу), идёт задаче, с которой тред начал день. Дочерний тред без своих
// обращений работает на задачу родителя. Работа вне задач - строкой проекта bb.
//
// Модуль без зависимостей от bb: данные тредов ему готовит collect.ts.

import type { Touch } from "./touches.ts";

/** Пауза больше этой - перерыв, в активное время не идёт. */
export const GAP = 10 * 60_000;
/** Одно действие (команда, инструмент) засчитывается не дольше этого. */
export const MAX_SPAN = 60 * 60_000;

export interface DayEvent {
  t: number;
  /** Запрос человека. */
  prompt?: string;
  /** Текст агента; последний в ходе - итог хода. */
  text?: string;
  /** Конец хода. */
  turnEnd?: boolean;
  /** Изменённые файлы (кроме файлов задач). */
  files?: string[];
  commits?: string[];
  skills?: string[];
  touches?: Touch[];
  /** Действие шло с span[0] по span[1] (команда, инструмент). */
  span?: [number, number];
}

export interface ThreadDay {
  id: string;
  parentId: string | null;
  projectId: string;
  projectName: string;
  /** События за день, по возрастанию времени. */
  events: DayEvent[];
  /** Последнее полное обращение к файлу задачи до начала дня. */
  before: { t: number; file: string } | null;
}

export interface Entry {
  key: string;
  kind: "task" | "project";
  /** Файл задачи (kind = task). */
  file: string;
  projectId: string;
  /** Названия проектов bb, где шла работа. */
  projects: string[];
  threads: number;
  first: number;
  last: number;
  minutes: number;
  prompts: { t: number; text: string }[];
  finals: { t: number; text: string }[];
  files: string[];
  commits: string[];
  skills: string[];
}

interface Bucket {
  key: string;
  kind: "task" | "project";
  file: string;
  projectId: string;
  projects: Set<string>;
  threads: Set<string>;
  times: number[];
  spans: [number, number][];
  prompts: { t: number; text: string }[];
  finals: { t: number; text: string }[];
  files: Set<string>;
  commits: string[];
  skills: Set<string>;
}

function bucketOf(key: string, kind: "task" | "project", file: string, projectId: string): Bucket {
  return {
    key, kind, file, projectId,
    projects: new Set(), threads: new Set(), times: [], spans: [],
    prompts: [], finals: [], files: new Set(), commits: [], skills: new Set(),
  };
}

interface Mark {
  t: number;
  file: string;
  peek: boolean;
}

/** Обращения, которые переключают задачу треда: полные - все, peek - см. выше. */
export function counted(all: Mark[]): Mark[] {
  const worked = all.some((m) => !m.peek);
  const out: Mark[] = [];
  let next: Mark | null = null;
  for (let k = all.length - 1; k >= 0; k--) {
    const m = all[k]!;
    if (!m.peek) next = m;
    if (!m.peek || (next ? next.file === m.file : !worked)) out.push(m);
  }
  return out.reverse();
}

/** Активное время, минут: паузы до GAP между отметками и действия целиком, без наложений. */
export function activeMinutes(times: number[], spans: [number, number][] = []): number {
  const sorted = [...times].sort((a, b) => a - b);
  const intervals: [number, number][] = [];
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i]! - sorted[i - 1]! <= GAP) intervals.push([sorted[i - 1]!, sorted[i]!]);
  }
  for (const [a, b] of spans) {
    if (b > a) intervals.push([a, Math.min(b, a + MAX_SPAN)]);
  }
  intervals.sort((x, y) => x[0] - y[0]);
  let ms = 0;
  let cur: [number, number] | null = null;
  for (const iv of intervals) {
    if (cur && iv[0] <= cur[1]) {
      cur[1] = Math.max(cur[1], iv[1]);
    } else {
      if (cur) ms += cur[1] - cur[0];
      cur = [iv[0], iv[1]];
    }
  }
  if (cur) ms += cur[1] - cur[0];
  return Math.round(ms / 60_000);
}

/** Задача треда на момент t: по его меткам, иначе по родителю. */
function taskAt(
  id: string,
  t: number,
  marks: Map<string, Mark[]>,
  parents: Map<string, string | null>,
  depth = 0,
): string {
  const list = marks.get(id) ?? [];
  let file = "";
  for (const m of list) {
    if (m.t > t) break;
    file = m.file;
  }
  if (file || list.length || depth > 8) return file;
  const parent = parents.get(id);
  return parent ? taskAt(parent, t, marks, parents, depth + 1) : "";
}

export function collectEntries(threads: ThreadDay[]): Entry[] {
  const buckets = new Map<string, Bucket>();
  const bucket = (key: string, kind: "task" | "project", file: string, projectId: string) => {
    let b = buckets.get(key);
    if (!b) {
      b = bucketOf(key, kind, file, projectId);
      buckets.set(key, b);
    }
    return b;
  };
  const taskBucket = (file: string, projectId: string) => bucket(`task:${file}`, "task", file, projectId);

  // Метки тредов: до начала дня и за день.
  const marks = new Map<string, Mark[]>();
  const parents = new Map<string, string | null>();
  for (const th of threads) {
    parents.set(th.id, th.parentId);
    const all: Mark[] = [];
    if (th.before) all.push({ t: th.before.t, file: th.before.file, peek: false });
    for (const e of th.events) for (const x of e.touches ?? []) all.push({ t: e.t, file: x.file, peek: x.peek });
    all.sort((a, b) => a.t - b.t);
    marks.set(th.id, counted(all));
  }

  for (const th of threads) {
    if (!th.events.length) continue;
    const own = marks.get(th.id) ?? [];
    const start = th.events[0]!.t;
    // Задача, с которой тред начал день: на начало или первая за день.
    const firstToday = own.find((m) => m.t >= start);
    const early = bucketOf("", "project", "", th.projectId);
    const state: { last: { t: number; text: string; b: Bucket } | null } = { last: null };
    const flush = () => {
      if (!state.last) return;
      state.last.b.finals.push({ t: state.last.t, text: state.last.text });
      state.last = null;
    };
    for (const e of th.events) {
      const file = taskAt(th.id, e.t, marks, parents);
      const b = file ? taskBucket(file, th.projectId) : early;
      b.times.push(e.t);
      if (e.span) b.spans.push(e.span);
      b.projects.add(th.projectName);
      b.threads.add(th.id);
      if (e.prompt) {
        flush();
        b.prompts.push({ t: e.t, text: e.prompt });
      }
      if (e.text) state.last = { t: e.t, text: e.text, b };
      for (const f of e.files ?? []) b.files.add(f);
      for (const c of e.commits ?? []) if (!b.commits.includes(c)) b.commits.push(c);
      for (const s of e.skills ?? []) b.skills.add(s);
      if (e.turnEnd) flush();
    }
    flush();
    if (!early.times.length) continue;
    const target = firstToday
      ? taskBucket(firstToday.file, th.projectId)
      : bucket(`project:${th.projectId}`, "project", "", th.projectId);
    merge(target, early);
  }

  const out: Entry[] = [];
  for (const b of buckets.values()) {
    if (!(b.prompts.length || b.files.size || b.commits.length || b.finals.length)) continue;
    const times = [...b.times].sort((x, y) => x - y);
    out.push({
      key: b.key,
      kind: b.kind,
      file: b.file,
      projectId: b.projectId,
      projects: [...b.projects].filter(Boolean),
      threads: b.threads.size,
      first: times[0]!,
      last: times[times.length - 1]!,
      minutes: activeMinutes(times, b.spans),
      prompts: b.prompts.sort((x, y) => x.t - y.t),
      finals: b.finals.sort((x, y) => x.t - y.t),
      files: [...b.files],
      commits: b.commits,
      skills: [...b.skills],
    });
  }
  return out.sort(
    (a, b) => Number(a.kind === "project") - Number(b.kind === "project") || b.minutes - a.minutes || a.first - b.first,
  );
}

function merge(to: Bucket, from: Bucket): void {
  to.times.push(...from.times);
  to.spans.push(...from.spans);
  for (const s of from.threads) to.threads.add(s);
  to.prompts.push(...from.prompts);
  to.finals.push(...from.finals);
  for (const f of from.files) to.files.add(f);
  for (const c of from.commits) if (!to.commits.includes(c)) to.commits.push(c);
  for (const k of from.skills) to.skills.add(k);
  for (const p of from.projects) to.projects.add(p);
}

/** «2026-09-28» по местному времени. */
export function dayKey(t: number | Date): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Границы суток day («2026-09-28») по местному времени: [начало, конец). */
export function dayRange(day: string): [number, number] {
  const [y, m, d] = day.split("-").map(Number);
  const from = new Date(y!, m! - 1, d!, 0, 0, 0, 0).getTime();
  const to = new Date(y!, m! - 1, d! + 1, 0, 0, 0, 0).getTime();
  return [from, to];
}
