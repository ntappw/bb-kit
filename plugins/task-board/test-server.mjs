// Тесты сервера плагина на фейковом хосте bb: node --test test-server.mjs.
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import plugin from "./server.ts";

const REF = "ae6500155d022a1e11f1a07cbd2af546";

function task(number, title, status, link = "-") {
  return `# ${number}. ${title}\n\n- **Статус:** ${status}\n- **Обновлено:** 2026-12-10\n- **Ссылка:** ${link}\n\n## Отчёт по дням\n`;
}

/** Папка задач на диске и плагин на фейковом хосте, который читает её. */
async function setup() {
  const dir = mkdtempSync(join(tmpdir(), "task-board-test-"));
  writeFileSync(join(dir, "0001-a.md"), task("0001", "Выгрузка продаж", "заархивирована", `e1cib/data/Задача.ЗадачаИсполнителя?ref=${REF}`));
  writeFileSync(join(dir, "0002-b.md"), task("0002", "Отчёт по складам", "в работе"));
  writeFileSync(join(dir, "notes.md"), "не задача");
  const host = createFakePluginHost({
    pluginId: "task-board",
    settings: { tasksDir: dir },
    sdk: {
      system: { config: async () => ({ primaryHostId: null }) },
      files: {
        listPaths: async ({ path }) => ({ paths: readdirSync(path).map((name) => ({ path: `${path}/${name}`, kind: "file" })) }),
        read: async ({ path }) => ({ content: readFileSync(path, "utf8"), contentEncoding: "utf8", sha256: "x" }),
      },
    },
  });
  await plugin(host.bb);
  const [provider] = host.harness.registrations.mentionProviders;
  return { dir, host, provider, done: () => rmSync(dir, { recursive: true, force: true }) };
}

test("упоминание задачи: поиск в «@» и справка агенту", async () => {
  const { dir, provider, done } = await setup();
  try {
    assert.equal(provider.id, "task");
    const items = await provider.search({ trigger: "@", query: REF, projectId: null, threadId: null, experimental_signal: new AbortController().signal });
    assert.deepEqual(items.map((i) => i.id), ["0001-a.md"]);
    assert.equal(items[0].title, "0001. Выгрузка продаж");
    const { context } = await provider.resolve("0001-a.md");
    assert.match(context, /- Задача: 0001\. Выгрузка продаж/);
    assert.match(context, /\(в архиве\)/);
    assert.ok(context.includes(`- Файл задачи: ${dir}/0001-a.md`));
  } finally {
    done();
  }
});

test("упоминание задачи: файл переименовали - находится по номеру; нет файла - справка без ошибки", async () => {
  const { dir, provider, done } = await setup();
  try {
    const { context } = await provider.resolve("0002-staroe-imya.md");
    assert.ok(context.includes(`- Файл задачи: ${dir}/0002-b.md`));
    assert.match(context, /- Статус: в работе, обновлено 2026-12-10\n/);
    assert.match((await provider.resolve("0009-net.md")).context, /файла в папке задач .* нет/);
    assert.match((await provider.resolve("../etc/passwd")).context, /файла в папке задач .* нет/);
  } finally {
    done();
  }
});
