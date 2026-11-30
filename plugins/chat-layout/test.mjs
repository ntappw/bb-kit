// 30.11.2026 Тесты CSS по настройкам: ширина, пределы, мусор в настройках, стили кода.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';

const source = ts.transpileModule(fs.readFileSync(new URL('./styles.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { buildCss, normalizeChatWidth, normalizeInlineCode, defaultChatWidth, minChatWidth, maxChatWidth } =
  await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));

test('chat width: default, limits, zero and garbage', () => {
  assert.equal(normalizeChatWidth(1400), 1400);
  assert.equal(normalizeChatWidth(0), 0);
  assert.equal(normalizeChatWidth(100), minChatWidth);
  assert.equal(normalizeChatWidth(99999), maxChatWidth);
  assert.equal(normalizeChatWidth('abc'), defaultChatWidth);
  assert.equal(normalizeChatWidth(1000.6), 1001);
});

test('css escapes bb class names', () => {
  const css = buildCss({ chatWidth: 1200, inlineCode: 'bright' });
  assert.match(css, /^\.max-w-\\\[760px\\\] \{ max-width: min\(1200px, 100%\) !important; \}/);
  assert.match(css, /code\.bg-muted\\\/70 \{/);
  assert.match(css, /var\(--primary\) 18%/);
});

test('zero width removes the limit', () => {
  assert.match(buildCss({ chatWidth: 0, inlineCode: 'standard' }), /max-width: none !important/);
});

test('inline code styles', () => {
  assert.doesNotMatch(buildCss({ chatWidth: 1200, inlineCode: 'standard' }), /code\./);
  assert.match(buildCss({ chatWidth: 1200, inlineCode: 'soft' }), /var\(--primary\) 10%/);
  assert.equal(normalizeInlineCode('weird'), 'bright');
  assert.match(buildCss({}), /min\(1200px, 100%\)/);
});
