// Тесты модулей core/ без bb: node --test test.mjs (Node 22.18+ - типы TypeScript
// снимаются сами).
import assert from "node:assert/strict";
import test from "node:test";
import { activeMinutes, collectEntries, counted, dayRange } from "./core/day.ts";
import {
  buildReport,
  digest,
  distribute,
  matchAnswer,
  parseAnswer,
  parseWorkTime,
  timeText,
  toTsv,
  usable,
} from "./core/report.ts";
import { commitMessage } from "./core/shell.ts";
import { matchTasks, mentionContext, queryTerms, taskLabel } from "./core/search.ts";
import { dayNotes, parseLink, parseTask, pickColumn } from "./core/taskfile.ts";
import { taskMatcher } from "./core/touches.ts";

const HOME = "/home/u";
const TASKS = `${HOME}/tasks`;
const T1 = "0001-2026-09-22-vygruzka.md";
const T2 = "0002-2026-09-22-sklady.md";
const ALPHA = `${HOME}/projects/alpha`;
const matcher = taskMatcher({ dir: "~/tasks", home: HOME, names: [T1, T2] });
const short = (list) => list.map((x) => [x.file.slice(0, 4), x.peek]);
const bash = (command, cwd = ALPHA) => short(matcher.touched({ type: "commandExecution", command, cwd: "" }, cwd));

test("команда в терминале: прочитали, поправили или заглянули", () => {
  const cases = [
    [`ls ${TASKS} && cat ${TASKS}/0002-*`, null, [["0002", false]], "прочитали"],
    [`sed -n '1,12p' ${TASKS}/0002-*.md; command grep -an "x\\|y" ${TASKS}/0002-*.md | head -12`, null,
      [["0002", true], ["0002", true]], "sed -n и grep - заглянули"],
    [`wc -l ${TASKS}/${T1}; cat ${TASKS}/${T1}`, null, [["0001", true], ["0001", false]], "wc - заглянули, cat - прочитали"],
    [`sed -i 's/a/b/' ${TASKS}/${T1}`, null, [["0001", false]], "sed -i - правка"],
    [`echo '- [x] 22.09: готово' >> ~/tasks/${T1} 2>/dev/null`, null, [["0001", false]], "дописали в файл"],
    [`grep -c x ${TASKS}/${T1} 2>/dev/null | head -1 >&2`, null, [["0001", true]], "вывод в поток - не запись"],
    [`cat ~/.claude/x.md; tail -5 ${TASKS}/0002-*`, null, [["0002", true]], "cat другого файла - не про задачу"],
    [`cat $(ls ${TASKS}/0002-*)`, null, [["0002", false]], "подстановка - по внешней команде"],
    [`cat "$(ls ${TASKS}/0002-*)"`, null, [["0002", false]], "и в кавычках"],
    [`sed -ni '1p' ${TASKS}/${T1}`, null, [["0001", false]], "sed -ni - правка"],
    [`cd ${TASKS} && f=$(ls 0001-*); tail -8 "$f" | cat -A | sed 's/M-//g' | cut -c1-80`, null, [["0001", true]],
      "cat и sed без файла - фильтры"],
    [`cd ${TASKS} && f=$(ls 0001-*); command grep -an "Статус:" "$f"; tail -4 "$f"`, null, [["0001", true]],
      "имя в переменной, дальше только grep и tail"],
    [`cd ${TASKS} && f=$(ls 0001-*); python3 - "$f" <<'EOF'\nprint(1)\nEOF`, null, [["0001", false]], "имя в переменной, правит python"],
    [`python3 - <<'EOF'\np = '${T2}'\nprint(open(p).read()[:10])\nEOF`, TASKS, [["0002", false]], "имя в теле heredoc - работа"],
    [`sed -n '1,60p' ${T1}`, TASKS, [["0001", true]], "рабочий каталог - папка задач"],
    [`cat ${T1}`, TASKS, [["0001", false]], "cat по имени в папке задач"],
    [`sed -n '1,60p' ${T1}; cat 0001-*`, null, [], "вне папки задач имя без каталога - не файл задачи"],
    [`cd ${TASKS} && ls; cd /tmp && cat 0001-*`, null, [], "и после cd в другую папку"],
    [`cd ${TASKS} && cat 0009-*.md missing.md`, null, [], "такого файла в папке нет"],
    [`cat ${TASKS}/backup/${T1}`, null, [], "файл во вложенной папке - не задача"],
    [`cat ${TASKS}/000*.md`, null, [], "маска на несколько файлов - не переключает"],
  ];
  for (const [command, cwd, expected, why] of cases) {
    assert.deepEqual(bash(command, cwd ?? ALPHA), expected, `${why}: ${command}`);
  }
});

test("чтение, правка и инструменты", () => {
  const touched = (item) => short(matcher.touched(item, ALPHA));
  assert.deepEqual(touched({ type: "fileRead", path: `${TASKS}/${T2}` }), [["0002", false]]);
  assert.deepEqual(touched({ type: "fileChange", changes: [{ path: `${TASKS}/${T1}` }, { path: `${ALPHA}/a.md` }] }), [["0001", false]]);
  assert.deepEqual(touched({ type: "toolCall", tool: "Read", arguments: { file_path: `${TASKS}/${T2}`, offset: 1, limit: 12 } }), [["0002", true]]);
  assert.deepEqual(touched({ type: "toolCall", tool: "Edit", arguments: { file_path: `~/tasks/${T1}` } }), [["0001", false]]);
  assert.deepEqual(touched({ type: "toolCall", tool: "Bash", arguments: { command: `head ${TASKS}/${T1}` } }), [["0001", true]]);
  assert.equal(matcher.isTaskFile(`${TASKS}/${T1}`), true);
  assert.equal(matcher.isTaskFile(`${ALPHA}/${T1}`), false);
});

test("заглянуть - не переключить, если дальше полное обращение к другой задаче", () => {
  const marks = [
    { t: 1, file: "a", peek: false },
    { t: 2, file: "b", peek: true },
    { t: 3, file: "a", peek: false },
    { t: 4, file: "c", peek: true },
    { t: 5, file: "c", peek: false },
  ];
  assert.deepEqual(counted(marks).map((m) => m.t), [1, 3, 4, 5]);
  assert.deepEqual(counted([{ t: 1, file: "x", peek: true }]).map((m) => m.t), [1], "только заглядывали - считается");
});

test("активное время: паузы до 10 минут и действия целиком", () => {
  const m = 60_000;
  assert.equal(activeMinutes([0, 5 * m, 30 * m, 32 * m]), 7);
  assert.equal(activeMinutes([0], [[0, 25 * m]]), 25, "долгая команда - целиком");
  assert.equal(activeMinutes([0], [[0, 3 * 60 * m]]), 60, "но не больше часа");
});

test("раскладка по задачам и проектам", () => {
  const [from] = dayRange("2026-09-28");
  const at = (min) => from + 9 * 3600_000 + min * 60_000;
  const touch = (file, peek = false) => [{ file, peek }];
  const threads = [
    {
      id: "a", parentId: null, projectId: "p1", projectName: "Альфа", before: null,
      events: [
        { t: at(0), prompt: "Найди задачу про выгрузку" },
        { t: at(1), touches: touch(T1) },
        { t: at(2), text: "Нашёл." },
        { t: at(3), turnEnd: true },
        { t: at(5), prompt: "Глянь статус складов" },
        { t: at(6), touches: touch(T2, true) },
        { t: at(7), text: "Ждёт ответа.", files: ["src/x.bsl"] },
        { t: at(8), turnEnd: true },
      ],
    },
    {
      id: "child", parentId: "a", projectId: "p1", projectName: "Альфа", before: null,
      events: [{ t: at(10), text: "Ревью: замечаний нет." }, { t: at(11), turnEnd: true }],
    },
    {
      id: "b", parentId: null, projectId: "p2", projectName: "Бета", before: null,
      events: [{ t: at(20), prompt: "Что такое X?" }, { t: at(21), text: "X - это..." }, { t: at(22), turnEnd: true }],
    },
  ];
  const entries = collectEntries(threads);
  assert.deepEqual(entries.map((e) => e.key), [`task:${T1}`, "project:p2"]);
  const task = entries[0];
  assert.deepEqual(task.prompts.map((p) => p.text), ["Найди задачу про выгрузку", "Глянь статус складов"], "что было до файла - той же задаче");
  assert.deepEqual(task.finals.map((p) => p.text), ["Нашёл.", "Ждёт ответа.", "Ревью: замечаний нет."], "дочерний тред - задаче родителя");
  assert.deepEqual(task.files, ["src/x.bsl"]);
  assert.equal(task.threads, 2);
  assert.equal(entries[1].projects[0], "Бета");
});

test("файл задачи: название, ссылка, отчёт по дням, колонка", () => {
  const text = [
    "# 0007. Отчёт по продажам",
    "",
    "- **Статус:** ждёт ответа от заказчика",
    "- **Обновлено:** 2026-09-28",
    "- **Задача:** [TASK-7](https://tracker.example/TASK-7)",
    "",
    "## Отчёт по дням",
    "",
    "### 27.09.2026",
    "- Вчерашнее.",
    "### 28.09.2026",
    "- Доработана выгрузка.",
    "- Подготовлены вопросы.",
    "### 2026-09-28",
    "- Ещё за тот же день.",
  ].join("\n");
  const info = parseTask("0007-x.md", text);
  assert.equal(info.number, "0007");
  assert.equal(info.title, "Отчёт по продажам");
  assert.equal(info.link, "https://tracker.example/TASK-7");
  assert.equal(dayNotes(text, "2026-09-28"), "- Доработана выгрузка.\n- Подготовлены вопросы.\n- Ещё за тот же день.");
  assert.equal(parseTask("0008-2026-09-28-sklady.md", "- **Ссылка:** -").link, "");
  assert.equal(parseTask("0008-2026-09-28-sklady.md", "").title, "sklady");
  assert.equal(parseLink("\u2014"), "");
  assert.equal(parseLink("<ссылка на задачу>"), "");
  const columns = [
    { id: "w", title: "ждёт ответа", aliases: [] },
    { id: "x", title: "ждёт", aliases: [] },
  ];
  assert.equal(pickColumn(info.status, columns, "__archive__"), "w", "самое длинное совпадение");
});

test("коммит из команды", () => {
  assert.equal(commitMessage('git add . && git commit -m "Отчёт за день"'), "Отчёт за день");
  assert.equal(commitMessage("git commit -m \"$(cat <<'EOF'\nПервая строка\n\nТело\nEOF\n)\""), "Первая строка");
  assert.equal(commitMessage("git commit -F - <<'EOF'\nИз stdin\nEOF"), "Из stdin");
  assert.equal(commitMessage("git status"), "");
});

test("ответ агента: разбор, сверка, годность", () => {
  const answer = parseAnswer('```json\n[{"id": 2, "summary": "Доработана выгрузка заказов"}, {"id": 1, "summary": "duplicate"}]\n```');
  assert.deepEqual(matchAnswer([1, 2], answer), ["duplicate", "Доработана выгрузка заказов"]);
  assert.equal(usable("duplicate"), false);
  assert.equal(usable("Fixed export of orders"), false);
  assert.equal(usable("Доработана выгрузка заказов"), true);
  assert.throws(() => parseAnswer("не знаю"));
});

test("рабочий день по строкам - кратно четверти часа, в сумме ровно день", () => {
  const rows = [
    { key: "a", kind: "task", minutes: 200 },
    { key: "b", kind: "task", minutes: 100 },
    { key: "c", kind: "project", minutes: 7 },
    { key: "d", kind: "extra", minutes: 5 },
  ];
  distribute(rows, 8);
  const hours = rows.map((r) => r.hours);
  assert.equal(Math.round(hours.reduce((a, b) => a + b, 0) * 1e6) / 1e6, 8);
  assert.equal(rows[3].hours, Math.round((5 / 60) * 10000) / 10000, "своя строка - своим временем");
  for (const h of hours.slice(1, 3)) assert.equal(Math.round(h * 4), h * 4, "кратно четверти часа");
  assert.ok(hours[0] > hours[1], "остаток меньше четверти часа - самой большой строке");
  assert.equal(parseWorkTime("7:30"), 450);
  assert.equal(parseWorkTime("8"), 480);
  assert.equal(parseWorkTime("abc"), 0);
  assert.equal(timeText(135), "2 ч 15 мин");
});

test("сборка отчёта: описания агента, переспрос, своя строка", async () => {
  const entry = (n, title) => ({
    key: `task:${n}`, kind: "task", title, number: n, link: "", projects: ["Альфа"], threads: 1,
    first: 0, last: 60_000, minutes: 60, prompts: [{ t: 0, text: "Сделай выгрузку заказов со скидками" }],
    finals: [], files: [], commits: [], skills: [], notes: "",
  });
  const entries = [entry("0001", "Выгрузка"), entry("0002", "Склады")];
  const asked = [];
  const ask = async (system, prompt) => {
    asked.push(prompt);
    if (asked.length === 1) {
      return '[{"id": 1, "summary": "Доработана выгрузка заказов: добавлены скидки"}, {"id": 2, "summary": "N/A"},' +
        ' {"title": "Трудозатраты", "summary": "Записаны трудозатраты по итогам дня.", "minutes": 5, "extra": true}]';
    }
    return '[{"id": 2, "summary": "Разобраны остатки на складах"}]';
  };
  const report = await buildReport(entries, {
    day: "2026-09-28", agents: [{ ask, via: "claude", model: "sonnet" }], instructions: "Последней строкой - трудозатраты на 5 минут.",
    workMinutes: 480, distribute: true,
  });
  assert.equal(asked.length, 2, "по негодной строке переспросили один раз");
  assert.match(asked[1], /### \[2\] Задача 0002: Склады/);
  assert.deepEqual(report.rows.map((r) => r.summary), [
    "Доработана выгрузка заказов: добавлены скидки",
    "Разобраны остатки на складах",
    "Записаны трудозатраты по итогам дня.",
  ]);
  assert.equal(report.rows[2].kind, "extra");
  assert.equal(report.via, "claude");
  assert.equal(toTsv(report).split("\n")[0], "Задача\tЧто сделано\tФакт\tВ табель");

  const calls = [];
  const limited = { via: "claude", model: "sonnet", ask: async () => {
    calls.push("claude");
    throw new Error("Claude: You've hit your 5-hour limit");
  }};
  const codex = { via: "codex", model: "", ask: async () => {
    calls.push("codex");
    return '[{"id":1,"summary":"Доработана выгрузка заказов со скидками"}]';
  }};
  const opts = { day: report.day, instructions: "", workMinutes: 480, distribute: false };
  const backup = await buildReport(entries.slice(0, 1), { ...opts, agents: [limited, codex] });
  assert.deepEqual(calls, ["claude", "codex"]);
  assert.equal(backup.via, "codex");
  assert.equal(backup.model, "");
  assert.equal(backup.note, "");
  assert.equal(backup.rows[0].simple, false);

  const controller = new AbortController();
  await assert.rejects(buildReport(entries, {
    ...opts, signal: controller.signal,
    agents: [{ ...limited, ask: async () => { controller.abort(); throw new Error("отмена"); } }, codex],
  }), { name: "AbortError" });
  assert.deepEqual(calls, ["claude", "codex"]);

  const failed = await buildReport(entries, {
    day: "2026-09-28", agents: [limited, { ask: async () => { throw new Error("нет сети"); }, via: "codex", model: "" }],
    instructions: "", workMinutes: 480, distribute: false,
  });
  assert.equal(failed.via, "simple");
  assert.match(failed.note, /нет сети/);
  assert.ok(failed.rows.every((r) => r.summary && r.simple));
  assert.match(digest("2026-09-28", entries), /^Дата: 28\.09\.2026\. Записей: 2\./);
});

// ------------------------------------------------------------ Упоминание задачи

const REF = "ae6500155d022a1e11f1a07cbd2af546";
const TASKS_LIST = [
  { file: "0003-c.md", number: "0003", title: "Отчёт по складам", status: "в работе", updated: "2026-12-10", link: "", archived: false },
  { file: "0001-a.md", number: "0001", title: "Выгрузка продаж", status: "заархивирована", updated: "2026-09-01", link: `e1cib/data/Задача.ЗадачаИсполнителя?ref=${REF}`, archived: true },
  { file: "0002-b.md", number: "0002", title: "Ёлочные склады", status: "ждёт ответа", updated: "2026-12-01", link: "https://tracker.example/TASK-7", archived: false },
];
const found = (query) => matchTasks(TASKS_LIST, query).map((t) => t.number);

test("поиск задачи: пустой запрос - доска, затем архив", () => {
  assert.deepEqual(found(""), ["0003", "0002", "0001"]);
  assert.deepEqual(found("   "), ["0003", "0002", "0001"]);
});

test("поиск задачи: по номеру и словам названия, ё и регистр не важны", () => {
  assert.deepEqual(found("2"), ["0002"]);
  assert.deepEqual(found("0"), ["0003", "0002", "0001"]);
  assert.deepEqual(found("0001"), ["0001"]);
  assert.deepEqual(found("СКЛАД"), ["0003", "0002"]);
  assert.deepEqual(found("елочн склад"), ["0002"]);
  assert.deepEqual(found("склад продаж"), []);
});

test("поиск задачи: точный номер - первым в своей группе", () => {
  const list = [
    { ...TASKS_LIST[0], number: "0013", title: "Задача 3" },
    { ...TASKS_LIST[0], file: "0030-x.md", number: "0030", title: "Другая" },
    { ...TASKS_LIST[0], file: "0003-y.md", number: "0003", title: "Третья" },
  ];
  assert.deepEqual(matchTasks(list, "3").map((t) => t.number), ["0003", "0013", "0030"]);
});

test("поиск задачи: по ссылке целиком, по ref, с адресом базы и в URL-кодировке", () => {
  assert.deepEqual(found(`e1cib/data/Задача.ЗадачаИсполнителя?ref=${REF}`), ["0001"]);
  assert.deepEqual(found(REF.slice(0, 12)), ["0001"]);
  assert.deepEqual(found(`http://do/base/#e1cib/data/Задача.ЗадачаИсполнителя?ref=${REF}`), ["0001"]);
  assert.deepEqual(found(`e1cib/data/${encodeURIComponent("Задача.ЗадачаИсполнителя")}?ref=${REF}`), ["0001"]);
  assert.deepEqual(found("tracker.example/task-7"), ["0002"]);
  assert.deepEqual(found("100%"), []);
});

test("слова запроса и подпись задачи", () => {
  assert.deepEqual(queryTerms(`  Склад  e1cib/x?ref=${REF}&a=1 `), ["склад", REF]);
  assert.equal(taskLabel({ number: "0007", title: "Отчёт" }), "0007. Отчёт");
  assert.equal(taskLabel({ number: "", title: "Без номера" }), "Без номера");
  assert.equal(taskLabel({ number: "0007", title: "x".repeat(100) }).length, 60);
});

test("контекст упоминания для агента", () => {
  const text = mentionContext(TASKS_LIST[1], "/home/u/tasks/0001-a.md");
  assert.match(text, /- Задача: 0001\. Выгрузка продаж/);
  assert.match(text, /- Статус: заархивирована, обновлено 2026-09-01 \(в архиве\)/);
  assert.match(text, new RegExp(`- Ссылка: e1cib/data/.+\\?ref=${REF}`));
  assert.match(text, /- Файл задачи: \/home\/u\/tasks\/0001-a\.md/);
  assert.match(mentionContext(TASKS_LIST[0], "/t/0003-c.md"), /- Ссылка: -/);
});
