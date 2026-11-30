import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import { JSDOM } from 'jsdom';

const transpile = name => ts.transpileModule(fs.readFileSync(new URL(name, import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const dataUrl = code => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
// 30.11.2026 Модуль из data: URL не разрешает относительный импорт, поэтому ./timeline подставляется своим data: URL.
const timelineUrl = dataUrl(transpile('./timeline.ts'));
const source = transpile('./localize.ts').replace(/from ['"]\.\/timeline['"]/, `from '${timelineUrl}'`);
const { createTranslator, mountRussian } = await import(dataUrl(source));
const { translateRow, translateSummary, translateRowTitle, pluralRu, duration } = await import(timelineUrl);
const usageSource = ts.transpileModule(fs.readFileSync(new URL('./usage-reset.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { formatReset, parseRemaining, mountUsageResets } = await import('data:text/javascript;base64,' + Buffer.from(usageSource).toString('base64'));
const read = name => JSON.parse(fs.readFileSync(new URL(name, import.meta.url), 'utf8').replace(/^\uFEFF/, ''));
const dictionary = read('./dictionary.json');
const rules = read('./template-rules.json');
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

test('dictionary preserves placeholders and has no unfinished markers', () => {
  const slots = value => (String(value).match(/\{\d+\}|%s/g) ?? []).sort().join(',');
  for (const [key, value] of Object.entries(dictionary)) {
    assert.equal(slots(value), slots(key), key);
    assert.doesNotMatch(value, /BBPH\d+ZZ|BBTM\d+ZZ/, key);
  }
});

test('count units and fixed choices translate inside dynamic placeholders', () => {
  const translate = createTranslator(
    { 'Remove {0} ({1})?': 'Удалить {0} ({1})?' },
    { 'Remove {0} ({1})?': { placeholderUnits: { '{0}': { 'development instance': 'экземпляр разработки', 'development instances': 'экземпляров разработки' } } } },
  );
  assert.equal(translate('Remove 1 development instance (8 MB)?'), 'Удалить 1 экземпляр разработки (8 MB)?');
  assert.equal(translate('Remove 12 development instances (8 MB)?'), 'Удалить 12 экземпляров разработки (8 MB)?');
  assert.equal(translate('Remove My development instance (8 MB)?'), 'Удалить My development instance (8 MB)?');
});

test('cron ordered slots render numbers without leaving percent placeholders', () => {
  const translate = createTranslator({ 'every %s minutes': 'каждые %s минут', 'Every minute between %s and %s': 'Каждую минуту между %s и %s' });
  assert.equal(translate('Every 5 minutes'), 'каждые 5 минут');
  assert.equal(translate('Every minute between 09:00 and 18:00'), 'Каждую минуту между 09:00 и 18:00');
});

test('exact strings, whitespace, terms and dynamic placeholders', () => {
  const translate = createTranslator({ ...dictionary, 'Delete {0} files?': 'Удалить {0} файлов?' });
  assert.equal(translate('  Settings\n'), '  Настройки\n');
  assert.equal(translate('New project'), dictionary['New project']);
  assert.equal(translate('Delete 42 files?'), 'Удалить 42 файлов?');
  assert.equal(translate('My personal project title'), 'My personal project title');
});

test('plural suffixes disappear without removing names or counts', () => {
  const translate = createTranslator(
    { 'Delete {0} thread{1}?': 'Удалить {0} диалог{1}?' },
    { 'Delete {0} thread{1}?': { englishPluralSuffixes: ['{1}'] } },
  );
  assert.equal(translate('Delete 1 thread?'), 'Удалить 1 диалог?');
  assert.equal(translate('Delete 12 threads?'), 'Удалить 12 диалог?');
  assert.equal(translate('Delete abc threadx?'), 'Delete abc threadx?');
});

test('short dynamic labels and optional fragments translate', () => {
  const translate = createTranslator({ '{0}% used': '{0}% использовано', 'Selected {0} files{1}': 'Выбрано {0} файлов{1}' });
  assert.equal(translate('42% used'), '42% использовано');
  assert.equal(translate('Selected 2 files'), 'Выбрано 2 файлов');
});

test('dynamic names keep their original spaces and line breaks', () => {
  const translate = createTranslator({ 'Archive project {0}?': 'Архивировать проект {0}?' });
  assert.equal(translate('Archive project My  Name?'), 'Архивировать проект My  Name?');
  assert.equal(translate('Archive project My\nName?'), 'Архивировать проект My\nName?');
});

test('only proven finite choices translate inside a dynamic placeholder', () => {
  const translate = createTranslator(
    { '{0} surface': '{0} поверхность', 'Project {0} unavailable': 'Проект {0} недоступен' },
    { '{0} surface': { placeholderChoices: { '{0}': { Next: 'Следующая', Previous: 'Предыдущая' } } } },
  );
  assert.equal(translate('Next surface'), 'Следующая поверхность');
  assert.equal(translate('Previous surface'), 'Предыдущая поверхность');
  assert.equal(translate('Project Next unavailable'), 'Проект Next недоступен');
});

test('context distinguishes pagination, mergeability and form steps', () => {
  const dom = new JSDOM('<nav aria-label="Results pagination"><button>Next</button></nav><form><button>Next</button></form><div><span>Mergeability</span><span>Clean</span></div><div>Clean</div>');
  const doc = dom.window.document;
  const dispose = mountRussian(doc, { 'Results pagination': 'Постраничный вывод', Next: 'Далее', Clean: 'Без изменений', Mergeability: 'Возможность слияния' }, undefined, {}, [
    { source: 'Next', translation: 'Следующая', ancestorAriaLabel: 'Results pagination' },
    { source: 'Clean', translation: 'Без конфликтов', siblingText: 'Mergeability' },
  ]);
  assert.equal(doc.querySelector('nav').getAttribute('aria-label'), 'Постраничный вывод');
  assert.equal(doc.querySelector('nav button').textContent, 'Следующая');
  assert.equal(doc.querySelector('form button').textContent, 'Далее');
  assert.equal(doc.querySelectorAll('div')[0].textContent, 'Возможность слиянияБез конфликтов');
  assert.equal(doc.querySelectorAll('div')[1].textContent, 'Без изменений');
  dispose();
  assert.equal(doc.querySelector('nav button').textContent, 'Next');
  dom.window.close();
});

test('account history follows its adjacent definition label', () => {
  const dom = new JSDOM('<dl><dt>Last used</dt><dd>Never</dd><dt>Usage refreshed</dt><dd>Never</dd></dl><button>Never</button>');
  const doc = dom.window.document;
  const dispose = mountRussian(doc, { Never: 'Никогда', 'Last used': 'Последнее использование', 'Usage refreshed': 'Обновление использования' }, undefined, {}, [
    { source: 'Never', translation: 'Никогда не использовался', precedingText: 'Last used' },
    { source: 'Never', translation: 'Никогда не обновлялась', precedingText: 'Usage refreshed' },
  ]);
  assert.deepEqual([...doc.querySelectorAll('dd')].map(x => x.textContent), ['Никогда не использовался', 'Никогда не обновлялась']);
  assert.equal(doc.querySelector('button').textContent, 'Никогда');
  dispose();
  dom.window.close();
});

// 30.11.2026 Уровни рассуждений остаются на английском: русские подписи не помещались и скрывали Max.
test('reasoning levels stay in English while the section heading is translated', () => {
  const levels = ['None', 'Low', 'Medium', 'Med', 'High', 'Extra High', 'XHigh', 'Ultracode', 'Max'];
  const dom = new JSDOM(`<html><body><div>Reasoning</div><div role="radiogroup" aria-label="Reasoning">${levels.map(l => `<button role="radio">${l}</button>`).join('')}</div><button>None</button></body></html>`);
  const doc = dom.window.document;
  const dispose = mountRussian(doc, dictionary, undefined, rules, read('./context-rules.json'));
  assert.deepEqual([...doc.querySelectorAll('[role=radio]')].map(x => x.textContent), levels);
  assert.equal(doc.querySelector('div').textContent, dictionary['Reasoning']);
  assert.equal(doc.querySelector('body > button').textContent, dictionary['None']);
  dispose();
  dom.window.close();
});

// 30.11.2026 Строки ленты действий: bb собирает их из частей, перевод – разбором фразы с согласованием чисел.
test('timeline phrases: plural forms, durations and summary groups', () => {
  const file = ['файл', 'файла', 'файлов'];
  assert.deepEqual([1, 2, 4, 5, 11, 12, 14, 21, 22, 25, 111, 101].map(n => `${n} ${pluralRu(n, file)}`),
    ['1 файл', '2 файла', '4 файла', '5 файлов', '11 файлов', '12 файлов', '14 файлов', '21 файл', '22 файла', '25 файлов', '111 файлов', '101 файл']);
  assert.deepEqual(['6s', '1m 5s', '2h 3m', '2h', '450ms'].map(duration), ['6 с', '1 мин 5 с', '2 ч 3 мин', '2 ч', '450 мс']);
  assert.equal(duration('6 seconds'), undefined);
  assert.deepEqual(translateSummary('Explored', '2 lists, 1 file, 2 searches, ran 1 tool'),
    { verb: 'Изучено:', rest: '2 списка, 1 файл, 2 поиска; выполнено: 1 инструмент' });
  assert.deepEqual(translateSummary('Ran', '6 commands, explored 4 lists, ran 2 tools'),
    { verb: 'Выполнено:', rest: '6 команд; изучено: 4 списка; выполнено: 2 инструмента' });
  assert.deepEqual(translateSummary('Running', '2 tools'), { verb: 'Выполняется:', rest: '2 инструмента' });
  assert.deepEqual(translateSummary('Ran', '4 commands, ran 1 tool, edited 4 files'),
    { verb: 'Выполнено:', rest: '4 команды, 1 инструмент; изменено: 4 файла' });
  assert.deepEqual(translateSummary('Researched', '2 search queries, 1 web page'),
    { verb: 'Поиск в интернете:', rest: '2 поисковых запроса, 1 веб-страница' });
  assert.deepEqual(translateSummary('Updated', 'plan 2 times, ran 1 subagent'), { verb: 'План обновлён:', rest: '2 раза; выполнено: 1 субагент' });
  assert.deepEqual(translateSummary('Updating', 'plan'), { verb: 'Обновляется', rest: 'план' });
  assert.deepEqual(translateSummary('Ran', '1 command, updating plan'), { verb: 'Выполнено:', rest: '1 команда; обновляется план' });
  assert.deepEqual(translateSummary('Waiting', 'for approval on 2 commands, 1 file change'),
    { verb: 'Ожидает', rest: 'подтверждения: 2 команды, 1 изменение файла' });
  assert.equal(translateSummary('Ran', '2 widgets'), undefined);
  // Одна часть, пометки и одиночные строки.
  assert.equal(translateRow(['Ran 4 tools', '1 error'], 0, 'Ran 4 tools'), 'Выполнено: 4 инструмента');
  assert.equal(translateRow(['Ran 4 tools', '1 error'], 1, '1 error'), '1 ошибка');
  assert.equal(translateRow(['Ran', '3 tools', '2 errors, 1 interrupted'], 2, '2 errors, 1 interrupted'), '2 ошибки, прервано: 1');
  assert.equal(translateRow(['Running', 'cua_get_window_state', '6s'], 0, 'Running'), 'Выполняется:');
  assert.equal(translateRow(['Running', 'cua_get_window_state', '6s'], 1, 'cua_get_window_state'), undefined);
  assert.equal(translateRow(['Running', 'cua_get_window_state', '6s'], 2, '6s'), '6 с');
  assert.equal(translateRow(['Thought', '1m 5s'], 1, '1m 5s'), '1 мин 5 с');
  assert.equal(translateRow(['Ran', '2 widgets'], 0, 'Ran'), 'Ran');
  assert.equal(translateRow(['Running cua_get_window_state'], 0, 'Running cua_get_window_state'), 'Выполняется: cua_get_window_state');
  assert.equal(translateRow(['Ran mcp__cua-driver__click', '2s'], 1, '2s'), '2 с');
  assert.equal(translateRow(['Ran tool', 'Bash'], 0, 'Ran tool'), undefined);
  assert.equal(translateRow(['Settings', 'General'], 0, 'Settings'), undefined);
  assert.equal(translateRowTitle('Explored 1 search (6s)'), 'Изучено: 1 поиск (6 с)');
  assert.equal(translateRowTitle('Running npm test (watch)', 'Running'), 'Выполняется: npm test (watch)');
  assert.equal(translateRowTitle('Reload page', 'Reload'), undefined);
});

test('timeline rows translate in the DOM and restore on dispose', async () => {
  const row = (title, ...parts) => `<span title="${title}">${parts.map(p => `<span>${p}</span>`).join(' ')}</span>`;
  const dom = new JSDOM(`<html><body>
    <div id="a">${row('Explored 2 lists, 1 file, 2 searches, ran 1 tool', 'Explored', '2 lists, 1 file, 2 searches, ran 1 tool')}</div>
    <div id="b">${row('Running 2 tools', 'Running', '2 tools')}</div>
    <div id="c"><span title="Ran 3 tools (1 error)"><span>Ran</span> <span>3 tools</span> <span><span>1 error</span></span></span></div>
    <div id="d">${row('Thought (6s)', 'Thought', '6s')}</div>
    <div id="e"><span>Running</span></div>
    <div data-message-column=""><div><span class="shrink-0 whitespace-nowrap text-xs leading-none text-muted-foreground"><svg></svg>Steer</span></div><p>Steer</p></div>
  </body></html>`);
  const doc = dom.window.document;
  const textOf = id => doc.getElementById(id).textContent.replace(/\s+/g, ' ').trim();
  const dispose = mountRussian(doc, dictionary, undefined, rules, read('./context-rules.json'));
  assert.equal(textOf('a'), 'Изучено: 2 списка, 1 файл, 2 поиска; выполнено: 1 инструмент');
  assert.equal(doc.querySelector('#a > span').title, 'Изучено: 2 списка, 1 файл, 2 поиска; выполнено: 1 инструмент');
  assert.equal(textOf('b'), 'Выполняется: 2 инструмента');
  assert.equal(textOf('c'), 'Выполнено: 3 инструмента 1 ошибка');
  assert.equal(doc.querySelector('#c > span').title, 'Выполнено: 3 инструмента (1 ошибка)');
  assert.equal(textOf('d'), 'Думал 6 с');
  assert.equal(textOf('e'), dictionary['Running']);
  assert.equal(doc.querySelector('[data-message-column] span').textContent, 'Корректировка');
  assert.equal(doc.querySelector('[data-message-column] p').textContent, 'Steer');
  // React меняет текст строки на месте: счётчик и статус переводятся заново.
  doc.querySelector('#b > span > span:last-child').firstChild.data = '3 tools';
  doc.querySelector('#b > span > span:first-child').firstChild.data = 'Ran';
  doc.querySelector('#b > span').setAttribute('title', 'Ran 3 tools');
  await tick();
  assert.equal(textOf('b'), 'Выполнено: 3 инструмента');
  assert.equal(doc.querySelector('#b > span').title, 'Выполнено: 3 инструмента');
  dispose();
  assert.equal(textOf('a'), 'Explored 2 lists, 1 file, 2 searches, ran 1 tool');
  assert.equal(doc.querySelector('#a > span').title, 'Explored 2 lists, 1 file, 2 searches, ran 1 tool');
  assert.equal(doc.querySelector('[data-message-column] span').textContent, 'Steer');
  dom.window.close();
});

// 30.11.2026 Режимы прав, уровни обслуживания и CLI-значения не переводятся.
test('permission modes, service tiers and CLI values stay in English', () => {
  for (const key of ['Accept Edits', 'Approve for me', 'Full Access', 'Plan Mode', 'Fast', 'Ultrafast', 'Checkout', 'LIMIT']) {
    assert.equal(dictionary[key], key);
  }
  assert.match(dictionary['Use --kind orphans, development, worktrees, or externalWorktrees.'], /worktrees или externalWorktrees/);
  for (const value of Object.values(dictionary)) assert.doesNotMatch(value, /подчин[её]нн\S* агент|предустановк/i);
});

test('initial render, attributes, user content, edits and reversible disposal', async () => {
  const dom = new JSDOM('<html lang="en"><body><button title="Settings">Settings</button><input placeholder="Search commands" value="Settings"><pre>Settings</pre><div contenteditable="true">Settings</div><div data-message-seq="1">Settings</div><div data-sidebar-thread-id="t">Settings</div></body></html>');
  const doc = dom.window.document;
  const dispose = mountRussian(doc, dictionary);
  assert.equal(doc.querySelector('button').textContent, dictionary['Settings']);
  assert.equal(doc.querySelector('button').title, dictionary['Settings']);
  assert.equal(doc.querySelector('input').value, 'Settings');
  for (const selector of ['pre', '[contenteditable]', '[data-message-seq]', '[data-sidebar-thread-id]']) {
    assert.equal(doc.querySelector(selector).textContent, 'Settings');
  }
  assert.equal(doc.documentElement.lang, 'ru');
  const button = doc.createElement('button');
  button.textContent = 'Cancel';
  doc.body.append(button);
  await tick();
  assert.equal(button.textContent, dictionary['Cancel']);
  button.firstChild.data = 'Delete';
  await tick();
  assert.equal(button.textContent, dictionary['Delete']);
  button.setAttribute('title', 'New project');
  await tick();
  assert.equal(button.title, dictionary['New project']);
  dispose();
  dispose();
  assert.equal(button.textContent, 'Delete');
  assert.equal(button.title, 'New project');
  assert.equal(doc.querySelector('button').textContent, 'Settings');
  assert.equal(doc.documentElement.lang, 'en');
  button.firstChild.data = 'Cancel';
  await tick();
  assert.equal(button.textContent, 'Cancel');
  dom.window.close();
});

test('abort restores UI without overwriting later user changes', async () => {
  const dom = new JSDOM('<button title="Settings">Settings</button>');
  const doc = dom.window.document;
  const abort = new AbortController();
  mountRussian(doc, dictionary, abort.signal);
  doc.querySelector('button').firstChild.data = 'User text';
  doc.querySelector('button').title = 'User tooltip';
  await tick();
  abort.abort();
  assert.equal(doc.querySelector('button').textContent, 'User text');
  assert.equal(doc.querySelector('button').title, 'User tooltip');
  assert.equal(doc.documentElement.getAttribute('lang'), null);
  dom.window.close();
});

test('preserves original nodes and click handlers', () => {
  const dom = new JSDOM('<button>Settings</button>');
  const doc = dom.window.document;
  const button = doc.querySelector('button');
  const node = button.firstChild;
  let clicks = 0;
  button.addEventListener('click', () => clicks++);
  const dispose = mountRussian(doc, dictionary);
  assert.equal(button.firstChild, node);
  button.click();
  assert.equal(clicks, 1);
  dispose();
  dom.window.close();
});

test('removed nodes are restored before reuse as user content', async () => {
  const dom = new JSDOM('<button>Settings</button>');
  const doc = dom.window.document;
  const dispose = mountRussian(doc, dictionary);
  const button = doc.querySelector('button');
  button.remove();
  await tick();
  assert.equal(button.textContent, 'Settings');
  dispose();
  dom.window.close();
});

// 26.11.2026 Разметка строки окна лимита – как в bb--provider-usage (BB 0.50).
const usageRow = (label, remaining) => `<button type="button" aria-expanded="false" title="${label} · Resets in 1 hr 24 min">`
  + `<span><span>${label}</span><span></span><span class="text-right tabular-nums">13%</span>`
  + `<span aria-hidden="true" class="min-w-9 text-right tabular-nums">${remaining}</span></span></button>`;

test('reset time formatting and remaining parsing', () => {
  const now = new Date(2026, 10, 26, 20, 0);
  assert.equal(formatReset(new Date(2026, 10, 26, 21, 52), now), '21:52');
  assert.equal(formatReset(new Date(2026, 11, 1, 10, 58), now), 'вт 01.12 10:58');
  assert.equal(parseRemaining('1h 24m'), 84 * 60000);
  assert.equal(parseRemaining('45m'), 45 * 60000);
  assert.equal(parseRemaining('3h'), 180 * 60000);
  assert.equal(parseRemaining('2d 4h'), null);
  assert.equal(parseRemaining('now'), null);
});

test('usage panel shows reset moment from component props, falls back to remaining, restores on abort', async () => {
  const dom = new JSDOM(usageRow('5h', '1h 24m') + usageRow('7d', '2d 4h') + usageRow('7d · Fable', '2d 4h'));
  const doc = dom.window.document;
  const [five, week, fable] = doc.querySelectorAll('button');
  const resetsAt = new Date(Date.now() + 4 * 86400000);
  resetsAt.setSeconds(0, 0);
  week['__reactFiber$test'] = { memoizedProps: {}, return: { memoizedProps: { window: { resetsAt: resetsAt.toISOString() } } } };
  const cell = button => button.querySelector('span[aria-hidden]');
  const abort = new AbortController();
  mountUsageResets(doc, abort.signal);
  const expectedFive = formatReset(new Date(Date.now() + 84 * 60000));
  assert.equal(cell(five).textContent, expectedFive);
  assert.equal(cell(week).textContent, formatReset(resetsAt));
  assert.equal(cell(fable).textContent, '2d 4h');
  cell(five).textContent = '1h 23m';
  await tick();
  assert.equal(cell(five).textContent, formatReset(new Date(Date.now() + 83 * 60000)));
  assert.equal(doc.querySelectorAll('button')[0].firstChild.firstChild.textContent, '5h');
  abort.abort();
  assert.equal(cell(five).textContent, '1h 23m');
  assert.equal(cell(week).textContent, '2d 4h');
  assert.equal(cell(week).getAttribute('title'), null);
  dom.window.close();
});

test('compiled plugin registers and mounts against the shared runtime', async () => {
  const dom = new JSDOM(`<button>Settings</button><button>New project</button>`);
  globalThis.document = dom.window.document;
  globalThis.__bbPluginRuntime = { pluginSdkApp: { definePluginApp: setup => ({ setup }) } };
  try {
    const bundle = await import('./dist/app.js');
    const registrations = [];
    bundle.default.setup({ contentScripts: { register: value => registrations.push(value) } });
    assert.deepEqual(registrations.map(x => x.id), ['russian-interface', 'usage-reset-times']);
    const abort = new AbortController();
    const dispose = registrations[0].mount({ pluginId: 'ru', generation: 1, signal: abort.signal });
    assert.equal(document.body.textContent, dictionary['Settings'] + dictionary['New project']);
    abort.abort();
    dispose();
    assert.equal(document.body.textContent, 'SettingsNew project');
  } finally {
    delete globalThis.document;
    delete globalThis.__bbPluginRuntime;
    dom.window.close();
  }
});
