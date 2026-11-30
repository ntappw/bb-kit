// 26.11.2026 Панель лимитов bb (плагин bb--provider-usage) показывает справа остаток до сброса: «1h 24m», «2d 4h».
// 26.11.2026 Модуль заменяет его на дату и время сброса по часам компьютера: «21:52» или «пн 01.12 10:58».

const weekdays = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
const pad = (value: number) => String(value).padStart(2, '0');

// 26.11.2026 Сегодня – только время, другой день – день недели, число и время.
export function formatReset(moment: Date, now: Date = new Date()): string {
  const time = `${pad(moment.getHours())}:${pad(moment.getMinutes())}`;
  const sameDay = moment.getFullYear() === now.getFullYear() && moment.getMonth() === now.getMonth()
    && moment.getDate() === now.getDate();
  if (sameDay) return time;
  return `${weekdays[moment.getDay()]} ${pad(moment.getDate())}.${pad(moment.getMonth() + 1)} ${time}`;
}

// 26.11.2026 Остаток в формате панели: «45m», «1h 24m», «3h», «2d 4h». Для суток точность – час, поэтому их не считаем.
export function parseRemaining(text: string): number | null {
  const match = /^(?:(\d+)h)?\s*(?:(\d+)m)?$/.exec(text.trim());
  if (!match || (!match[1] && !match[2])) return null;
  return (Number(match[1] ?? 0) * 60 + Number(match[2] ?? 0)) * 60000;
}

// 26.11.2026 Точное время сброса – из свойств компонента строки (window.resetsAt), до него несколько уровней вверх.
function resetFromReact(button: Element): Date | null {
  const key = Object.keys(button).find(name => name.startsWith('__reactFiber$'));
  let fiber = key ? (button as any)[key] : null;
  for (let level = 0; fiber && level < 6; level++, fiber = fiber.return) {
    const resetsAt = fiber.memoizedProps?.window?.resetsAt;
    if (typeof resetsAt === 'string') {
      const moment = new Date(resetsAt);
      return Number.isNaN(moment.getTime()) ? null : moment;
    }
  }
  return null;
}

// 26.11.2026 Ячейка остатка: последний span с aria-hidden в кнопке-строке окна лимита («5h · Resets in …»).
const cellSelector = 'button[aria-expanded][title*="·"] > span > span[aria-hidden="true"].tabular-nums';

export function mountUsageResets(doc: Document, signal?: AbortSignal) {
  const win = doc.defaultView!;
  const changes = new Map<Element, { original: string; shown: string; moment: Date }>();
  let disposed = false;

  // 26.11.2026 force – пересчитать и уже замененную ячейку (смена дня); иначе – только новый текст от панели.
  function update(cell: Element, force = false) {
    const current = cell.textContent ?? '';
    const previous = changes.get(cell);
    const ours = !!previous && previous.shown === current;
    if (ours && !force) return;
    const button = cell.closest('button');
    if (!button) return;
    const original = ours ? previous!.original : current;
    let moment = resetFromReact(button);
    if (!moment) {
      const remaining = parseRemaining(original);
      moment = ours ? previous!.moment : remaining === null ? null : new Date(Date.now() + remaining);
    }
    if (!moment || moment.getTime() <= Date.now()) {
      if (ours) { cell.textContent = original; cell.removeAttribute('title'); changes.delete(cell); }
      return;
    }
    const shown = formatReset(moment);
    changes.set(cell, { original, shown, moment });
    if (current !== shown) cell.textContent = shown;
    cell.setAttribute('title', `Сброс: ${shown}`);
  }

  function scan(force = false) {
    for (const cell of Array.from(doc.querySelectorAll(cellSelector))) update(cell, force);
    for (const cell of Array.from(changes.keys())) if (!cell.isConnected) changes.delete(cell);
  }

  const observer = new win.MutationObserver(() => {
    if (disposed) return;
    observer.disconnect();
    try { scan(); } finally { observe(); }
  });
  function observe() {
    if (!disposed) observer.observe(doc.documentElement, { subtree: true, childList: true, characterData: true });
  }
  // 26.11.2026 Раз в минуту – на случай, если день сменился, а панель не перерисовывалась.
  const timer = win.setInterval(() => {
    if (disposed) return;
    observer.disconnect();
    try { scan(true); } finally { observe(); }
  }, 60000);

  function dispose() {
    if (disposed) return;
    disposed = true;
    observer.disconnect();
    win.clearInterval(timer);
    signal?.removeEventListener('abort', dispose);
    for (const [cell, change] of changes) {
      if (cell.textContent === change.shown) cell.textContent = change.original;
      cell.removeAttribute('title');
    }
    changes.clear();
  }
  if (signal?.aborted) return dispose;
  scan();
  observe();
  signal?.addEventListener('abort', dispose, { once: true });
  return dispose;
}
