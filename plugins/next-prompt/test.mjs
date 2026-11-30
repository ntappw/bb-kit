// 26.11.2026 Тесты подсказок: очистка текста, последняя директива по положению в документе, скрытие.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import { JSDOM } from 'jsdom';

const load = async file => {
  const source = ts.transpileModule(fs.readFileSync(new URL(file, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  return import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
};
const { cleanSuggestion, createSuggestionStore, maxSuggestionLength } = await load('./suggestion-store.ts');
const { nextPromptInstructions } = await load('./server.ts');

test('suggestion text is one trimmed line within the limit', () => {
  assert.equal(cleanSuggestion('  Проверь\n задачу   0185 '), 'Проверь задачу 0185');
  assert.equal(cleanSuggestion('   '), null);
  assert.equal(cleanSuggestion(undefined), null);
  assert.equal(cleanSuggestion('x'.repeat(maxSuggestionLength + 50)).length, maxSuggestionLength);
});

test('latest directive wins by document position, per thread, and can be dismissed', () => {
  const dom = new JSDOM('<div id="a"></div><div id="b"></div><div id="c"></div>');
  const doc = dom.window.document;
  const store = createSuggestionStore();
  let calls = 0;
  store.subscribe(() => calls++);
  store.add('t1', 'k2', { messageId: 'm2', text: 'второй', node: doc.getElementById('b') });
  store.add('t1', 'k1', { messageId: 'm1', text: 'первый', node: doc.getElementById('a') });
  store.add('t2', 'k3', { messageId: 'm3', text: 'другой диалог', node: doc.getElementById('c') });
  assert.deepEqual(store.latest('t1'), { messageId: 'm2', text: 'второй' });
  assert.deepEqual(store.latest('t2'), { messageId: 'm3', text: 'другой диалог' });
  assert.equal(store.latest('t3'), null);
  store.dismiss('t1', 'm2');
  assert.equal(store.latest('t1'), null);
  store.add('t1', 'k4', { messageId: 'm4', text: 'новый', node: doc.getElementById('c') });
  assert.equal(store.latest('t1').text, 'новый');
  store.remove('t1', 'k4');
  assert.equal(store.latest('t1'), null);
  assert.ok(calls >= 6);
  dom.window.close();
});

test('agent instruction describes the directive', () => {
  assert.match(nextPromptInstructions, /::next-prompt\{text="\.\.\."\}/);
});
