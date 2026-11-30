// 30.11.2026 Стили по настройкам плагина на все окно bb: элемент style в общем слое поверх приложения.
import { definePluginApp, useSettings } from '@get-bb/plugin-sdk/app';
import { buildCss } from './styles';

function ChatLayoutStyle() {
  const { values } = useSettings();
  // 30.11.2026 Пока настройки не загрузились, вид bb не трогаем.
  if (!values) return null;
  return <style data-bb-chat-layout="">{buildCss(values)}</style>;
}

export default definePluginApp((app) => {
  app.slots.experimental_appOverlay({ id: 'chat-layout-style', component: ChatLayoutStyle });
});
