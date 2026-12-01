// 30.11.2026 CSS плагина по настройкам: ширина ленты диалога и вид кода внутри строки.
// 01.12.2026 Режимы ширины и плашка проекта под полем ввода открытого треда.
// 01.12.2026 Ширина выпадающего списка проектов.

// 30.11.2026 Класс, которым bb ограничивает ленту диалога и поле ввода (bb 0.50).
export const chatWidthSelector = '.max-w-\\[760px\\]';
// 30.11.2026 Класс кода внутри строки в ответах агента (bb 0.50).
export const inlineCodeSelector = 'code.bg-muted\\/70';
// 01.12.2026 Плашка проекта под полем ввода открытого треда (bb 0.50): h-6 min-w-0 max-w-[10rem] shrink.
// По одному max-w-[10rem] нельзя: этот класс есть и у выбора ветки слияния в плагине git.
export const projectChipSelector = '.h-6.min-w-0.max-w-\\[10rem\\].shrink';
// 01.12.2026 Выпадающий список проектов (bb 0.50): содержимое popover с w-52 и поиском cmdk внутри.
// По aria-label искать нельзя: плагин ru переводит его в «Проект». Список окружений - min-w-52, не задевается.
export const projectMenuSelector = '.bg-popover.w-52:has([cmdk-root])';

export const defaultChatWidth = 1200;
export const minChatWidth = 600;
export const maxChatWidth = 4000;

export const defaultProjectChipWidth = 300;
export const minProjectChipWidth = 100;
export const maxProjectChipWidth = 1000;

export const defaultProjectMenuWidth = 400;
export const minProjectMenuWidth = 150;
export const maxProjectMenuWidth = 800;
// 01.12.2026 Предел для режима auto: не шире 40rem и места, которое Radix оставляет под popover.
const projectMenuAutoLimit = 'min(40rem, var(--radix-popover-content-available-width, 100vw))';

// 01.12.2026 auto - растянуть до доступного места, standard - как в bb, custom - своя ширина в px.
export const widthModes = ['auto', 'standard', 'custom'] as const;
export type WidthMode = (typeof widthModes)[number];

export const chatWidthModeLabels: Record<WidthMode, string> = {
  auto: 'Автоматически (на всю ширину окна)',
  standard: 'Как в bb (760 px)',
  custom: 'Своя ширина',
};

export const projectChipModeLabels: Record<WidthMode, string> = {
  auto: 'Автоматически (по длине имени)',
  standard: 'Как в bb (160 px)',
  custom: 'Своя ширина',
};

export const projectMenuModeLabels: Record<WidthMode, string> = {
  auto: 'Автоматически (по самому длинному имени)',
  standard: 'Как в bb (208 px)',
  custom: 'Своя ширина',
};

export const defaultChatWidthMode: WidthMode = 'custom';
export const defaultProjectChipMode: WidthMode = 'auto';
export const defaultProjectMenuMode: WidthMode = 'auto';

export const inlineCodeStyles = ['standard', 'soft', 'bright'] as const;
export type InlineCodeStyle = (typeof inlineCodeStyles)[number];

export const inlineCodeLabels: Record<InlineCodeStyle, string> = {
  standard: 'Как в bb',
  soft: 'Мягкая подсветка',
  bright: 'Яркая подсветка',
};

// 30.11.2026 Доли акцентного цвета темы: фон, текст, рамка.
const inlineCodeMix: Record<Exclude<InlineCodeStyle, 'standard'>, [number, number, number]> = {
  soft: [10, 45, 20],
  bright: [18, 70, 35],
};

// 01.12.2026 0 - без ограничения; иначе целое число в пределах, мусор - значение по умолчанию.
function normalizeWidth(value: unknown, fallback: number, min: number, max: number): number {
  const width = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(width)) return fallback;
  if (width === 0) return 0;
  return Math.min(max, Math.max(min, Math.round(width)));
}

export function normalizeChatWidth(value: unknown): number {
  return normalizeWidth(value, defaultChatWidth, minChatWidth, maxChatWidth);
}

export function normalizeProjectChipWidth(value: unknown): number {
  return normalizeWidth(value, defaultProjectChipWidth, minProjectChipWidth, maxProjectChipWidth);
}

export function normalizeProjectMenuWidth(value: unknown): number {
  return normalizeWidth(value, defaultProjectMenuWidth, minProjectMenuWidth, maxProjectMenuWidth);
}

export function normalizeWidthMode(value: unknown, fallback: WidthMode): WidthMode {
  return widthModes.includes(value as WidthMode) ? (value as WidthMode) : fallback;
}

export function normalizeInlineCode(value: unknown): InlineCodeStyle {
  return inlineCodeStyles.includes(value as InlineCodeStyle) ? (value as InlineCodeStyle) : 'bright';
}

// 01.12.2026 Значение max-width по режиму; null - правило не нужно, остается ширина bb.
function maxWidthValue(mode: WidthMode, width: number): string | null {
  if (mode === 'standard') return null;
  if (mode === 'auto' || width === 0) return 'none';
  return `min(${width}px, 100%)`;
}

export interface LayoutSettings {
  chatWidthMode?: unknown;
  chatWidth?: unknown;
  projectChipMode?: unknown;
  projectChipWidth?: unknown;
  projectMenuMode?: unknown;
  projectMenuWidth?: unknown;
  inlineCode?: unknown;
}

export function buildCss(settings: LayoutSettings): string {
  const rules: string[] = [];

  const chatMode = normalizeWidthMode(settings.chatWidthMode, defaultChatWidthMode);
  const chatMaxWidth = maxWidthValue(chatMode, normalizeChatWidth(settings.chatWidth ?? defaultChatWidth));
  if (chatMaxWidth !== null) {
    rules.push(`${chatWidthSelector} { max-width: ${chatMaxWidth} !important; }`);
  }

  const chipMode = normalizeWidthMode(settings.projectChipMode, defaultProjectChipMode);
  const chipMaxWidth = maxWidthValue(
    chipMode,
    normalizeProjectChipWidth(settings.projectChipWidth ?? defaultProjectChipWidth),
  );
  if (chipMaxWidth !== null) {
    rules.push(`${projectChipSelector} { max-width: ${chipMaxWidth} !important; }`);
  }

  // 01.12.2026 Список проектов: auto - по содержимому, custom - своя ширина, 0 - тоже по содержимому.
  const menuMode = normalizeWidthMode(settings.projectMenuMode, defaultProjectMenuMode);
  const menuWidth = normalizeProjectMenuWidth(settings.projectMenuWidth ?? defaultProjectMenuWidth);
  if (menuMode !== 'standard') {
    const width = menuMode === 'auto' || menuWidth === 0 ? 'max-content' : `${menuWidth}px`;
    rules.push(
      `${projectMenuSelector} { width: ${width} !important; min-width: 13rem;` +
        ` max-width: ${projectMenuAutoLimit} !important; }`,
    );
  }

  const style = normalizeInlineCode(settings.inlineCode);
  if (style !== 'standard') {
    const [bg, text, border] = inlineCodeMix[style];
    rules.push(
      `${inlineCodeSelector} {` +
        ` background-color: color-mix(in oklab, var(--primary) ${bg}%, transparent) !important;` +
        ` color: color-mix(in oklab, var(--primary) ${text}%, var(--foreground)) !important;` +
        ` border: 1px solid color-mix(in oklab, var(--primary) ${border}%, transparent); }`,
    );
  }
  return rules.join('\n');
}
