export function resetLabel(at: string | null, now: number) {
  if (!at || !Number.isFinite(Date.parse(at))) return '';
  const minutes = Math.ceil((Date.parse(at) - now) / 60000);
  if (minutes <= 0) return 'ожидаем сброс';
  const hours = Math.floor(minutes / 60);
  if (hours >= 24) return Math.floor(hours / 24) + ' д ' + hours % 24 + ' ч';
  return (hours ? hours + ' ч ' : '') + minutes % 60 + ' мин';
}

export function windowLabel(label: string) {
  switch (label) {
    case 'Current session': return 'Сессия';
    case 'Weekly limit': return 'Неделя';
    default: return label;
  }
}
