import test from 'node:test';
import assert from 'node:assert/strict';
import { resetLabel, windowLabel } from './usage.ts';

test('time until reset rounds up to the nearest minute', () => {
  const relative = ms => resetLabel(new Date(ms).toISOString(), 0);
  assert.equal(relative(1), '1 мин');
  assert.equal(relative(3600001), '1 ч 1 мин');
  assert.equal(relative(90000000), '1 д 1 ч');
  assert.equal(relative(0), 'ожидаем сброс');
});

test('missing times stay blank', () => {
  assert.equal(resetLabel(null, 0), '');
  assert.equal(resetLabel('invalid', 0), '');
});

test('preserves provider-specific windows', () => {
  assert.equal(windowLabel('Weekly limit'), 'Неделя');
  assert.equal(windowLabel('Weekly (Sonnet)'), 'Weekly (Sonnet)');
});
