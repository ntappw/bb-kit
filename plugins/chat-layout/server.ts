import type { BbPluginApi } from '@get-bb/plugin-sdk';
import { z } from 'zod';
import {
  defaultChatWidth,
  inlineCodeLabels,
  inlineCodeStyles,
  maxChatWidth,
  minChatWidth,
} from './styles';

// 30.11.2026 Настройки плагина: видны в Settings и меняются командой bb plugin config chat-layout set.
export default function plugin(bb: BbPluginApi) {
  bb.settings.define({
    chatWidth: {
      type: 'number',
      label: 'Ширина ленты диалога, px',
      description: `Стандарт bb - 760. 0 - на всю ширину окна. От ${minChatWidth} до ${maxChatWidth}.`,
      experimental_schema: z
        .number()
        .int('Нужно целое число')
        .refine(
          (value) => value === 0 || (value >= minChatWidth && value <= maxChatWidth),
          `0 или от ${minChatWidth} до ${maxChatWidth}`,
        ),
      default: defaultChatWidth,
    },
    inlineCode: {
      type: 'select',
      label: 'Код внутри текста',
      description: 'Вставки кода в тексте ответов: подложка и текст в цвете акцента темы, с рамкой.',
      options: [...inlineCodeStyles],
      experimental_optionLabels: inlineCodeLabels,
      default: 'bright',
    },
  });
  bb.log.info('Внешний вид: стили включены.');
}
