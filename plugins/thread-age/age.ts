// 02.12.2026 Давность последней активности треда: коротко, чтобы влезало в строку списка («5м», «3ч», «2д»).

export interface ThreadTimes {
  status: string;
  latestAttentionAt: number;
  createdAt: number;
}

// 02.12.2026 Пока агент работает, bb сам показывает индикатор – время не нужно.
const busyStatuses = new Set(['pending', 'starting', 'active', 'stopping']);

const minute = 60 * 1000;
const hour = 60 * minute;
const day = 24 * hour;

/**
 * Когда в треде последний раз что-то происходило: агент закончил ход, задал вопрос или упал.
 * updatedAt не годится – он сдвигается, когда тред просто открыли и прочитали.
 */
export function activityAt(thread: ThreadTimes): number {
  return thread.latestAttentionAt > 0 ? thread.latestAttentionAt : thread.createdAt;
}

export function isBusy(thread: ThreadTimes): boolean {
  return busyStatuses.has(thread.status);
}

export function formatAge(elapsedMs: number): string {
  const elapsed = Math.max(0, elapsedMs);
  if (elapsed < minute) return '<1м';
  if (elapsed < hour) return `${Math.floor(elapsed / minute)}м`;
  if (elapsed < day) return `${Math.floor(elapsed / hour)}ч`;
  const days = Math.floor(elapsed / day);
  if (days < 30) return `${days}д`;
  // 02.12.2026 Полные месяцы по средней длине (30,44 дня): 360 дней – еще «11мес», а не «12мес» перед «1г».
  if (days < 365) return `${Math.max(1, Math.floor(days / 30.44))}мес`;
  return `${Math.floor(days / 365)}г`;
}

const fullDate = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit',
});

export interface AgeLabel {
  text: string;
  title: string;
}

/** Подпись для строки треда или null, если ее показывать не надо. */
export function ageLabel(thread: ThreadTimes, now: number): AgeLabel | null {
  if (isBusy(thread)) return null;
  const at = activityAt(thread);
  if (!(at > 0)) return null;
  return { text: formatAge(now - at), title: `Последняя активность: ${fullDate.format(at)}` };
}
