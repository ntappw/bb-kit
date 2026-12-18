// Отчёт за день для табеля: строка - задача или проект, описание - 1-2
// предложения, время - фактическое и (по желанию) рабочий день, раскиданный
// по строкам пропорционально факту.
//
// Описания пишет агент без инструментов (runner.ts). Ответ
// проверяем: пустое, короткое, не по-русски или служебная пометка - по таким
// строкам переспрашиваем один раз; не вышло - простое описание: «Отчёт по дням»
// из файла задачи, иначе коммиты, запросы, число изменённых файлов.
//
// Модуль без зависимостей: его используют сервер, страница отчёта и тесты.

export interface DayEntry {
  key: string;
  kind: "task" | "project";
  /** Название задачи или проекта. */
  title: string;
  /** Номер задачи. */
  number: string;
  link: string;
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
  /** «Отчёт по дням» из файла задачи за этот день. */
  notes: string;
}

export interface ReportRow {
  key: string;
  kind: "task" | "project" | "extra";
  title: string;
  number: string;
  link: string;
  summary: string;
  /** Фактическое время, минут. */
  minutes: number;
  /** В табель, часов (если рабочий день раскидывается по строкам). */
  hours?: number;
  first?: number;
  last?: number;
  /** Простое описание, без агента. */
  simple?: boolean;
  /** Поправлено вручную. */
  edited?: boolean;
}

export type Via = "claude" | "codex" | "simple";

export interface Report {
  day: string;
  createdAt: number;
  via: Via;
  model: string;
  note: string;
  /** Рабочее время дня, минут. */
  workMinutes: number;
  /** Раскидывать рабочее время по строкам. */
  distribute: boolean;
  rows: ReportRow[];
}

/** Шаг распределения, часов: четверть часа. */
export const STEP = 0.25;
export const WORK_MINUTES = 8 * 60;
export const MAX_WORK_MINUTES = 24 * 60;
const MAX_DIGEST = 90_000;
const MAX_INSTRUCTIONS = 4000;

// ------------------------------------------------------------ Время и даты

export function hm(t: number): string {
  const d = new Date(t);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** «2 ч 30 мин», «45 мин», «3 ч». */
export function timeText(minutes: number): string {
  const m = Math.max(0, Math.round(Number(minutes) || 0));
  const h = Math.floor(m / 60);
  const rest = m % 60;
  if (!h) return `${rest} мин`;
  return rest ? `${h} ч ${rest} мин` : `${h} ч`;
}

/** «28.09.2026» из «2026-09-28». */
export function dateText(day: string): string {
  const [y, m, d] = day.split("-");
  return `${d}.${m}.${y}`;
}

/** «08:00», «7:30», «730», «8» - в минуты; не разобрали - 0. */
export function parseWorkTime(text: string): number {
  const s = String(text).trim();
  let h = 0;
  let m = 0;
  const colon = /^(\d{1,2})[:.](\d{1,2})$/.exec(s);
  if (colon) {
    h = Number(colon[1]);
    m = Number(colon[2]);
  } else if (/^\d{3,4}$/.test(s)) {
    h = Number(s.slice(0, -2));
    m = Number(s.slice(-2));
  } else if (/^\d{1,2}$/.test(s)) {
    h = Number(s);
  } else {
    return 0;
  }
  if (m >= 60) return 0;
  return workMinutesValue(h * 60 + m);
}

export function workTimeText(minutes: number): string {
  const m = workMinutesValue(minutes) || WORK_MINUTES;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

/** Рабочее время, минут: целое, не больше суток; не задано или не больше нуля - 0. */
export function workMinutesValue(minutes: unknown): number {
  const n = Math.round(Number(minutes));
  return n > 0 ? Math.min(MAX_WORK_MINUTES, n) : 0;
}

// ------------------------------------------------------------ Инструкция и сводка

export function systemPrompt(instructions = ""): string {
  const lines = [
    "Ты помогаешь заполнить таймшит за день. На входе - сводка работы агентов по задачам и проектам:",
    "запросы человека, итоги ходов агента, изменённые файлы, коммиты, а у задачи ещё и «Отчёт по дням» -",
    "что агент сам записал в файл задачи за этот день.",
    "Для каждой записи сводки напиши, что по ней сделано за день. Очень кратко:",
    "- обычно 1-2 коротких предложения, вместе не длиннее 35 слов;",
    "- больше - только если в рамках записи было несколько независимых дел: тогда по одному короткому",
    "  предложению на дело, но не больше 5;",
    "- по-русски, как пишут в таймшите: безлично, в прошедшем времени, главное - результат, а не ход работы",
    "  («Доработана выгрузка заказов: добавлены скидки», «Разобрана ошибка сохранения документа, подготовлен план»);",
    "- без технических подробностей: коды ошибок, имена полей, ключей и параметров, пути к файлам, номера",
    "  версий не нужны; названия задач, документов, модулей и подсистем - нужны;",
    "- не упоминай ИИ, агентов, ассистента, треды, сессии, скиллы и файлы задач;",
    "- summary - всегда описание сделанной работы по-русски, даже если записи похожи или пересекаются;",
    "  служебные пометки вместо описания («duplicate», «N/A», «см. выше», «-») недопустимы;",
    "- не выдумывай: только то, что видно из сводки. Если был только анализ или консультация без изменений -",
    "  так и напиши («Проанализированы ..., подготовлены вопросы ...»);",
    "- есть «Отчёт по дням» - опирайся прежде всего на него: сожми до 1-2 предложений и сверь с запросами и",
    "  итогами; нет его - описывай по запросам и итогам.",
    "Ответ - только JSON-массив без пояснений и без ```: [{\"id\": <номер записи из заголовка «### [N] ...»>,",
    "\"summary\": \"<описание>\"}], по одному элементу на каждую запись.",
  ];
  const own = String(instructions).trim().slice(0, MAX_INSTRUCTIONS);
  if (own) {
    lines.push(
      "",
      "Дополнительные указания пользователя - выполняй их; если они расходятся с правилами выше, следуй",
      "указаниям, но формат ответа сохрани:",
      own,
      "Если указания просят добавить в отчёт свою строку (например, на заданное время), добавь её в конец",
      "массива отдельным элементом: {\"title\": \"<название строки>\", \"summary\": \"<текст>\",",
      "\"minutes\": <минуты числом>, \"extra\": true}. Если строка относится к одной из записей сводки, добавь",
      "\"id\" этой записи. Шаблон даты в указаниях (например, dd.MM.yyyy) замени датой из сводки.",
      "Без такой просьбы элементов с \"extra\" не добавляй.",
    );
  }
  return lines.join("\n");
}

interface Limits {
  promptsHead: number;
  promptsTail: number;
  prompt: number;
  finals: number;
  final: number;
  files: number;
  notes: number;
}

function cut(text: string, max: number): string {
  const s = String(text).replace(/\s+/g, " ").trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function ends<T>(list: T[], head: number, tail: number): { items: T[]; skipped: number } {
  if (list.length <= head + tail) return { items: list, skipped: 0 };
  return { items: list.slice(0, head).concat(list.slice(-tail)), skipped: list.length - head - tail };
}

export function entryHead(e: DayEntry): string {
  return e.kind === "task" ? `Задача${e.number ? ` ${e.number}` : ""}: ${e.title}` : `Проект: ${e.title}`;
}

function entryDigest(e: DayEntry, id: number, lim: Limits): string {
  const out = [`### [${id}] ${entryHead(e)}`];
  if (e.link) out.push(`Ссылка: ${e.link}`);
  if (e.kind === "task" && e.projects.length) out.push(`Проекты: ${e.projects.join(", ")}`);
  out.push(`Активность: ${hm(e.first)}-${hm(e.last)}, около ${timeText(e.minutes)}, тредов: ${e.threads}`);
  if (e.notes) out.push(`Отчёт по дням из файла задачи за этот день:\n${e.notes.slice(0, lim.notes)}`);
  if (e.prompts.length) {
    const { items, skipped } = ends(e.prompts, lim.promptsHead, lim.promptsTail);
    out.push("Запросы человека:");
    items.forEach((x, i) => {
      if (skipped && i === lim.promptsHead) out.push(`- … ещё ${skipped}`);
      out.push(`- ${hm(x.t)} ${cut(x.text, lim.prompt)}`);
    });
  }
  if (e.finals.length) {
    out.push("Итоги ходов агента:");
    for (const x of e.finals.slice(-lim.finals)) out.push(`- ${hm(x.t)} ${cut(x.text, lim.final)}`);
  }
  if (e.files.length) {
    const shown = e.files.slice(0, lim.files);
    out.push(`Изменённые файлы (${e.files.length}): ${shown.join(", ")}${e.files.length > shown.length ? ", …" : ""}`);
  }
  if (e.commits.length) out.push(`Коммиты: ${e.commits.map((c) => `«${c}»`).join("; ")}`);
  if (e.skills.length) out.push(`Скиллы: ${e.skills.join(", ")}`);
  return out.join("\n");
}

/** Сводка дня для агента; ids - номера записей; не влезает - ужимаем подробности. */
export function digest(day: string, entries: DayEntry[], ids?: number[]): string {
  let lim: Limits = { promptsHead: 6, promptsTail: 14, prompt: 400, finals: 12, final: 700, files: 25, notes: 1500 };
  let text = "";
  for (let i = 0; i < 4; i++) {
    const head = `Дата: ${dateText(day)}. Записей: ${entries.length}.`;
    text = [head, ...entries.map((e, k) => entryDigest(e, ids ? ids[k]! : k + 1, lim))].join("\n\n");
    if (text.length <= MAX_DIGEST) break;
    lim = {
      promptsHead: Math.max(2, lim.promptsHead >> 1),
      promptsTail: Math.max(4, lim.promptsTail >> 1),
      prompt: Math.max(150, lim.prompt >> 1),
      finals: Math.max(3, lim.finals >> 1),
      final: Math.max(200, lim.final >> 1),
      files: Math.max(8, lim.files >> 1),
      notes: Math.max(300, lim.notes >> 1),
    };
  }
  return text.length > MAX_DIGEST ? `${text.slice(0, MAX_DIGEST)}\n…` : text;
}

// ------------------------------------------------------------ Ответ агента

export interface AnswerItem {
  id: number | null;
  title: string;
  summary: string;
  extra: boolean;
  minutes: number;
}

export class BadAnswer extends Error {}

export function parseAnswer(text: string): AnswerItem[] {
  const s = String(text ?? "").replace(/```(?:json)?/gi, "");
  const a = s.indexOf("[");
  const b = s.lastIndexOf("]");
  if (a < 0 || b <= a) throw new BadAnswer("ответ не таблицей");
  let arr: unknown;
  try {
    arr = JSON.parse(s.slice(a, b + 1));
  } catch {
    throw new BadAnswer("ответ не JSON");
  }
  if (!Array.isArray(arr)) throw new BadAnswer("ответ не таблицей");
  const out: AnswerItem[] = [];
  for (const x of arr) {
    if (!x || typeof x !== "object") continue;
    const o = x as Record<string, unknown>;
    if (!o.summary) continue;
    const id = Number(o.id);
    out.push({
      id: Number.isInteger(id) && id > 0 ? id : null,
      title: String(o.title ?? o.project ?? "").trim(),
      summary: String(o.summary).replace(/\s+/g, " ").trim(),
      extra: o.extra === true,
      minutes: Math.min(MAX_WORK_MINUTES, Math.max(0, Math.round(Number(o.minutes) || 0))),
    });
  }
  return out;
}

/** Служебные пометки вместо описания. */
const PLACEHOLDER = /^(?:duplicate|dup\b|n\/?a\b|none\b|null\b|undefined\b|todo\b|tbd\b|same\b|see\b|дубл|см\.?\s|то же|аналогично|нет данных)/i;

/**
 * Годится ли описание в таймшит: не служебная пометка, не короче 15 символов и
 * 2 слов, по-русски (кириллицы среди букв - не меньше половины).
 */
export function usable(summary: string): boolean {
  const s = String(summary ?? "").replace(/\s+/g, " ").trim();
  if (s.length < 15 || PLACEHOLDER.test(s)) return false;
  if (s.split(" ").filter((w) => /[\p{L}\d]/u.test(w)).length < 2) return false;
  const letters = (s.match(/\p{L}/gu) ?? []).length;
  const cyrillic = (s.match(/[\u0400-\u04FF]/g) ?? []).length;
  return cyrillic * 2 >= letters;
}

/** Описания по записям: по id, иначе по порядку (если длины совпали). */
export function matchAnswer(ids: number[], answer: AnswerItem[]): string[] {
  const own = answer.filter((x) => !x.extra);
  const byId = new Map(own.filter((x) => x.id !== null).map((x) => [x.id!, x.summary]));
  const sameLength = own.length === ids.length;
  return ids.map((id, i) => byId.get(id) ?? (sameLength ? own[i]!.summary : ""));
}

// ------------------------------------------------------------ Простое описание

function firstSentence(text: string): string {
  const s = String(text).replace(/\s+/g, " ").trim();
  const m = /^(.{12,}?[.!?])(\s|$)/.exec(s);
  return cut(m ? m[1]! : s, 140);
}

function notesLine(notes: string): string {
  const items: string[] = [];
  for (const line of notes.split("\n")) {
    const t = line.replace(/^\s*(?:[-*•]\s*(?:\[[ x]\]\s*)?|\d+[.)]\s*)/i, "").trim();
    if (!t) continue;
    items.push(/[.!?…]$/.test(t) ? t : `${t}.`);
  }
  return cut(items.join(" "), 600);
}

/** Описание без агента: «Отчёт по дням», иначе коммиты, запросы, число изменённых файлов. */
export function simpleSummary(e: DayEntry): string {
  const own = notesLine(e.notes);
  if (own) return own;
  const parts: string[] = [];
  if (e.commits.length) {
    parts.push(`Сделано: ${e.commits.slice(0, 3).join("; ")}${e.commits.length > 3 ? ` и ещё ${e.commits.length - 3}` : ""}.`);
  }
  const asks: string[] = [];
  for (const x of e.prompts) {
    if (x.text.length < 15) continue;
    const s = firstSentence(x.text);
    if (!asks.includes(s)) asks.push(s);
    if (asks.length >= 2) break;
  }
  if (asks.length && !parts.length) parts.push(`Задачи: ${asks.map((q) => `«${q.replace(/[.!?]$/, "")}»`).join("; ")}.`);
  if (e.files.length) parts.push(`Изменено файлов: ${e.files.length}.`);
  if (!parts.length) parts.push("Консультации и анализ без изменений в файлах.");
  return parts.join(" ");
}

// ------------------------------------------------------------ Сборка отчёта

export type Ask = (system: string, prompt: string) => Promise<string>;

export interface BuildOptions {
  day: string;
  agents: { ask: Ask; via: Exclude<Via, "simple">; model: string }[];
  signal?: AbortSignal;
  instructions: string;
  workMinutes: number;
  distribute: boolean;
  log?: (message: string) => void;
}

function baseRow(e: DayEntry): ReportRow {
  return {
    key: e.key,
    kind: e.kind,
    title: e.title,
    number: e.number,
    link: e.link,
    summary: "",
    minutes: e.minutes,
    first: e.first,
    last: e.last,
    simple: true,
  };
}

export async function buildReport(entries: DayEntry[], o: BuildOptions): Promise<Report> {
  const report: Report = {
    day: o.day,
    createdAt: Date.now(),
    via: "simple",
    model: "",
    note: "",
    workMinutes: workMinutesValue(o.workMinutes) || WORK_MINUTES,
    distribute: o.distribute,
    rows: entries.map(baseRow),
  };
  if (!entries.length) {
    report.note = "За этот день агенты ни над чем не работали.";
    return report;
  }
  let extra: AnswerItem[] = [];
  for (const { ask, via, model } of o.agents) {
    o.signal?.throwIfAborted();
    report.note = "";
    const own = o.instructions.trim();
    const system = systemPrompt(own);
    const askAbout = async (idx: number[]) => {
      o.signal?.throwIfAborted();
      const ids = idx.map((i) => i + 1);
      const answer = parseAnswer(await ask(system, digest(o.day, idx.map((i) => entries[i]!), ids)));
      return { summaries: matchAnswer(ids, answer), extra: own ? answer.filter((x) => x.extra) : [] };
    };
    try {
      const all = entries.map((_, i) => i);
      let got: string[];
      let added: AnswerItem[] = [];
      try {
        const first = await askAbout(all);
        got = first.summaries;
        added = first.extra;
      } catch (err) {
        // Сбой вызова (нет сети, тайм-аут, лимиты) не переспрашиваем; ответ не по делу - переспрашиваем.
        if (!(err instanceof BadAnswer)) throw err;
        o.log?.(`отчёт ${o.day}: ${err.message} - переспрашиваю`);
        got = entries.map(() => "");
      }
      const retry = got.map((s, i) => (usable(s) ? -1 : i)).filter((i) => i >= 0);
      if (retry.length) {
        try {
          const again = await askAbout(retry);
          retry.forEach((i, j) => {
            if (usable(again.summaries[j]!)) got[i] = again.summaries[j]!;
          });
          if (!added.length && retry.length === entries.length) added = again.extra;
        } catch (err) {
          o.log?.(`отчёт ${o.day}: повторный вопрос не удался - ${(err as Error).message}`);
        }
      }
      got.forEach((s, i) => {
        if (!usable(s)) return;
        report.rows[i]!.summary = s;
        report.rows[i]!.simple = false;
      });
      const missing = report.rows.filter((r) => r.simple).length;
      if (missing === report.rows.length) {
        report.note = "Простые описания: агент дважды ответил не по делу.";
      } else {
        report.via = via;
        report.model = model;
        if (missing) report.note = `Агент не описал строк: ${missing} - для них простое описание.`;
        extra = added;
      }
    } catch (err) {
      report.note = `Простые описания: ${(err as Error).message}.`;
    }
    o.signal?.throwIfAborted();
    if (report.via !== "simple") break;
    o.log?.(`отчёт ${o.day}: ${via}: ${report.note}`);
  }
  entries.forEach((e, i) => {
    if (!report.rows[i]!.summary) report.rows[i]!.summary = simpleSummary(e);
  });
  for (const x of extra) report.rows.push(extraRow(x, entries, report.rows));
  if (report.distribute) distribute(report.rows, report.workMinutes / 60);
  return report;
}

/** Своя строка по указаниям: время - из указаний; относится к записи - её название и ссылка. */
function extraRow(x: AnswerItem, entries: DayEntry[], rows: ReportRow[]): ReportRow {
  const of = x.id !== null ? entries[x.id - 1] : undefined;
  return {
    key: `extra:${rows.length}`,
    kind: "extra",
    title: x.title || (of ? of.title : "Дополнительно"),
    number: of ? of.number : "",
    link: of ? of.link : "",
    summary: x.summary,
    minutes: x.minutes,
  };
}

// ------------------------------------------------------------ Часы в табель

/**
 * Раскинуть рабочий день (hours) по строкам пропорционально фактическому времени -
 * row.hours, кратно step, в сумме ровно hours (метод наибольших остатков). Свои
 * строки по указаниям (extra) идут своим временем, день делят остальные. Остаток
 * меньше step достаётся самой большой строке.
 */
export function distribute(rows: ReportRow[], hours: number, step = STEP): ReportRow[] {
  const fixed = rows.filter((r) => r.kind === "extra");
  const shared = rows.filter((r) => r.kind !== "extra");
  for (const r of fixed) r.hours = Math.round((Math.max(0, Number(r.minutes) || 0) / 60) * 10000) / 10000;
  if (!shared.length) return rows;
  const rest = Math.max(0, hours - fixed.reduce((a, r) => a + (r.hours ?? 0), 0));
  const units = Math.floor(rest / step + 1e-9);
  const weights = shared.map((r) => Math.max(0, Number(r.minutes) || 0));
  const total = weights.reduce((a, b) => a + b, 0);
  const exact = weights.map((w) => (total ? (w / total) * units : units / shared.length));
  const whole = exact.map(Math.floor);
  let left = units - whole.reduce((a, b) => a + b, 0);
  const order = exact
    .map((x, i) => ({ i, rest: x - Math.floor(x) }))
    .sort((a, b) => b.rest - a.rest || weights[b.i]! - weights[a.i]!);
  for (const { i } of order) {
    if (left <= 0) break;
    whole[i]!++;
    left--;
  }
  shared.forEach((r, i) => {
    r.hours = Math.round(whole[i]! * step * 100) / 100;
  });
  const tail = rest - units * step;
  if (tail > 1e-9) {
    const big = shared.reduce((x, r) => ((r.hours ?? 0) > (x.hours ?? 0) ? r : x), shared[0]!);
    big.hours = Math.round(((big.hours ?? 0) + tail) * 10000) / 10000;
  }
  return rows;
}

/** Применить рабочее время и распределение к отчёту заново. */
export function respread(report: Report): Report {
  if (report.distribute) {
    distribute(report.rows, (workMinutesValue(report.workMinutes) || WORK_MINUTES) / 60);
  } else {
    for (const r of report.rows) delete r.hours;
  }
  return report;
}

// ------------------------------------------------------------ Копирование

const cell = (s: unknown) => String(s ?? "").replace(/[\t\r\n]+/g, " ").trim();

export function rowTitle(r: ReportRow): string {
  return r.kind === "task" && r.number ? `${r.number}. ${r.title}` : r.title;
}

interface Column {
  title: string;
  get: (r: ReportRow) => string;
}

export function columns(report: Report): Column[] {
  const cols: Column[] = [{ title: "Задача", get: rowTitle }];
  if (report.rows.some((r) => r.link)) cols.push({ title: "Ссылка", get: (r) => r.link });
  cols.push({ title: "Что сделано", get: (r) => r.summary });
  cols.push({ title: "Факт", get: (r) => timeText(r.minutes) });
  if (report.distribute) cols.push({ title: "В табель", get: (r) => timeText((r.hours ?? 0) * 60) });
  return cols;
}

/** Для Excel и таблиц: вставляется построчно, по ячейкам. */
export function toTsv(report: Report, header = true): string {
  const cols = columns(report);
  const rows = report.rows.map((r) => cols.map((c) => cell(c.get(r))).join("\t"));
  return (header ? [cols.map((c) => c.title).join("\t")] : []).concat(rows).join("\n");
}

export function toMarkdown(report: Report): string {
  const cols = columns(report);
  const esc = (s: string) => cell(s).replace(/\|/g, "\\|");
  return [
    `| ${cols.map((c) => c.title).join(" | ")} |`,
    `|${cols.map(() => "---").join("|")}|`,
    ...report.rows.map((r) => `| ${cols.map((c) => esc(c.get(r))).join(" | ")} |`),
  ].join("\n");
}
