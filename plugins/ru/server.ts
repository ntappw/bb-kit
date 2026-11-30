import type { BbPluginApi } from '@get-bb/plugin-sdk';

export default function plugin(bb: BbPluginApi) {
  bb.log.info('Русский язык интерфейса включён; отключите плагин, чтобы вернуть английский.');
}
