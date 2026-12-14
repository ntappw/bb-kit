// Task Board - канбан по файлам задач и отчёт за день.
//
// Доска. Карточка - файл NNNN-*.md в папке задач. Колонку выбирает строка
// «- **Статус:** <значение>»: побеждает колонка, чьё название (или вариант)
// дольше всех совпадает с началом значения. Перенос карточки переписывает эту
// строку названием колонки и ставит в «- **Обновлено:**» сегодняшнюю дату.
// Колонки и ручной порядок карточек - в хранилище плагина, статус - только в
// файле. Архив - встроенная скрытая колонка, её название - настройка
// archiveStatus.
//
// Отчёт за день. Строка - задача (тред работал с её файлом) или проект bb
// (работа вне задач). Данные - из истории тредов bb (core/collect.ts),
// описания - одним вызовом Claude Code или Codex без инструментов
// (core/runner.ts), без них - из «Отчёт по дням» файла задачи. Отчёт хранится
// по дням; правки строк вручную при пересборке сохраняются.

import { randomUUID } from "node:crypto";
import { cliCommand, defineCli, defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { collectDay, expandHome, taskFileNames } from "./core/collect.ts";
import { dayKey } from "./core/day.ts";
import {
  buildReport,
  parseWorkTime,
  respread,
  toMarkdown,
  toTsv,
  workMinutesValue,
  WORK_MINUTES,
  type Report,
  type Via,
} from "./core/report.ts";
import { ask as askAgent, DEFAULT_MODEL, findCli, type Engine } from "./core/runner.ts";
import { matchTasks, mentionContext, taskLabel, type TaskEntry } from "./core/search.ts";
import { parseTask, pickColumn, STATUS_LINE, UPDATED_LINE } from "./core/taskfile.ts";

const columnSchema = z.object({
  id: z.string().min(1).max(64),
  title: z.string().trim().min(1).max(80),
  aliases: z.array(z.string().trim().min(1).max(80)).max(20),
});
export type Column = z.infer<typeof columnSchema>;

const cardSchema = z.object({
  file: z.string(),
  number: z.string(),
  title: z.string(),
  status: z.string(),
  updated: z.string(),
  link: z.string(),
  columnId: z.string().nullable(),
  sha256: z.string(),
});
export type Card = z.infer<typeof cardSchema>;

const boardSchema = z.object({
  tasksDir: z.string(),
  hostId: z.string().nullable(),
  archive: columnSchema,
  columns: z.array(columnSchema),
  cards: z.array(cardSchema),
  error: z.string().nullable(),
});
export type Board = z.infer<typeof boardSchema>;

const fileNameSchema = z.string().regex(/^[^/\\]+\.md$/, "Нужно имя файла задачи");
const daySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Нужна дата ГГГГ-ММ-ДД");

const reportRowSchema = z.object({
  key: z.string(),
  kind: z.enum(["task", "project", "extra"]),
  title: z.string(),
  number: z.string(),
  link: z.string(),
  summary: z.string(),
  minutes: z.number(),
  hours: z.number().optional(),
  first: z.number().optional(),
  last: z.number().optional(),
  simple: z.boolean().optional(),
  edited: z.boolean().optional(),
});

const reportSchema = z.object({
  day: z.string(),
  createdAt: z.number(),
  via: z.enum(["claude", "codex", "simple"]),
  model: z.string(),
  note: z.string(),
  workMinutes: z.number(),
  distribute: z.boolean(),
  rows: z.array(reportRowSchema),
});

const reportStateSchema = z.object({
  day: z.string(),
  today: z.string(),
  report: reportSchema.nullable(),
  building: z.boolean(),
  startedAt: z.number().nullable(),
  error: z.string().nullable(),
  /** Дни, за которые есть отчёт, новые первыми. */
  days: z.array(z.string()),
  /** Чем будут писаться описания. */
  engine: z.string(),
  workMinutes: z.number(),
  distribute: z.boolean(),
  /** Свои указания агенту, который пишет описания. */
  instructions: z.string(),
});
export type ReportState = z.infer<typeof reportStateSchema>;

const foundTaskSchema = z.object({
  file: z.string(),
  number: z.string(),
  title: z.string(),
  status: z.string(),
  updated: z.string(),
  link: z.string(),
  archived: z.boolean(),
  /** Подпись плашки упоминания. */
  label: z.string(),
});
export type FoundTask = z.infer<typeof foundTaskSchema>;

export const rpcContract = defineRpcContract({
  task_search: {
    input: z.object({ query: z.string().max(2000) }),
    output: z.object({ tasks: z.array(foundTaskSchema), error: z.string().nullable() }),
  },
  board_get: {
    input: z.null(),
    output: boardSchema,
  },
  columns_set: {
    input: z.object({ columns: z.array(columnSchema).max(30) }),
    output: z.object({ columns: z.array(columnSchema) }),
  },
  column_new_id: {
    input: z.null(),
    output: z.object({ id: z.string() }),
  },
  card_move: {
    input: z.object({
      file: fileNameSchema,
      columnId: z.string(),
      // Файлы целевой колонки в новом порядке, перенесённый - тоже.
      columnFiles: z.array(fileNameSchema).max(5000),
      expectedSha256: z.string(),
    }),
    output: z.object({ status: z.string() }),
  },
  report_get: {
    input: z.object({ day: daySchema.nullable() }),
    output: reportStateSchema,
  },
  report_build: {
    input: z.object({ day: daySchema }),
    output: z.object({ started: z.boolean() }),
  },
  report_cancel: {
    input: z.object({ day: daySchema }),
    output: z.object({ cancelled: z.boolean() }),
  },
  report_edit: {
    input: z.object({ day: daySchema, key: z.string().max(4000), summary: z.string().trim().min(1).max(4000) }),
    output: reportStateSchema,
  },
  report_remove_row: {
    input: z.object({ day: daySchema, key: z.string().max(4000) }),
    output: reportStateSchema,
  },
  report_instructions: {
    input: z.object({ day: daySchema, instructions: z.string().max(4000) }),
    output: reportStateSchema,
  },
  report_work: {
    input: z.object({ day: daySchema, workMinutes: z.number().int().min(1).max(1440), distribute: z.boolean() }),
    output: reportStateSchema,
  },
});

/** Id встроенной колонки архива. */
export const ARCHIVE_ID = "__archive__";

const BOARD_CHANGED = "board-changed";
const REPORT_CHANGED = "report-changed";
/** Id провайдера упоминаний задач (меню «@» и пункт «Задача» в меню «+»). */
const MENTION_PROVIDER = "task";
/** Сколько задач показывать в меню «@». */
const MENTION_LIMIT = 25;
/** Сколько задач отдавать окну выбора задачи. */
const PICKER_LIMIT = 300;
/** Список задач для поиска перечитывается не чаще раза в столько мс. */
const TASK_LIST_TTL = 5_000;
const REPORT_KEY = "report:";
const AUTO_KEY = "auto:last";

const DEFAULT_COLUMNS: Column[] = [
  { id: "in-progress", title: "в работе", aliases: [] },
  { id: "paused", title: "приостановлена", aliases: [] },
  { id: "waiting", title: "ждёт ответа", aliases: ["передана"] },
  { id: "done", title: "выполнена", aliases: [] },
  { id: "cancelled", title: "отменена", aliases: [] },
];

const ENGINE_NAMES: Record<Engine, string> = { claude: "Claude Code", codex: "Codex" };

/** «17:50» - минуты от полуночи; пусто или не разобрали - null. */
function parseClock(text: string): number | null {
  const m = /^(\d{1,2})[:.](\d{2})$/.exec(text.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h < 24 && min < 60 ? h * 60 + min : null;
}

function errorText(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

/** «today», «yesterday», «ГГГГ-ММ-ДД» или пусто (сегодня). */
function parseDay(text: string | undefined): string {
  const s = (text ?? "").trim().toLowerCase();
  if (!s || s === "today" || s === "сегодня") return dayKey(Date.now());
  if (s === "yesterday" || s === "вчера") {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    return dayKey(d);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  throw new Error(`Не понял день «${text}»: нужно ГГГГ-ММ-ДД, today или yesterday`);
}

export default async function plugin(bb: BbPluginApi) {
  const settings = bb.settings.define({
    tasksDir: {
      type: "string",
      label: "Папка с файлами задач",
      description: "Карточка доски - файл NNNN-название.md в этой папке. ~ - домашняя папка.",
      default: "~/tasks",
    },
    archiveStatus: {
      type: "string",
      label: "Статус задач в архиве",
      default: "заархивирована",
    },
    reportEngine: {
      type: "select",
      label: "Кто пишет описания в отчёте за день",
      options: ["auto", "claude", "codex", "simple"],
      experimental_optionLabels: {
        auto: "Claude Code или Codex - что установлено",
        claude: "Claude Code",
        codex: "Codex",
        simple: "Без агента: «Отчёт по дням» из файлов задач и коммиты",
      },
      default: "auto",
    },
    reportModel: {
      type: "string",
      label: "Модель для описаний",
      description: "Пусто - sonnet у Claude Code, модель по умолчанию у Codex.",
      default: "",
    },
    reportInstructions: {
      type: "string",
      label: "Свои указания для отчёта",
      description: "Что учесть в описаниях: о чём не писать, какую строку добавлять в конец и т. п.",
      experimental_multiline: true,
      default: "",
    },
    reportTime: {
      type: "string",
      label: "Собирать отчёт автоматически в",
      description: "ЧЧ:ММ по времени сервера bb, с точностью до 5 минут. Пусто - только вручную.",
      default: "",
    },
    reportDays: {
      type: "select",
      label: "Дни автоматического отчёта",
      options: ["weekdays", "daily"],
      experimental_optionLabels: { weekdays: "Пн-Пт", daily: "Каждый день" },
      default: "weekdays",
    },
    workTime: {
      type: "string",
      label: "Рабочий день",
      description: "ЧЧ:ММ - сколько часов раскидывать по строкам отчёта.",
      default: "08:00",
    },
    distribute: {
      type: "boolean",
      label: "Раскидывать рабочий день по строкам отчёта (колонка «В табель»)",
      default: false,
    },
  });

  const log = (message: string) => bb.log.info(message);

  async function config() {
    const s = await settings.get();
    return { ...s, dir: expandHome(s.tasksDir || "~/tasks") };
  }

  // ------------------------------------------------------------ Доска

  function archiveColumn(title: string): Column {
    return { id: ARCHIVE_ID, title: title.trim() || "заархивирована", aliases: [] };
  }

  async function readColumns(): Promise<Column[]> {
    const parsed = z.array(columnSchema).safeParse(await bb.storage.kv.get<unknown>("columns"));
    return parsed.success ? parsed.data : DEFAULT_COLUMNS;
  }

  async function readOrder(): Promise<string[]> {
    const parsed = z.array(z.string()).safeParse(await bb.storage.kv.get<unknown>("order"));
    return parsed.success ? parsed.data : [];
  }

  async function loadBoard(): Promise<Board> {
    const s = await config();
    const tasksDir = s.dir;
    const columns = await readColumns();
    const archive = archiveColumn(s.archiveStatus);
    const allColumns = [...columns, archive];
    let hostId: string | null = null;
    try {
      hostId = (await bb.sdk.system.config()).primaryHostId ?? null;
    } catch (cause) {
      bb.log.warn(`system.config: ${errorText(cause)}`);
    }
    let files: string[];
    try {
      files = await taskFileNames(bb.sdk, tasksDir);
    } catch (cause) {
      return { tasksDir, hostId, archive, columns, cards: [], error: `Не удалось прочитать ${tasksDir}: ${errorText(cause)}` };
    }
    const cards = (
      await Promise.all(
        files.map(async (file): Promise<Card | null> => {
          try {
            const read = await bb.sdk.files.read({ path: `${tasksDir}/${file}`, rootPath: tasksDir });
            if (read.contentEncoding !== "utf8") return null;
            const info = parseTask(file, read.content);
            return {
              file,
              number: info.number,
              title: info.title,
              status: info.status,
              updated: info.updated,
              link: info.link,
              columnId: pickColumn(info.status, allColumns, ARCHIVE_ID),
              sha256: read.sha256,
            };
          } catch (cause) {
            bb.log.warn(`чтение ${file}: ${errorText(cause)}`);
            return null;
          }
        }),
      )
    ).filter((card): card is Card => card !== null);

    // Сначала ручной порядок, остальные - по «Обновлено» (новые выше), затем по номеру.
    const rank = new Map((await readOrder()).map((file, index) => [file, index]));
    cards.sort((a, b) => {
      const ra = rank.get(a.file);
      const rb = rank.get(b.file);
      if (ra !== undefined && rb !== undefined) return ra - rb;
      if (ra !== undefined) return -1;
      if (rb !== undefined) return 1;
      if (a.updated !== b.updated) return a.updated < b.updated ? 1 : -1;
      return a.number < b.number ? 1 : -1;
    });
    return { tasksDir, hostId, archive, columns, cards, error: null };
  }

  async function moveCard(input: { file: string; columnId: string; columnFiles: string[]; expectedSha256: string }) {
    const s = await config();
    const tasksDir = s.dir;
    const columns = [...(await readColumns()), archiveColumn(s.archiveStatus)];
    const column = columns.find((candidate) => candidate.id === input.columnId);
    if (column === undefined) throw new Error("Колонка не найдена");

    const file = `${tasksDir}/${input.file}`;
    const read = await bb.sdk.files.read({ path: file, rootPath: tasksDir });
    if (read.contentEncoding !== "utf8") throw new Error("Файл задачи не текстовый");
    if (read.sha256 !== input.expectedSha256) {
      bb.realtime.publish(BOARD_CHANGED, { file: input.file });
      throw new Error("Файл задачи изменился, доска обновлена - повторите перенос");
    }
    const text = read.content;
    const match = STATUS_LINE.exec(text);
    if (match === null) throw new Error("В файле нет строки «Статус»");
    const current = match[2] ?? "";

    let status = current.trim();
    if (pickColumn(current, columns, ARCHIVE_ID) !== column.id) {
      status = column.title;
      const next = text
        .replace(STATUS_LINE, (_line, head: string, _old: string, cr: string) => `${head}${column.title}${cr}`)
        .replace(UPDATED_LINE, (_line, head: string, _old: string, cr: string) => `${head}${dayKey(Date.now())}${cr}`);
      const saved = await bb.sdk.files.write({ path: file, rootPath: tasksDir, content: next, expectedSha256: read.sha256 });
      if (saved.outcome === "conflict") throw new Error("Файл задачи изменился во время записи - повторите перенос");
    }

    // Ручной порядок: файлы целевой колонки - первыми в заданном порядке,
    // остальные - в прежнем; пропавшие файлы выпадают.
    const existing = new Set(await taskFileNames(bb.sdk, tasksDir));
    const columnFiles = [...new Set(input.columnFiles)].filter((name) => existing.has(name));
    const inColumn = new Set(columnFiles);
    const rest = (await readOrder()).filter((name) => !inColumn.has(name) && existing.has(name));
    await bb.storage.kv.set("order", [...columnFiles, ...rest]);
    taskList = null;
    bb.realtime.publish(BOARD_CHANGED, { file: input.file });
    return { status };
  }

  // ------------------------------------------------------------ Упоминание задачи в треде
  //
  // Задачу упоминают в композере: через «@» (провайдер упоминаний ниже) или
  // пунктом «Задача» в меню «+» (окно выбора в app.tsx, данные - task_search).
  // Плашка несёт имя файла задачи; при отправке resolve отдаёт агенту путь,
  // статус и ссылку - агенту не нужно искать задачу самому.

  let taskList: { at: number; dir: string; tasks: TaskEntry[] } | null = null;

  /** Задачи в порядке доски. Набор букв в «@» не перечитывает папку на каждую букву. */
  async function listTasks(): Promise<{ dir: string; tasks: TaskEntry[] }> {
    if (taskList !== null && Date.now() - taskList.at < TASK_LIST_TTL) return taskList;
    const board = await loadBoard();
    if (board.error !== null) throw new Error(board.error);
    const tasks = board.cards.map(
      (card): TaskEntry => ({
        file: card.file,
        number: card.number,
        title: card.title,
        status: card.status,
        updated: card.updated,
        link: card.link,
        archived: card.columnId === ARCHIVE_ID,
      }),
    );
    taskList = { at: Date.now(), dir: board.tasksDir, tasks };
    return taskList;
  }

  async function searchTasks(query: string): Promise<{ tasks: FoundTask[]; error: string | null }> {
    try {
      const { tasks } = await listTasks();
      return {
        tasks: matchTasks(tasks, query)
          .slice(0, PICKER_LIMIT)
          .map((task) => ({ ...task, label: taskLabel(task) })),
        error: null,
      };
    } catch (cause) {
      return { tasks: [], error: errorText(cause) };
    }
  }

  /** Контекст для агента по имени файла с плашки. Файл переименовали - ищем по номеру. */
  async function resolveTask(itemId: string): Promise<{ context: string }> {
    const s = await config();
    const statuses = [...(await readColumns()), archiveColumn(s.archiveStatus)];
    let file = fileNameSchema.safeParse(itemId).success ? itemId : null;
    if (file !== null) {
      const names = await taskFileNames(bb.sdk, s.dir);
      if (!names.includes(file)) {
        const number = /^(\d+)-/.exec(file)?.[1];
        file = number === undefined ? null : (names.find((name) => name.startsWith(`${number}-`)) ?? null);
      }
    }
    if (file === null) {
      return { context: `Пользователь упомянул задачу ${itemId}, но её файла в папке задач ${s.dir} нет.` };
    }
    const path = `${s.dir}/${file}`;
    const read = await bb.sdk.files.read({ path, rootPath: s.dir });
    if (read.contentEncoding !== "utf8") throw new Error(`Файл задачи ${file} не текстовый`);
    const info = parseTask(file, read.content);
    const archived = pickColumn(info.status, statuses, ARCHIVE_ID) === ARCHIVE_ID;
    return { context: mentionContext({ ...info, archived }, path) };
  }

  bb.ui.registerMentionProvider({
    id: MENTION_PROVIDER,
    label: "Задачи",
    search: async ({ query }) => {
      const { tasks } = await listTasks();
      return matchTasks(tasks, query)
        .slice(0, MENTION_LIMIT)
        .map((task) => ({
          id: task.file,
          title: taskLabel(task),
          subtitle: [task.status, task.link].filter(Boolean).join(" · "),
          icon: "task-board.task",
        }));
    },
    resolve: (itemId) => resolveTask(itemId),
  });

  // ------------------------------------------------------------ Отчёт за день

  const jobs = new Map<string, { startedAt: number; controller: AbortController; done: Promise<void> }>();
  const errors = new Map<string, string>();

  async function readReport(day: string): Promise<Report | null> {
    const parsed = reportSchema.safeParse(await bb.storage.kv.get<unknown>(`${REPORT_KEY}${day}`));
    return parsed.success ? parsed.data : null;
  }

  /** Чем писать описания: выбранный агент, если его CLI нашёлся. */
  function pickEngine(choice: string): { engine: Engine | null; cli: string; missing: string } {
    const wanted: Engine[] = choice === "claude" || choice === "codex" ? [choice] : choice === "simple" ? [] : ["claude", "codex"];
    for (const engine of wanted) {
      const cli = findCli(engine);
      if (cli) return { engine, cli, missing: "" };
    }
    const missing = wanted.length === 1 ? ENGINE_NAMES[wanted[0]!] : wanted.length ? "Claude Code и Codex" : "";
    return { engine: null, cli: "", missing };
  }

  function engineText(choice: string, model: string): string {
    const picked = pickEngine(choice);
    if (picked.engine) return `${ENGINE_NAMES[picked.engine]}${model || DEFAULT_MODEL[picked.engine] ? ` (${model || DEFAULT_MODEL[picked.engine]})` : ""}`;
    return picked.missing ? `простые описания: не найден ${picked.missing}` : "простые описания";
  }

  async function reportState(dayInput: string | null): Promise<ReportState> {
    const s = await config();
    const today = dayKey(Date.now());
    const day = dayInput ?? today;
    const job = jobs.get(day);
    const days = (await bb.storage.kv.list(REPORT_KEY))
      .map((key) => key.slice(REPORT_KEY.length))
      .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
      .sort()
      .reverse()
      .slice(0, 120);
    return {
      day,
      today,
      report: await readReport(day),
      building: job !== undefined,
      startedAt: job?.startedAt ?? null,
      error: errors.get(day) ?? null,
      days,
      engine: engineText(s.reportEngine, s.reportModel.trim()),
      workMinutes: parseWorkTime(s.workTime) || WORK_MINUTES,
      distribute: s.distribute,
      instructions: s.reportInstructions,
    };
  }

  function changed(day: string) {
    bb.realtime.publish(REPORT_CHANGED, { day });
  }

  /** Собрать отчёт за день в фоне; уже собирается - то же задание. */
  function startBuild(day: string): { started: boolean; done: Promise<void> } {
    const running = jobs.get(day);
    if (running) return { started: false, done: running.done };
    const controller = new AbortController();
    const done = (async () => {
      try {
        const s = await config();
        const { entries, threads } = await collectDay(bb.sdk, { day, tasksDir: s.dir, signal: controller.signal, log });
        const picked = pickEngine(s.reportEngine);
        const model = picked.engine ? s.reportModel.trim() || DEFAULT_MODEL[picked.engine] : "";
        const engine = picked.engine;
        const ask = engine
          ? (system: string, prompt: string) => askAgent(engine, picked.cli, system, prompt, { model, signal: controller.signal })
          : null;
        const prev = await readReport(day);
        const report = await buildReport(entries, {
          day,
          ask,
          via: (engine ?? "simple") as Via,
          model,
          instructions: s.reportInstructions,
          workMinutes: prev?.workMinutes ?? (parseWorkTime(s.workTime) || WORK_MINUTES),
          distribute: prev?.distribute ?? s.distribute,
          log,
        });
        if (picked.missing && entries.length) {
          report.note = [report.note, `Не найден ${picked.missing} - простые описания.`].filter(Boolean).join(" ");
        }
        // Поправленное вручную при пересборке не теряем.
        const edited = new Map((prev?.rows ?? []).filter((r) => r.edited).map((r) => [r.key, r.summary]));
        for (const row of report.rows) {
          const summary = edited.get(row.key);
          if (summary !== undefined) {
            row.summary = summary;
            row.edited = true;
          }
        }
        await bb.storage.kv.set(`${REPORT_KEY}${day}`, report);
        errors.delete(day);
        log(`отчёт ${day}: строк ${report.rows.length}, тредов ${threads}, описания - ${report.via}`);
      } catch (cause) {
        const text = controller.signal.aborted ? "Сборка отменена" : errorText(cause);
        errors.set(day, text);
        bb.log.warn(`отчёт ${day}: ${text}`);
      } finally {
        jobs.delete(day);
        changed(day);
      }
    })();
    jobs.set(day, { startedAt: Date.now(), controller, done });
    errors.delete(day);
    changed(day);
    return { started: true, done };
  }

  async function updateReport(day: string, change: (report: Report) => void): Promise<ReportState> {
    const report = await readReport(day);
    if (!report) throw new Error("Отчёта за этот день нет");
    change(report);
    await bb.storage.kv.set(`${REPORT_KEY}${day}`, report);
    changed(day);
    return reportState(day);
  }

  // Автоматический отчёт: в заданное время, раз в день.
  bb.background.schedule("daily-report", "*/5 * * * *", async () => {
    const s = await settings.get();
    const at = parseClock(s.reportTime);
    if (at === null) return;
    const now = new Date();
    if (s.reportDays !== "daily" && (now.getDay() === 0 || now.getDay() === 6)) return;
    if (now.getHours() * 60 + now.getMinutes() < at) return;
    const day = dayKey(now);
    if ((await bb.storage.kv.get<string>(AUTO_KEY)) === day) return;
    await bb.storage.kv.set(AUTO_KEY, day);
    await startBuild(day).done;
  });

  bb.rpc.register(rpcContract, {
    task_search: ({ query }) => searchTasks(query),
    board_get: () => loadBoard(),
    columns_set: async ({ columns }) => {
      const ids = new Set<string>([ARCHIVE_ID]);
      const clean = columns.filter((column) => {
        if (ids.has(column.id)) return false;
        ids.add(column.id);
        return true;
      });
      await bb.storage.kv.set("columns", clean);
      bb.realtime.publish(BOARD_CHANGED, { columns: clean.length });
      return { columns: clean };
    },
    column_new_id: () => ({ id: randomUUID().slice(0, 8) }),
    card_move: (input) => moveCard(input),
    report_get: ({ day }) => reportState(day),
    report_build: ({ day }) => ({ started: startBuild(day).started }),
    report_cancel: ({ day }) => {
      const job = jobs.get(day);
      job?.controller.abort();
      return { cancelled: job !== undefined };
    },
    report_edit: ({ day, key, summary }) =>
      updateReport(day, (report) => {
        const row = report.rows.find((r) => r.key === key);
        if (!row) throw new Error("Строка не найдена");
        row.summary = summary.replace(/\s+/g, " ");
        row.edited = true;
        row.simple = false;
      }),
    report_remove_row: ({ day, key }) =>
      updateReport(day, (report) => {
        report.rows = report.rows.filter((r) => r.key !== key);
        respread(report);
      }),
    report_instructions: async ({ day, instructions }) => {
      await settings.experimental_set({ reportInstructions: instructions.replace(/\r\n/g, "\n").trim() });
      changed(day);
      return reportState(day);
    },
    report_work: ({ day, workMinutes, distribute }) =>
      updateReport(day, (report) => {
        report.workMinutes = workMinutesValue(workMinutes) || WORK_MINUTES;
        report.distribute = distribute;
        respread(report);
      }),
  });

  // ------------------------------------------------------------ CLI

  bb.cli.register(
    defineCli({
      name: "task-board",
      summary: "Файлы задач для канбана и отчёт за день",
      commands: {
        dir: cliCommand({
          summary: "Папка с файлами задач (из настроек плагина)",
          run: async () => ({ exitCode: 0, stdout: `${(await config()).dir}\n` }),
        }),
        report: cliCommand({
          summary: "Отчёт за день: строка - задача или проект, что сделано, время",
          options: {
            day: { type: "string", description: "День: ГГГГ-ММ-ДД, today или yesterday; по умолчанию - сегодня", placeholder: "day" },
            format: { type: "enum", values: ["md", "tsv", "json"], default: "md", description: "Вывод: md, tsv (для таблиц) или json" },
            build: { type: "boolean", description: "Собрать заново и дождаться (иначе - сохранённый отчёт)" },
          },
          run: async ({ options }) => {
            let day: string;
            try {
              day = parseDay(options.day);
            } catch (cause) {
              return { exitCode: 2, stderr: `${errorText(cause)}\n` };
            }
            if (options.build) await startBuild(day).done;
            const report = await readReport(day);
            if (!report) {
              const error = errors.get(day);
              return {
                exitCode: 1,
                stderr: error ? `Отчёт за ${day} не собран: ${error}\n` : `Отчёта за ${day} нет. Собрать: bb task-board report --day ${day} --build\n`,
              };
            }
            const body =
              options.format === "json"
                ? JSON.stringify(report, null, 2)
                : options.format === "tsv"
                  ? toTsv(report)
                  : [toMarkdown(report), report.note ? `\n${report.note}` : ""].join("");
            return { exitCode: 0, stdout: `${body}\n` };
          },
        }),
      },
    }),
  );
}
