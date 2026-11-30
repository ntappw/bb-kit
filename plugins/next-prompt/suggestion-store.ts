// 26.11.2026 Подсказки следующего сообщения: директивы ::next-prompt из ответов агента, по диалогам.

export const maxSuggestionLength = 300;

export interface Suggestion { messageId: string; text: string }

interface Entry { messageId: string; text: string; node: Node | null }
type Listener = () => void;

// 26.11.2026 Текст из атрибута директивы: одна строка, без лишних пробелов, не длиннее лимита.
export function cleanSuggestion(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const text = raw.replace(/\s+/g, ' ').trim();
  if (text.length === 0) return null;
  return text.length > maxSuggestionLength ? text.slice(0, maxSuggestionLength).trimEnd() : text;
}

export function createSuggestionStore() {
  const entries = new Map<string, Map<string, Entry>>();
  const dismissed = new Map<string, Set<string>>();
  const listeners = new Set<Listener>();
  let version = 0;
  const emit = () => { version++; for (const listener of [...listeners]) listener(); };

  return {
    version: () => version,
    subscribe(listener: Listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    // 26.11.2026 Директива появилась на экране (token – экземпляр компонента).
    add(threadId: string, token: string, entry: Entry) {
      let map = entries.get(threadId);
      if (!map) entries.set(threadId, map = new Map());
      map.set(token, entry);
      emit();
    },
    remove(threadId: string, token: string) {
      if (entries.get(threadId)?.delete(token)) emit();
    },
    // 26.11.2026 Последняя по положению в документе директива диалога, если ее не скрыли.
    latest(threadId: string): Suggestion | null {
      let best: Entry | null = null;
      for (const entry of entries.get(threadId)?.values() ?? []) {
        if (!best) { best = entry; continue; }
        if (entry.node && best.node && entry.node.isConnected && best.node.isConnected) {
          // 26.11.2026 DOCUMENT_POSITION_FOLLOWING = 4: entry ниже best.
          if (best.node.compareDocumentPosition(entry.node) & 4) best = entry;
        } else {
          best = entry;
        }
      }
      if (!best || dismissed.get(threadId)?.has(best.messageId)) return null;
      return { messageId: best.messageId, text: best.text };
    },
    dismiss(threadId: string, messageId: string) {
      let set = dismissed.get(threadId);
      if (!set) dismissed.set(threadId, set = new Set());
      if (set.has(messageId)) return;
      set.add(messageId);
      emit();
    },
  };
}

export type SuggestionStore = ReturnType<typeof createSuggestionStore>;
