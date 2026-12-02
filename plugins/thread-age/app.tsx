// 02.12.2026 Давность треда в строке списка bb: бледное «5м» справа, как в списке сессий Claude Code.
// bb не дает места справа в строке, поэтому подпись вставляется в разметку его списка тредов. Данные – живые,
// из experimental_useSidebarThreads; разметка – как в списке bb 0.50 (a[data-sidebar-thread-id],
// [data-sidebar-thread-trailing], .bb-sidebar-hover-actions-fade).
import { useEffect, useMemo, useRef, useState } from 'react';
import { definePluginApp, experimental_useSidebarThreads } from '@get-bb/plugin-sdk/app';
import { ageLabel, type AgeLabel } from './age';

const attr = 'data-thread-age';
const tickMs = 30 * 1000;

// 02.12.2026 Подпись – в ячейке индикатора bb справа (28 px, там крутится индикатор работы, точка непрочитанного,
// карандаш черновика): название не сужается. Если в ячейке есть индикатор, подписи нет. При наведении bb
// показывает там кнопки действий – подпись прячем.
const css = `
[${attr}] {
  position: absolute;
  top: 0;
  bottom: 0;
  right: 3px;
  display: flex;
  align-items: center;
  font-size: 11px;
  line-height: 1;
  opacity: 0.7;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  pointer-events: none;
}
.bb-sidebar-hover-actions-fade:not(:empty) ~ [${attr}] { display: none; }
.group\\/thread-row:hover [${attr}],
.group\\/thread-row:focus-within [${attr}] { visibility: hidden; }
`;

function decorate(labels: ReadonlyMap<string, AgeLabel | null>) {
  for (const anchor of document.querySelectorAll<HTMLAnchorElement>('a[data-sidebar-thread-id]')) {
    // 02.12.2026 Строка треда: ссылка-подложка с названием слева, справа [data-sidebar-thread-trailing] с ячейкой,
    // в которой слой индикатора (.bb-sidebar-hover-actions-fade) и кнопки действий. Подпись – последней в ячейке.
    const cell = anchor
      .closest('.group\\/thread-row')
      ?.querySelector('[data-sidebar-thread-trailing] .bb-sidebar-hover-actions-fade')
      ?.parentElement;
    if (!cell) continue;
    let badge = cell.querySelector<HTMLElement>(`:scope > [${attr}]`);
    const label = labels.get(anchor.dataset.sidebarThreadId ?? '') ?? null;
    if (!label) {
      badge?.remove();
      continue;
    }
    if (!badge) {
      badge = document.createElement('span');
      badge.setAttribute(attr, '');
      badge.className = 'text-muted-foreground';
      cell.append(badge);
    } else if (badge !== cell.lastElementChild) {
      cell.append(badge);
    }
    if (badge.textContent !== label.text) badge.textContent = label.text;
    if (badge.title !== label.title) badge.title = label.title;
  }
}

// 02.12.2026 Свои изменения (текст подписи, вставка и удаление) не должны запускать новый проход.
function isOwnMutation(record: MutationRecord): boolean {
  const own = (node: Node) => node instanceof Element && node.hasAttribute(attr);
  if (record.target instanceof Element && record.target.closest(`[${attr}]`)) return true;
  const nodes = [...record.addedNodes, ...record.removedNodes];
  return nodes.length > 0 && nodes.every(own);
}

function ThreadAges() {
  const { threads } = experimental_useSidebarThreads();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), tickMs);
    return () => window.clearInterval(timer);
  }, []);

  const labels = useMemo(() => new Map(threads.map(thread => [thread.id, ageLabel(thread, now)])), [threads, now]);
  const latest = useRef(labels);
  latest.current = labels;

  useEffect(() => decorate(labels), [labels]);

  // 02.12.2026 Строки появляются и перерисовываются сами (прокрутка, свернутые проекты, смена статуса).
  useEffect(() => {
    let frame = 0;
    const observer = new MutationObserver(records => {
      if (records.every(isOwnMutation)) return;
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => decorate(latest.current));
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      window.cancelAnimationFrame(frame);
      for (const badge of document.querySelectorAll(`[${attr}]`)) badge.remove();
    };
  }, []);

  return <style data-bb-thread-age="">{css}</style>;
}

export default definePluginApp(app => {
  app.slots.experimental_appOverlay({ id: 'thread-age', component: ThreadAges });
});
