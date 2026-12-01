import type { BbPluginApi } from '@get-bb/plugin-sdk';
import { z } from 'zod';
import {
  chatWidthModeLabels,
  defaultChatWidth,
  defaultChatWidthMode,
  defaultProjectChipMode,
  defaultProjectChipWidth,
  defaultProjectMenuMode,
  defaultProjectMenuWidth,
  inlineCodeLabels,
  inlineCodeStyles,
  maxChatWidth,
  maxProjectChipWidth,
  maxProjectMenuWidth,
  minChatWidth,
  minProjectChipWidth,
  minProjectMenuWidth,
  projectChipModeLabels,
  projectMenuModeLabels,
  widthModes,
} from './styles';

// 01.12.2026 Целое число: 0 или от min до max.
function widthSchema(min: number, max: number) {
  return z
    .number()
    .int('Нужно целое число')
    .refine((value) => value === 0 || (value >= min && value <= max), `0 или от ${min} до ${max}`);
}

// 30.11.2026 Настройки плагина: видны в Settings и меняются командой bb plugin config chat-layout set.
// 01.12.2026 Режимы ширины ленты и плашки проекта: автоматически, как в bb, своя ширина.
// 01.12.2026 Ширина выпадающего списка проектов.
export default function plugin(bb: BbPluginApi) {
  bb.settings.define({
    chatWidthMode: {
      type: 'select',
      label: 'Ширина ленты диалога',
      description: 'Лента диалога и поле ввода. «Автоматически» - на всю ширину окна.',
      options: [...widthModes],
      experimental_optionLabels: chatWidthModeLabels,
      default: defaultChatWidthMode,
    },
    chatWidth: {
      type: 'number',
      label: 'Своя ширина ленты диалога, px',
      description: `Для режима «Своя ширина». От ${minChatWidth} до ${maxChatWidth}, 0 - на всю ширину окна.`,
      experimental_schema: widthSchema(minChatWidth, maxChatWidth),
      default: defaultChatWidth,
    },
    projectChipMode: {
      type: 'select',
      label: 'Ширина плашки проекта',
      description:
        'Плашка с именем проекта под полем ввода открытого треда. bb обрезает ее до 160 px. ' +
        '«Автоматически» - по длине имени, пока хватает места в строке.',
      options: [...widthModes],
      experimental_optionLabels: projectChipModeLabels,
      default: defaultProjectChipMode,
    },
    projectChipWidth: {
      type: 'number',
      label: 'Своя ширина плашки проекта, px',
      description: `Для режима «Своя ширина». От ${minProjectChipWidth} до ${maxProjectChipWidth}, 0 - без ограничения.`,
      experimental_schema: widthSchema(minProjectChipWidth, maxProjectChipWidth),
      default: defaultProjectChipWidth,
    },
    projectMenuMode: {
      type: 'select',
      label: 'Ширина списка проектов',
      description:
        'Выпадающий список у плашки проекта на экране нового треда. bb делает его шириной 208 px. ' +
        '«Автоматически» - по самому длинному имени, но не шире 40rem и края окна.',
      options: [...widthModes],
      experimental_optionLabels: projectMenuModeLabels,
      default: defaultProjectMenuMode,
    },
    projectMenuWidth: {
      type: 'number',
      label: 'Своя ширина списка проектов, px',
      description: `Для режима «Своя ширина». От ${minProjectMenuWidth} до ${maxProjectMenuWidth}, 0 - по самому длинному имени.`,
      experimental_schema: widthSchema(minProjectMenuWidth, maxProjectMenuWidth),
      default: defaultProjectMenuWidth,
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
