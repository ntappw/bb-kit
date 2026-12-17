import test from 'node:test';
import assert from 'node:assert/strict';
import { preferredProject, sectionOf } from './project.ts';

const projects = [{ id: 'a' }, { id: 'b' }, { id: 'personal', isPersonal: true }];
const thread = (projectId, updatedAt, sectionId = 's') => ({ projectId, updatedAt, sectionId });
const choose = (...threads) => preferredProject('s', threads, projects);

test('frequency wins over recency and other sections', () => {
  assert.equal(choose(thread('a', 1), thread('a', 2), thread('b', 9), thread('b', 10, 'x')), 'a');
});
test('ties use the most recent thread regardless of order', () => {
  assert.equal(choose(thread('a', 1), thread('b', 2)), 'b');
  assert.equal(choose(thread('b', 2), thread('a', 1)), 'b');
});
test('no eligible folder leaves the default intact', () => {
  assert.equal(choose(thread('personal', 1), thread('gone', 2),
    { ...thread('a', 3), isHidden: true }, { ...thread('b', 4), isArchived: true }), undefined);
});
test('distinguishes ungrouped from unresolved', () => {
  assert.equal(sectionOf(null), undefined);
  assert.equal(sectionOf('{'), undefined);
  assert.equal(sectionOf('{"sectionId":"s"}'), 's');
  assert.equal(sectionOf('{"sectionId":null}'), null);
  assert.equal(preferredProject(null, [thread('a', 1, null), thread('b', 2)], projects), 'a');
});
