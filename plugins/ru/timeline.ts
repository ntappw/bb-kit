// 30.11.2026 Строки ленты действий агента. bb собирает их из частей на лету («Ran 3 commands, explored 2 files»,
// «Thought 6s»), поэтому точный словарь их не находит, а случайные совпадения давали смесь вида «Работает 2 tools».
// Здесь разбор этих фраз и русские формы с согласованием числа. Фразы взяты из bb 0.50.1 (thread-detail).

type Forms = [string, string, string];

const nouns: Record<string, Forms> = {
  file: ['файл', 'файла', 'файлов'],
  command: ['команда', 'команды', 'команд'],
  tool: ['инструмент', 'инструмента', 'инструментов'],
  search: ['поиск', 'поиска', 'поисков'],
  list: ['список', 'списка', 'списков'],
  subagent: ['субагент', 'субагента', 'субагентов'],
  'plugin step': ['шаг плагина', 'шага плагина', 'шагов плагина'],
  'search query': ['поисковый запрос', 'поисковых запроса', 'поисковых запросов'],
  'web page': ['веб-страница', 'веб-страницы', 'веб-страниц'],
  image: ['изображение', 'изображения', 'изображений'],
  'file change': ['изменение файла', 'изменения файлов', 'изменений файлов'],
};
const irregularPlurals: Record<string, string> = { searches: 'search', 'search queries': 'search query' };
const times: Forms = ['раз', 'раза', 'раз'];
const errors: Forms = ['ошибка', 'ошибки', 'ошибок'];

// Глаголы групп в сводке: completed и pending формы. Двоеточие снимает согласование рода и числа.
const groupVerbs: Record<string, string> = {
  explored: 'изучено', exploring: 'изучается',
  ran: 'выполнено', running: 'выполняется',
  created: 'создано', creating: 'создаётся',
  deleted: 'удалено', deleting: 'удаляется',
  renamed: 'переименовано', renaming: 'переименовывается',
  edited: 'изменено', editing: 'изменяется',
  researched: 'поиск в интернете', researching: 'поиск в интернете',
  viewed: 'просмотрено', viewing: 'просматривается',
  generated: 'сгенерировано', generating: 'генерируется',
  denied: 'отклонено',
};
// Подписи одиночных строк: подпись, затем содержимое (команда, путь, имя инструмента), которое не переводится.
const rowLabels: Record<string, string> = {
  Ran: 'Выполнено:', Running: 'Выполняется:',
  Created: 'Создано:', Creating: 'Создаётся:',
  Deleted: 'Удалено:', Deleting: 'Удаляется:',
  Renamed: 'Переименовано:', Renaming: 'Переименовывается:',
  Edited: 'Изменено:', Editing: 'Изменяется:',
  Read: 'Прочитано:', Reading: 'Чтение:',
  Listed: 'Список файлов:', Listing: 'Список файлов:',
  Searched: 'Поиск:', Searching: 'Поиск:',
};
// Строки без содержимого: размышление и общий статус хода.
const standalone: Record<string, string> = {
  Thought: 'Думал', 'Thinking…': 'Думает…',
  Worked: 'Работал', 'Worked for': 'Работал', Working: 'Работает', 'Working...': 'Работает…',
};
const statusWords: Record<string, string> = { error: 'ошибка', interrupted: 'прервано', denied: 'отклонено' };

const capitalize = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);

export function pluralRu(count: number, [one, few, many]: Forms): string {
  const tens = count % 100, units = count % 10;
  if (units === 1 && tens !== 11) return one;
  if (units >= 2 && units <= 4 && (tens < 12 || tens > 14)) return few;
  return many;
}

function nounKey(word: string): string | undefined {
  if (Object.hasOwn(nouns, word)) return word;
  if (Object.hasOwn(irregularPlurals, word)) return irregularPlurals[word];
  if (word.endsWith('s') && Object.hasOwn(nouns, word.slice(0, -1))) return word.slice(0, -1);
  return undefined;
}

/** «3 files» → «3 файла»; undefined, если существительное незнакомо. */
export function countPhrase(phrase: string): string | undefined {
  const match = /^(\d+) (.+)$/.exec(phrase);
  const key = match && nounKey(match[2]);
  return key ? `${match![1]} ${pluralRu(Number(match![1]), nouns[key])}` : undefined;
}

/** Длительность «6s», «1m 5s», «2h 3m», «450ms» → «6 с», «1 мин 5 с», «2 ч 3 мин», «450 мс». */
export function duration(value: string): string | undefined {
  const ms = /^(\d+)ms$/.exec(value);
  if (ms) return `${ms[1]} мс`;
  const match = /^(?:(\d+)h)?(?: ?(\d+)m)?(?: ?(\d+)s)?$/.exec(value);
  if (!match || !(match[1] || match[2] || match[3])) return undefined;
  return [[match[1], 'ч'], [match[2], 'мин'], [match[3], 'с']].filter(([n]) => n).map(([n, unit]) => `${n} ${unit}`).join(' ');
}

/** Пометки строки: длительность, «1 error», «2 errors, 1 interrupted», статус «error». */
export function decoration(value: string): string | undefined {
  const time = duration(value);
  if (time) return time;
  if (Object.hasOwn(statusWords, value)) return statusWords[value];
  const parts = value.split(', ').map(part => {
    const error = /^(\d+) errors?$/.exec(part);
    if (error) return `${error[1]} ${pluralRu(Number(error[1]), errors)}`;
    const interrupted = /^(\d+) interrupted$/.exec(part);
    return interrupted ? `прервано: ${interrupted[1]}` : undefined;
  });
  return parts.every(Boolean) ? parts.join(', ') : undefined;
}

type Group = { verb: string; items: string[] };
const isGroupVerb = (word: string) => Object.hasOwn(groupVerbs, word) || word === 'updated' || word === 'updating';
const summaryVerb = (label: string) => isGroupVerb(label.toLowerCase()) && label === capitalize(label.toLowerCase());
/** Остаток сводки начинается со счётчика или плана, а не с содержимого (команды, пути). */
const countish = (rest: string) => /^\d+ /.test(rest) || /^plan(?: \d+ times?)?(?:,|$)/.test(rest) || rest.startsWith('for approval on ');

function validItem(verb: string, item: string): boolean {
  if (verb === 'updated') return /^plan \d+ times?$/.test(item);
  if (verb === 'updating') return item === 'plan';
  return countPhrase(item) !== undefined;
}

function renderGroup(group: Group, first: boolean): { verb: string; rest: string } {
  const cased = (value: string) => first ? capitalize(value) : value;
  if (group.verb === 'updated') {
    const n = Number(/\d+/.exec(group.items[0])![0]);
    return { verb: cased('план обновлён:'), rest: `${n} ${pluralRu(n, times)}` };
  }
  if (group.verb === 'updating') return { verb: cased('обновляется'), rest: 'план' };
  return { verb: cased(groupVerbs[group.verb]) + ':', rest: group.items.map(item => countPhrase(item)!).join(', ') };
}

/** Сводка «Explored» + «2 lists, 1 file, ran 1 tool» → «Изучено:» + «2 списка, 1 файл; выполнено: 1 инструмент». */
export function translateSummary(verb: string, rest: string): { verb: string; rest: string } | undefined {
  if (verb === 'Waiting') {
    const match = /^for approval on (.+)$/.exec(rest);
    const items = match?.[1].split(', ').map(countPhrase);
    return items?.every(Boolean) ? { verb: 'Ожидает', rest: `подтверждения: ${items.join(', ')}` } : undefined;
  }
  if (!summaryVerb(verb)) return undefined;
  const groups: Group[] = [{ verb: verb.toLowerCase(), items: [] }];
  for (const part of rest.split(', ')) {
    const match = /^([a-z]+) (.+)$/.exec(part);
    if (match && isGroupVerb(match[1])) groups.push({ verb: match[1], items: [match[2]] });
    else groups[groups.length - 1].items.push(part);
  }
  if (groups.some(group => group.items.length === 0 || !group.items.every(item => validItem(group.verb, item)))) return undefined;
  // «ran 4 commands, ran 1 tool» → одна группа «выполнено: 4 команды, 1 инструмент».
  const merged: Group[] = [];
  for (const group of groups) {
    const last = merged[merged.length - 1];
    if (last && last.verb === group.verb && group.verb !== 'updated' && group.verb !== 'updating') last.items.push(...group.items);
    else merged.push({ verb: group.verb, items: [...group.items] });
  }
  const [head, ...tail] = merged.map((group, index) => renderGroup(group, index === 0));
  return { verb: head.verb, rest: [head.rest, ...tail.map(group => `${group.verb} ${group.rest}`)].join('; ') };
}

/** Одна строка ленты из одной части: «Ran 4 tools» (фоновый стиль), «Thought», «Running cua_get_window_state». */
function wholeLabel(label: string): string | undefined {
  if (Object.hasOwn(standalone, label)) return standalone[label];
  // Провайдеры подписывают инструменты без своей подписи как `Running ${name}` / `Ran ${name}`. Берём только имена,
  // похожие на идентификатор (cua_get_window_state, mcp__x__y, WebFetch), чтобы не задеть фразы вроде «Ran tool».
  const tool = /^(Running|Ran) (\S+)$/.exec(label);
  if (tool && /[_.:/-]|[a-z][A-Z]/.test(tool[2])) return `${rowLabels[tool[1]]} ${tool[2]}`;
  const space = label.indexOf(' ');
  if (space < 0) return undefined;
  const rest = label.slice(space + 1);
  if (!countish(rest)) return undefined;
  const summary = translateSummary(label.slice(0, space), rest);
  return summary && `${summary.verb} ${summary.rest}`;
}

/**
 * Перевод части строки ленты. parts – исходные тексты дочерних элементов строки по порядку (подпись, содержимое,
 * пометки), index – часть, в которой находится текст own. undefined – строка не из ленты или фраза незнакома.
 */
export function translateRow(parts: string[], index: number, own: string): string | undefined {
  const [label, rest = ''] = parts;
  if (!label) return undefined;
  // Подпись целиком: «Thought», «Worked for» или сводка одной частью «Ran 4 tools»; дальше идут только пометки.
  const whole = wholeLabel(label);
  if (whole !== undefined) return index === 0 ? (own === label ? whole : undefined) : decoration(own);
  // Сводка из двух частей: глагол и счётчики.
  if ((summaryVerb(label) || label === 'Waiting') && countish(rest)) {
    const summary = translateSummary(label, rest);
    // Незнакомая фраза остаётся английской целиком, чтобы словарь не перевёл одно слово из неё.
    if (!summary) return index <= 1 ? own : undefined;
    if (index === 0) return own === label ? summary.verb : undefined;
    if (index === 1) return own === rest ? summary.rest : undefined;
    return decoration(own);
  }
  // Одиночная строка: подпись и содержимое; содержимое не трогаем.
  if (Object.hasOwn(rowLabels, label) && rest) {
    if (index === 0) return own === label ? rowLabels[label] : undefined;
    return index >= 2 ? decoration(own) : undefined;
  }
  return undefined;
}

/** Подсказка строки (title): «Explored 1 search (6s)» → «Изучено: 1 поиск (6 с)». firstPart – подпись строки. */
export function translateRowTitle(title: string, firstPart?: string): string | undefined {
  const match = /^(.*?)((?: \([^()]*\))*)$/.exec(title);
  if (!match || !match[1]) return undefined;
  const [, main, tail] = match;
  let translated = wholeLabel(main);
  if (translated === undefined && firstPart && Object.hasOwn(rowLabels, firstPart) && main.startsWith(firstPart + ' ')) {
    const content = main.slice(firstPart.length + 1);
    if (!countish(content)) translated = `${rowLabels[firstPart]} ${content}`;
  }
  if (translated === undefined) return undefined;
  const notes = tail.replace(/\(([^()]*)\)/g, (whole, inner: string) => `(${inner.split(', ').map(part => decoration(part) ?? part).join(', ')})`);
  return translated + notes;
}

// Отметка у сообщения, отправленного в работающий диалог. Она внутри колонки сообщения, которую плагин пропускает.
export const messageBadgeSelector = 'span.shrink-0.whitespace-nowrap.text-xs.leading-none.text-muted-foreground';
export const messageBadges: Record<string, string> = {
  Steer: 'Корректировка',
  'Steer pending': 'Корректировка ожидает',
  'Steer failed': 'Корректировка не удалась',
};
