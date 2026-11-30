import type { BbPluginApi } from '@get-bb/plugin-sdk';

// 26.11.2026 Серверной части у плагина нет: вкладки живут в интерфейсе и в localStorage окна bb.
export default function plugin(bb: BbPluginApi) {
  bb.log.info('Вкладки диалогов включены.');
}
