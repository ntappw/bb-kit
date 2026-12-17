import test from 'node:test';
import assert from 'node:assert/strict';
import { shouldOpen } from './pin.ts';

test('opens a closed card', () => assert.ok(shouldOpen('false', false, false, false)));
test('never toggles an open or unknown trigger', () => {
  for (const state of ['true', null]) assert.ok(!shouldOpen(state, false, false, false));
});
test('waits for other disclosures, disabled buttons and background windows', () => {
  assert.ok(!shouldOpen('false', false, true, false));
  assert.ok(!shouldOpen('false', true, false, false));
  assert.ok(!shouldOpen('false', false, false, true));
});
