// 26.11.2026 Список открытых вкладок диалогов: порядок, сохранение в localStorage, подписка для React.

export const storageKey = 'bb-plugin-thread-tabs:v1';
export const maxTabs = 40;

type Listener = () => void;

export interface TabsStore {
  get(): readonly string[];
  subscribe(listener: Listener): () => void;
  // 26.11.2026 Открыть: если вкладки нет – вставить справа от after (как в VS Code), иначе ничего не менять.
  open(id: string, after?: string | null, active?: { has(id: string): boolean }): void;
  close(ids: readonly string[]): void;
  move(id: string, beforeId: string | null): void;
}

export function createTabsStore(storage: Pick<Storage, 'getItem' | 'setItem'> | null): TabsStore {
  let tabs: readonly string[] = load();
  const listeners = new Set<Listener>();

  function load(): readonly string[] {
    try {
      const parsed: unknown = JSON.parse(storage?.getItem(storageKey) ?? '[]');
      if (!Array.isArray(parsed)) return [];
      return [...new Set(parsed.filter((x): x is string => typeof x === 'string' && x.length > 0))].slice(0, maxTabs);
    } catch {
      return [];
    }
  }

  function commit(next: readonly string[]) {
    if (next.length === tabs.length && next.every((id, i) => id === tabs[i])) return;
    tabs = next;
    try { storage?.setItem(storageKey, JSON.stringify(tabs)); } catch { /* 26.11.2026 Нет места – работаем без сохранения. */ }
    for (const listener of [...listeners]) listener();
  }

  return {
    get: () => tabs,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    open(id, after, active) {
      // Текущий тред может появиться в сайдбаре позже заголовка.
      const next = tabs.filter(tab => tab === id || !active || active.has(tab));
      if (next.includes(id)) return commit(next);
      const index = after ? next.indexOf(after) : -1;
      if (index >= 0) next.splice(index + 1, 0, id); else next.push(id);
      // 26.11.2026 Сверх лимита убираем самые левые вкладки, но не только что открытую.
      while (next.length > maxTabs) next.splice(next[0] === id ? 1 : 0, 1);
      commit(next);
    },
    close(ids) {
      const set = new Set(ids);
      commit(tabs.filter(id => !set.has(id)));
    },
    move(id, beforeId) {
      if (id === beforeId || !tabs.includes(id)) return;
      const next = tabs.filter(x => x !== id);
      const index = beforeId === null ? -1 : next.indexOf(beforeId);
      if (index >= 0) next.splice(index, 0, id); else next.push(id);
      commit(next);
    },
  };
}

// 26.11.2026 Куда перейти после закрытия активной вкладки: соседняя справа, иначе слева, иначе никуда.
export function neighborAfterClose(tabs: readonly string[], closing: readonly string[], active: string): string | null {
  if (!closing.includes(active)) return active;
  const set = new Set(closing);
  const index = tabs.indexOf(active);
  for (let i = index + 1; i < tabs.length; i++) if (!set.has(tabs[i])) return tabs[i];
  for (let i = index - 1; i >= 0; i--) if (!set.has(tabs[i])) return tabs[i];
  return null;
}
