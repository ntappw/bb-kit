import { definePluginApp } from '@get-bb/plugin-sdk/app';
import dictionary from './dictionary.json';
import templateRules from './template-rules.json';
import contextRules from './context-rules.json';
import { mountRussian } from './localize';
import { mountUsageResets } from './usage-reset';

export default definePluginApp((app) => {
  app.contentScripts.register({
    id: 'russian-interface',
    mount: ({ signal }) => mountRussian(document, dictionary, signal, templateRules, contextRules),
  });
  // 26.11.2026 Дата и время сброса лимитов в панели использования вместо остатка.
  app.contentScripts.register({
    id: 'usage-reset-times',
    mount: ({ signal }) => mountUsageResets(document, signal),
  });
});
