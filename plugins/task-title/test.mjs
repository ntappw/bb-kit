import test from 'node:test';
import assert from 'node:assert/strict';
import plugin, { taskTitle } from './server.ts';

const exact = '[ABC-17] Починить  «Вход»: API_v2 / UI!';
for (const label of ['Название задачи:', 'Задача:', 'Наименование задачи:']) {
  test(label, () => {
    assert.equal(taskTitle(label + ' ' + exact + '\nОписание: текст'), exact);
    assert.equal(taskTitle('Введение\r\n' + label.toUpperCase() + '\r\n\r\n' + exact), exact);
  });
}

test('skips missing values, prose, quoted examples and code', () => {
  for (const text of ['Моя задача: пример', 'Задача:\nОписание: текст', 'Задача:', '> Задача: пример',
    '```\nЗадача: пример\n```']) assert.equal(taskTitle(text), undefined);
});

function setup(update) {
  const handlers = {};
  const registry = { on: (name, fn) => { handlers[name] = fn; } };
  plugin({ events: registry, experimental_hooks: registry, sdk: { threads: { update } }, log: { warn() {} } });
  const thread = { id: 'one', status: 'pending', title: null };
  return {
    create: extra => handlers['thread.created']({ thread: { ...thread, ...extra } }),
    send: (text, initiator = 'user') => handlers['message.dispatch']({ thread, input: { text }, initiator }),
  };
}

test('only the first user submission in a new thread can supply the title', async () => {
  const updates = [];
  const { create, send } = setup(args => updates.push(args));
  await send('Задача: old thread');
  create({});
  assert.deepEqual(await send('Задача: ' + exact), { action: 'proceed' });
  await send('Задача: later');
  assert.deepEqual(updates, [{ threadId: 'one', title: exact }]);
});

test('does not replace existing titles or accept follow-ups, forks or agent messages', async () => {
  const updates = [];
  const { create, send } = setup(args => updates.push(args));
  create({});
  await send('Обычный вопрос');
  await send('Задача: later');
  create({ title: 'Manual' });
  await send('Задача: replacement');
  create({ sourceThreadId: 'first' });
  await send('Задача: fork');
  create({});
  await send('Задача: internal', 'agent');
  assert.deepEqual(updates, []);
});

test('a failed rename does not block the message', async () => {
  const { create, send } = setup(async () => { throw new Error('offline'); });
  create({});
  assert.deepEqual(await send('Задача: test'), { action: 'proceed' });
});
