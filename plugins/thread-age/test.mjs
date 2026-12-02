// 02.12.2026 Тесты давности треда: короткий формат, источник времени, скрытие у работающих тредов.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';

const source = ts.transpileModule(fs.readFileSync(new URL('./age.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { formatAge, activityAt, isBusy, ageLabel } =
  await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));

const minute = 60 * 1000;
const hour = 60 * minute;
const day = 24 * hour;

test('short age: minutes, hours, days, months, years', () => {
  assert.equal(formatAge(0), '<1м');
  assert.equal(formatAge(59 * 1000), '<1м');
  assert.equal(formatAge(minute), '1м');
  assert.equal(formatAge(59 * minute + 59 * 1000), '59м');
  assert.equal(formatAge(hour), '1ч');
  assert.equal(formatAge(23 * hour + 59 * minute), '23ч');
  assert.equal(formatAge(day), '1д');
  assert.equal(formatAge(29 * day), '29д');
  assert.equal(formatAge(30 * day), '1мес');
  assert.equal(formatAge(61 * day), '2мес');
  assert.equal(formatAge(100 * day), '3мес');
  assert.equal(formatAge(364 * day), '11мес');
  assert.equal(formatAge(365 * day), '1г');
  assert.equal(formatAge(-5000), '<1м');
});

test('activity time: latest attention, else creation', () => {
  assert.equal(activityAt({ status: 'idle', latestAttentionAt: 2000, createdAt: 1000 }), 2000);
  assert.equal(activityAt({ status: 'idle', latestAttentionAt: 0, createdAt: 1000 }), 1000);
});

test('running threads get no label', () => {
  for (const status of ['pending', 'starting', 'active', 'stopping']) {
    assert.ok(isBusy({ status, latestAttentionAt: 1, createdAt: 1 }));
  }
  assert.ok(!isBusy({ status: 'idle', latestAttentionAt: 1, createdAt: 1 }));
  assert.ok(!isBusy({ status: 'error', latestAttentionAt: 1, createdAt: 1 }));
  const now = Date.UTC(2026, 11, 2, 15, 0);
  assert.equal(ageLabel({ status: 'active', latestAttentionAt: now - hour, createdAt: 0 }, now), null);
  const label = ageLabel({ status: 'idle', latestAttentionAt: now - 3 * hour, createdAt: 0 }, now);
  assert.equal(label.text, '3ч');
  assert.match(label.title, /^Последняя активность: /);
  assert.equal(ageLabel({ status: 'idle', latestAttentionAt: 0, createdAt: 0 }, now), null);
});
