// Файл задачи - Markdown в папке задач, имя «0007-<что угодно>.md»:
//
//   # 0007. Название задачи
//
//   - **Статус:** в работе
//   - **Обновлено:** 2026-09-28
//   - **Ссылка:** https://tracker.example/TASK-7   (или «-»)
//
//   ## Отчёт по дням
//
//   ### 28.09.2026
//   - Что сделано за день, для табеля.
//
// Поле ссылки в старых файлах называется «Задача» - читается так же.
// Модуль без зависимостей: его используют и сервер, и тесты.

/** Имя файла задачи: номер, дефис, остальное. */
export const TASK_FILE = /^(\d+)-.+\.md$/;

export const STATUS_LINE = /^(- \*\*Статус:\*\*[ \t]*)(.*?)(\r?)$/m;
export const UPDATED_LINE = /^(- \*\*Обновлено:\*\*[ \t]*)(.*?)(\r?)$/m;
export const TITLE_LINE = /^#\s+(?:\d+\.\s*)?(.+?)\r?$/m;

const LINK_LINE = /^[ \t]*[-*][ \t]*\*\*(?:Ссылка|Задача):\*\*[ \t]*(.*?)\r?$/m;
const H1 = /^#\s+(?:(\d+)\.\s*)?(.+?)\s*$/m;
/** Заглушка вместо ссылки: «-», тире, «нет», «без ссылки», «<ссылка>». */
const NO_LINK = /^(?:[-\u2012-\u2015]+|нет|без ссылки|n\/a|none|<[^>]*>)$/i;

export interface TaskInfo {
  /** Имя файла в папке задач. */
  file: string;
  number: string;
  title: string;
  status: string;
  updated: string;
  /** Ссылка на задачу в трекере или пусто. */
  link: string;
}

/** Номер и название из имени файла, если в нём нет заголовка. */
function fromName(file: string): { number: string; title: string } {
  const name = file.replace(/\.md$/i, "");
  const m = /^(\d+)-(?:\d{4}-\d{2}-\d{2}-)?(.+)$/.exec(name);
  return m ? { number: m[1]!, title: m[2]!.replace(/-/g, " ") } : { number: "", title: name };
}

export function parseLink(value: string): string {
  let v = value.trim();
  const md = /^\[[^\]]*\]\(([^)\s]+)\)$/.exec(v);
  if (md) v = md[1]!;
  v = v.replace(/^[<`[(]+|[>`\])]+$/g, "").trim();
  if (NO_LINK.test(v) || /^ссылка(\s|$)/i.test(v)) return "";
  return v;
}

export function parseTask(file: string, text: string): TaskInfo {
  const h1 = H1.exec(text);
  const byName = fromName(file);
  const link = LINK_LINE.exec(text);
  return {
    file,
    number: h1?.[1] ?? byName.number,
    title: h1 ? h1[2]!.trim() : byName.title,
    status: STATUS_LINE.exec(text)?.[2]?.trim() ?? "",
    updated: UPDATED_LINE.exec(text)?.[2]?.trim() ?? "",
    link: link ? parseLink(link[1]!) : "",
  };
}

/**
 * Блок раздела «## Отчёт по дням» за день day («2026-09-28»): под заголовком
 * «### 28.09.2026», «### 28.09» или «### 2026-09-28». Один день встретился
 * дважды - блоки склеиваются. Нет раздела или блока - пусто.
 */
export function dayNotes(text: string, day: string): string {
  const at = text.search(/^##[ \t]+Отч[её]т по дням[ \t]*\r?$/m);
  if (at < 0) return "";
  const rest = text.slice(at).replace(/^##[^\n]*\n/, "");
  const end = rest.search(/^##\s(?!#)/m);
  const section = end >= 0 ? rest.slice(0, end) : rest;
  const [y, m, d] = day.split("-");
  const out: string[] = [];
  let inside = false;
  for (const raw of section.split("\n")) {
    const line = raw.replace(/\r$/, "");
    const h = /^###\s+(?:(\d{1,2})\.(\d{1,2})(?:\.(\d{4}))?|(\d{4})-(\d{2})-(\d{2}))\b/.exec(line);
    if (h) {
      const hy = h[3] ?? h[4];
      const hm = (h[2] ?? h[5])!.padStart(2, "0");
      const hd = (h[1] ?? h[6])!.padStart(2, "0");
      inside = hm === m && hd === d && (hy === undefined || hy === y);
      continue;
    }
    if (/^#{1,3}\s/.test(line)) {
      inside = false;
      continue;
    }
    if (inside && line.trim()) out.push(line.trimEnd());
  }
  return out.join("\n");
}

/** «Отчёт по дням» одной строкой: пункты через пробел, каждый с точкой. */
export function notesText(notes: string, max = 600): string {
  const items: string[] = [];
  for (const line of notes.split("\n")) {
    const t = line.replace(/^\s*(?:[-*•]\s*(?:\[[ x]\]\s*)?|\d+[.)]\s*)/i, "").trim();
    if (!t) continue;
    items.push(/[.!?…]$/.test(t) ? t : `${t}.`);
  }
  return cut(items.join(" "), max);
}

export function cut(text: string, max: number): string {
  const s = String(text).replace(/\s+/g, " ").trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/** Колонка канбана по статусу: самое длинное совпадение начала с названием или вариантом. */
export interface ColumnLike {
  id: string;
  title: string;
  aliases: string[];
}

export function normalize(value: string): string {
  return value.trim().toLowerCase().replace(/ё/g, "е");
}

export function pickColumn(status: string, columns: ColumnLike[], archiveId: string): string | null {
  const value = normalize(status);
  const archive = columns.find((column) => column.id === archiveId);
  if (archive !== undefined && value.startsWith(normalize(archive.title))) return archiveId;
  let best: { id: string; length: number } | null = null;
  for (const column of columns) {
    for (const name of [column.title, ...column.aliases]) {
      const prefix = normalize(name);
      if (prefix === "" || !value.startsWith(prefix)) continue;
      if (best === null || prefix.length > best.length) best = { id: column.id, length: prefix.length };
    }
  }
  return best?.id ?? null;
}
