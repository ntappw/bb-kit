import type { BbPluginApi } from '@get-bb/plugin-sdk';

// 26.11.2026 Инструкция агенту: в конце ответа – скрытая директива с вариантом следующего сообщения пользователя.
export const nextPromptInstructions = [
  'Next-prompt suggestion (bb plugin "next-prompt"): end every reply to the user that finishes your turn with one',
  'extra last line of the form ::next-prompt{text="..."} – the message the user is most likely to send next,',
  'written as the user would write it to you, in the user\'s language, first person, up to 100 characters, one line,',
  'no double quotes inside (use «» instead). The line is hidden from the user and shown as a suggestion they can',
  'accept with Tab. Skip it when there is no obvious next step, inside code blocks, in tool inputs and in messages',
  'to other threads or agents.',
].join(' ');

export default function plugin(bb: BbPluginApi) {
  bb.agents.contributeInstructions(() => nextPromptInstructions);
  bb.log.info('Подсказки следующего сообщения включены.');
}
