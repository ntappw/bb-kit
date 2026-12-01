// 30.11.2026 Тесты CSS по настройкам: ширина, пределы, мусор в настройках, стили кода.
// 01.12.2026 Режимы ширины ленты и плашки проекта, ширина списка проектов.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';

const source = ts.transpileModule(fs.readFileSync(new URL('./styles.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const {
  buildCss,
  normalizeChatWidth,
  normalizeProjectChipWidth,
  normalizeWidthMode,
  normalizeInlineCode,
  defaultChatWidth,
  minChatWidth,
  maxChatWidth,
  minProjectChipWidth,
  maxProjectChipWidth,
  normalizeProjectMenuWidth,
  minProjectMenuWidth,
  maxProjectMenuWidth,
} =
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

const chip = /\.h-6\.min-w-0\.max-w-\\\[10rem\\\]\.shrink \{ max-width: ([^;]+) !important; \}/;
const chat = /\.max-w-\\\[760px\\\] \{ max-width: ([^;]+) !important; \}/;

test('chat width modes', () => {
  assert.equal(buildCss({ chatWidthMode: 'auto', chatWidth: 1400 }).match(chat)[1], 'none');
  assert.doesNotMatch(buildCss({ chatWidthMode: 'standard' }), chat);
  assert.equal(buildCss({ chatWidthMode: 'custom', chatWidth: 1400 }).match(chat)[1], 'min(1400px, 100%)');
  assert.equal(buildCss({ chatWidthMode: 'weird', chatWidth: 1400 }).match(chat)[1], 'min(1400px, 100%)');
});

test('project chip: auto by default, standard, custom, limits', () => {
  assert.equal(buildCss({}).match(chip)[1], 'none');
  assert.doesNotMatch(buildCss({ projectChipMode: 'standard' }), chip);
  assert.equal(buildCss({ projectChipMode: 'custom', projectChipWidth: 320 }).match(chip)[1], 'min(320px, 100%)');
  assert.equal(buildCss({ projectChipMode: 'custom', projectChipWidth: 0 }).match(chip)[1], 'none');
  assert.equal(normalizeProjectChipWidth(5), minProjectChipWidth);
  assert.equal(normalizeProjectChipWidth(99999), maxProjectChipWidth);
  assert.equal(normalizeWidthMode('x', 'auto'), 'auto');
});

const menu = /\.bg-popover\.w-52:has\(\[cmdk-root\]\) \{ width: ([^;]+) !important;/;

test('project menu: auto by default, standard, custom, limits', () => {
  assert.equal(buildCss({}).match(menu)[1], 'max-content');
  assert.match(buildCss({}), /max-width: min\(40rem, var\(--radix-popover-content-available-width, 100vw\)\) !important/);
  assert.doesNotMatch(buildCss({ projectMenuMode: 'standard' }), menu);
  assert.equal(buildCss({ projectMenuMode: 'custom', projectMenuWidth: 420 }).match(menu)[1], '420px');
  assert.equal(buildCss({ projectMenuMode: 'custom', projectMenuWidth: 0 }).match(menu)[1], 'max-content');
  assert.equal(normalizeProjectMenuWidth(5), minProjectMenuWidth);
  assert.equal(normalizeProjectMenuWidth(99999), maxProjectMenuWidth);
});
