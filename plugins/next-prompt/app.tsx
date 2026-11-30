// 26.11.2026 Подсказка следующего сообщения над полем ввода, как в Claude Code для VS Code: Tab вставляет ее.
import { useEffect, useId, useRef, useSyncExternalStore } from 'react';
import {
  definePluginApp,
  useComposer,
  type PluginMessageDirectiveProps,
} from '@get-bb/plugin-sdk/app';
import { cleanSuggestion, createSuggestionStore } from './suggestion-store';

const store = createSuggestionStore();

function useStoreVersion() {
  return useSyncExternalStore(store.subscribe, store.version, store.version);
}

// 26.11.2026 Директива ::next-prompt{text="..."} в ответе агента: сама ничего не показывает, только передает текст.
function NextPromptDirective({ attributes, message }: PluginMessageDirectiveProps) {
  const token = useId();
  const ref = useRef<HTMLSpanElement | null>(null);
  const text = cleanSuggestion(attributes.text);
  useEffect(() => {
    if (!text) return;
    store.add(message.threadId, token, { messageId: message.id, text, node: ref.current });
    return () => store.remove(message.threadId, token);
  }, [message.threadId, message.id, text, token]);
  return <span ref={ref} hidden aria-hidden="true" data-bb-next-prompt="" />;
}

// 26.11.2026 Ближайший предок баннера, внутри которого есть поле ввода композера.
function findEditor(from: HTMLElement | null): HTMLElement | null {
  for (let node = from?.parentElement ?? null, level = 0; node && level < 10; node = node.parentElement, level++) {
    const editor = node.querySelector<HTMLElement>('[contenteditable="true"]');
    if (editor) return editor;
  }
  return null;
}

function NextPromptBanner() {
  useStoreVersion();
  const composer = useComposer();
  const ref = useRef<HTMLDivElement | null>(null);
  const threadId = composer.scope.kind === 'thread' ? composer.scope.threadId : null;
  const suggestion = threadId ? store.latest(threadId) : null;
  const visible = !!suggestion && composer.isEmpty && !composer.isRunning && !composer.isSubmitting;

  function accept() {
    if (!threadId || !suggestion) return;
    composer.replace({ text: suggestion.text, mentions: [] });
    store.dismiss(threadId, suggestion.messageId);
    composer.focus();
  }

  // 26.11.2026 Отправили сообщение – подсказка к этому ответу больше не нужна.
  useEffect(() => composer.onSubmitted(() => {
    const current = threadId ? store.latest(threadId) : null;
    if (threadId && current) store.dismiss(threadId, current.messageId);
  }), [composer, threadId]);

  // 26.11.2026 Tab в пустом поле ввода этого композера – вставить подсказку; иначе Tab работает как обычно.
  useEffect(() => {
    if (!visible) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey || event.isComposing) return;
      const editor = findEditor(ref.current);
      const active = document.activeElement;
      if (!editor || !active || !(editor === active || editor.contains(active))) return;
      event.preventDefault();
      event.stopPropagation();
      accept();
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  });

  if (!visible || !suggestion) return null;
  return (
    <div ref={ref} className="flex min-w-0 items-center gap-2 px-3 py-1 text-xs text-muted-foreground" translate="no">
      <button
        type="button"
        onClick={accept}
        title="Вставить в поле ввода (Tab)"
        className="min-w-0 flex-1 truncate text-left italic hover:text-foreground"
      >
        {suggestion.text}
      </button>
      <kbd className="shrink-0 rounded border border-border px-1.5 py-0.5 font-sans text-[10px] not-italic">Tab</kbd>
      <button
        type="button"
        aria-label="Скрыть подсказку"
        title="Скрыть подсказку"
        onClick={() => threadId && store.dismiss(threadId, suggestion.messageId)}
        className="shrink-0 rounded px-1 hover:bg-muted hover:text-foreground"
      >
        ×
      </button>
    </div>
  );
}

export default definePluginApp((app) => {
  app.slots.messageDirective({ id: 'next-prompt', component: NextPromptDirective });
  app.composer.customize({
    id: 'next-prompt',
    scopes: ['thread'],
    banners: [{ id: 'next-prompt', chrome: 'bare', component: NextPromptBanner }],
  });
});
