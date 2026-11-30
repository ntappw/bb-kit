// 30.11.2026 CSS плагина по настройкам: ширина ленты диалога и вид кода внутри строки.

// 30.11.2026 Класс, которым bb ограничивает ленту диалога и поле ввода (bb 0.50).
export const chatWidthSelector = '.max-w-\\[760px\\]';
// 30.11.2026 Класс кода внутри строки в ответах агента (bb 0.50).
export const inlineCodeSelector = 'code.bg-muted\\/70';

export const defaultChatWidth = 1200;
export const minChatWidth = 600;
export const maxChatWidth = 4000;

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

// 30.11.2026 0 - без ограничения; иначе целое число в допустимых пределах, мусор - значение по умолчанию.
export function normalizeChatWidth(value: unknown): number {
  const width = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(width)) return defaultChatWidth;
  if (width === 0) return 0;
  return Math.min(maxChatWidth, Math.max(minChatWidth, Math.round(width)));
}

export function normalizeInlineCode(value: unknown): InlineCodeStyle {
  return inlineCodeStyles.includes(value as InlineCodeStyle) ? (value as InlineCodeStyle) : 'bright';
}

export function buildCss(settings: { chatWidth?: unknown; inlineCode?: unknown }): string {
  const rules: string[] = [];
  const width = normalizeChatWidth(settings.chatWidth ?? defaultChatWidth);
  const maxWidth = width === 0 ? 'none' : `min(${width}px, 100%)`;
  rules.push(`${chatWidthSelector} { max-width: ${maxWidth} !important; }`);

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
