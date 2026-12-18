// 26.11.2026 Вкладки открытых диалогов над перепиской, как вкладки редактора в VS Code.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { DragEvent, MouseEvent } from 'react';
import {
  definePluginApp,
  experimental_useSidebarThreads,
  useBbNavigate,
  type ExperimentalThreadHeaderRowProps,
  type PluginSidebarThread,
} from '@get-bb/plugin-sdk/app';
import { Icon } from '@/components/ui/icon';
import { cn } from '@/lib/utils';
import { createTabsStore, neighborAfterClose } from './tabs-store';

const store = createTabsStore(typeof localStorage === 'undefined' ? null : localStorage);
// 26.11.2026 Последний открытый диалог: новая вкладка встает справа от него.
let lastActive: string | null = null;

const busyStatuses = new Set(['starting', 'active', 'stopping']);

function useTabs() {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}

// 26.11.2026 Значок состояния: работает, ждет ответа пользователя, есть непрочитанное.
function StatusDot({ thread }: { thread: PluginSidebarThread | undefined }) {
  if (!thread) return null;
  if (thread.hasPendingInteraction) {
    return <span className="size-1.5 shrink-0 rounded-full bg-amber-500" title="Ждет вашего ответа" />;
  }
  if (busyStatuses.has(thread.status)) {
    return <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-primary" title="Работает" />;
  }
  if (thread.isUnread) {
    return <span className="size-1.5 shrink-0 rounded-full bg-sky-500" title="Есть непрочитанное" />;
  }
  return null;
}

interface MenuState { x: number; y: number; id: string }

function ThreadTabs({ threadId, projectId }: ExperimentalThreadHeaderRowProps) {
  const tabs = useTabs();
  const navigate = useBbNavigate();
  const { threads, status } = experimental_useSidebarThreads();
  const byId = useMemo(() => new Map(threads.map(thread => [thread.id, thread])), [threads]);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [dragged, setDragged] = useState<string | null>(null);
  const activeRef = useRef<HTMLDivElement | null>(null);
  const opened = useRef<string | null>(null);

  useEffect(() => {
    // Не чистим по неполному списку и не открываем закрытую вкладку при обновлении данных.
    if (opened.current === threadId) return;
    if (status !== 'ready') {
      opened.current = null;
      return;
    }
    opened.current = threadId;
    store.open(threadId, lastActive, byId);
    lastActive = threadId;
  }, [threadId, status, byId]);

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [threadId, tabs.length]);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    window.addEventListener('pointerdown', close);
    window.addEventListener('blur', close);
    window.addEventListener('keydown', close);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('blur', close);
      window.removeEventListener('keydown', close);
    };
  }, [menu]);

  // 26.11.2026 Архивные и удаленные диалоги не показываем, текущий – всегда.
  const visible = tabs.filter(id => id === threadId || byId.has(id));
  if (visible.length === 0) return null;

  function closeTabs(ids: readonly string[]) {
    const target = neighborAfterClose(visible, ids, threadId);
    store.close(ids);
    if (target === threadId) return;
    if (target) navigate.toThread(target); else navigate.toProject(projectId);
  }

  function onTabClick(event: MouseEvent, id: string) {
    if (event.ctrlKey || event.metaKey) navigate.toThread(id, { split: true });
    else if (id !== threadId) navigate.toThread(id);
  }

  function onDrop(event: DragEvent, beforeId: string | null) {
    event.preventDefault();
    const id = dragged ?? event.dataTransfer.getData('text/x-bb-thread-tab');
    setDragged(null);
    if (id) store.move(id, beforeId);
  }

  const menuIndex = menu ? visible.indexOf(menu.id) : -1;
  const menuItems: { label: string; ids?: string[]; split?: boolean }[] = menu ? [
    { label: 'Открыть рядом', split: true },
    { label: 'Закрыть', ids: [menu.id] },
    { label: 'Закрыть другие', ids: visible.filter(id => id !== menu.id) },
    { label: 'Закрыть справа', ids: visible.slice(menuIndex + 1) },
    { label: 'Закрыть все', ids: [...visible] },
  ] : [];

  return (
    <div
      role="tablist"
      aria-label="Открытые диалоги"
      translate="no"
      className="flex h-8 min-w-0 shrink-0 items-stretch overflow-x-auto overflow-y-hidden border-b border-border bg-muted/30 [scrollbar-width:thin]"
      onDragOver={event => event.preventDefault()}
      onDrop={event => onDrop(event, null)}
    >
      {visible.map(id => {
        const thread = byId.get(id);
        const active = id === threadId;
        const title = thread?.displayTitle ?? 'Диалог';
        return (
          <div
            key={id}
            ref={active ? activeRef : undefined}
            role="tab"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            title={title}
            draggable
            onDragStart={event => {
              setDragged(id);
              event.dataTransfer.setData('text/x-bb-thread-tab', id);
              event.dataTransfer.effectAllowed = 'move';
            }}
            onDragEnd={() => setDragged(null)}
            onDragOver={event => event.preventDefault()}
            onDrop={event => { event.stopPropagation(); onDrop(event, id); }}
            onClick={event => onTabClick(event, id)}
            onAuxClick={event => { if (event.button === 1) { event.preventDefault(); closeTabs([id]); } }}
            onMouseDown={event => { if (event.button === 1) event.preventDefault(); }}
            onContextMenu={event => { event.preventDefault(); setMenu({ x: event.clientX, y: event.clientY, id }); }}
            className={cn(
              'group relative flex min-w-24 max-w-56 shrink-0 cursor-pointer select-none items-center gap-1.5 border-r border-border pl-3 pr-1 text-xs',
              active
                ? 'bg-background text-foreground after:absolute after:inset-x-0 after:top-0 after:h-0.5 after:bg-primary'
                : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground',
              dragged === id && 'opacity-50',
            )}
          >
            <StatusDot thread={thread} />
            <span className="min-w-0 flex-1 truncate">{title}</span>
            <button
              type="button"
              aria-label={`Закрыть вкладку «${title}»`}
              title="Закрыть (средняя кнопка мыши)"
              onClick={event => { event.stopPropagation(); closeTabs([id]); }}
              className={cn(
                'flex size-5 shrink-0 items-center justify-center rounded hover:bg-muted',
                active ? 'opacity-70 hover:opacity-100' : 'opacity-0 group-hover:opacity-70 hover:!opacity-100',
              )}
            >
              <Icon name="X" className="size-3" />
            </button>
          </div>
        );
      })}
      {menu ? (
        <div
          role="menu"
          className="fixed z-50 min-w-44 rounded-md border border-border bg-popover py-1 text-xs text-popover-foreground shadow-md"
          style={{ left: menu.x, top: menu.y }}
          onPointerDown={event => event.stopPropagation()}
        >
          {menuItems.map(item => {
            const disabled = !item.split && (item.ids?.length ?? 0) === 0;
            return (
              <button
                key={item.label}
                type="button"
                role="menuitem"
                disabled={disabled}
                className="block w-full px-3 py-1.5 text-left hover:bg-muted disabled:pointer-events-none disabled:opacity-40"
                onClick={() => {
                  const id = menu.id;
                  setMenu(null);
                  if (item.split) navigate.toThread(id, { split: true });
                  else if (item.ids) closeTabs(item.ids);
                }}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

export default definePluginApp((app) => {
  app.slots.experimental_threadHeaderRow({
    id: 'thread-tabs',
    order: 0,
    component: ThreadTabs,
  });
});
