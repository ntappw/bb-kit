// 26.11.2026 Тесты списка вкладок: открытие справа от активной, закрытие, перенос, сохранение, сосед после закрытия.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';

const source = ts.transpileModule(fs.readFileSync(new URL('./tabs-store.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { createTabsStore, neighborAfterClose, storageKey, maxTabs } =
  await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));

const memory = (initial = {}) => {
  const data = { ...initial };
  return { data, getItem: k => data[k] ?? null, setItem: (k, v) => { data[k] = v; } };
};

test('open inserts right of the active tab and ignores duplicates', () => {
  const store = createTabsStore(memory());
  store.open('a');
  store.open('b', 'a');
  store.open('c', 'a');
  store.open('b', 'c');
  assert.deepEqual(store.get(), ['a', 'c', 'b']);
  store.open('d', 'missing');
  assert.deepEqual(store.get(), ['a', 'c', 'b', 'd']);
});

test('close, move and notifications', () => {
  const store = createTabsStore(memory());
  let calls = 0;
  const off = store.subscribe(() => calls++);
  for (const id of ['a', 'b', 'c', 'd']) store.open(id);
  store.move('d', 'a');
  assert.deepEqual(store.get(), ['d', 'a', 'b', 'c']);
  store.move('d', null);
  assert.deepEqual(store.get(), ['a', 'b', 'c', 'd']);
  store.close(['b', 'x']);
  assert.deepEqual(store.get(), ['a', 'c', 'd']);
  const before = calls;
  store.close(['x']);
  store.open('a');
  assert.equal(calls, before);
  off();
  store.close(['a']);
  assert.equal(calls, before);
});

test('persists, survives bad data and caps the count', () => {
  const storage = memory();
  const store = createTabsStore(storage);
  store.open('a');
  store.open('b');
  assert.deepEqual(createTabsStore(storage).get(), ['a', 'b']);
  assert.deepEqual(createTabsStore(memory({ [storageKey]: '{bad' })).get(), []);
  assert.deepEqual(createTabsStore(memory({ [storageKey]: '["a",1,"a",""]' })).get(), ['a']);
  const big = createTabsStore(memory());
  for (let i = 0; i < maxTabs + 5; i++) big.open('t' + i);
  assert.equal(big.get().length, maxTabs);
  assert.equal(big.get().at(-1), 't' + (maxTabs + 4));
  assert.doesNotThrow(() => createTabsStore(null).open('a'));
});

test('stale entries at the right never evict live tabs at the left', () => {
  const live = ['a', 'b', 'c'];
  const stale = Array.from({ length: maxTabs - live.length }, (_, i) => 'gone' + i);
  const storage = memory({ [storageKey]: JSON.stringify([...live, ...stale]) });
  const store = createTabsStore(storage);
  store.open('new', 'b', new Set(live));
  assert.deepEqual(store.get(), ['a', 'b', 'new', 'c']);
  assert.deepEqual(createTabsStore(storage).get(), store.get());
});

test('opening a restored tab cleans up stale ids without moving the current tab', () => {
  const storage = memory({ [storageKey]: '["a","gone","current","b"]' });
  const store = createTabsStore(storage);
  store.open('current', null, new Set(['a', 'b']));
  assert.deepEqual(createTabsStore(storage).get(), ['a', 'current', 'b']);
});

test('neighbor after closing the active tab', () => {
  const tabs = ['a', 'b', 'c', 'd'];
  assert.equal(neighborAfterClose(tabs, ['b'], 'c'), 'c');
  assert.equal(neighborAfterClose(tabs, ['b'], 'b'), 'c');
  assert.equal(neighborAfterClose(tabs, ['c', 'd'], 'd'), 'b');
  assert.equal(neighborAfterClose(tabs, tabs, 'a'), null);
});
