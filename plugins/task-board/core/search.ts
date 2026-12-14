// Поиск задач, чтобы упомянуть задачу в треде: по номеру, названию и ссылке.
// Модуль без зависимостей: его используют и сервер, и тесты.
import { cut, normalize } from "./taskfile.ts";

export interface TaskEntry {
  /** Имя файла в папке задач. */
  file: string;
  number: string;
  title: string;
  status: string;
  updated: string;
  link: string;
  /** Задача в скрытой колонке архива. */
  archived: boolean;
}

/** Подпись задачи в списке и на плашке упоминания: «0007. Название». */
export function taskLabel(task: Pick<TaskEntry, "number" | "title">, max = 60): string {
  return cut(task.number ? `${task.number}. ${task.title}` : task.title, max);
}

/**
 * Слова запроса в нижнем регистре. Ссылка с «ref=» ищется по значению ref:
 * так находится и ссылка, скопированная из веб-клиента с адресом базы впереди.
 * Закодированная ссылка (%D0%97...) раскодируется.
 */
export function queryTerms(query: string): string[] {
  const terms: string[] = [];
  for (const raw of query.split(/\s+/)) {
    if (!raw) continue;
    let word = raw;
    try {
      word = decodeURIComponent(raw);
    } catch {
      // Не URL-кодировка - ищем как есть.
    }
    const ref = /[?&]ref=([^&#\s]+)/i.exec(word);
    const term = normalize(ref ? ref[1]! : word);
    if (term) terms.push(term);
  }
  return terms;
}

/** Короткое число в запросе - номер задачи: по ссылке его не ищем, в ref таких цифр полно. */
const SHORT_NUMBER = /^\d{1,5}$/;

/**
 * Задачи, в номере, названии или ссылке которых есть все слова запроса.
 * Сначала задачи на доске, затем архив. Внутри - задача с номером, равным
 * числу из запроса, затем остальные в порядке входного списка.
 */
export function matchTasks<T extends TaskEntry>(tasks: readonly T[], query: string): T[] {
  const terms = queryTerms(query);
  const hits =
    terms.length === 0
      ? [...tasks]
      : tasks.filter((task) => {
          const text = normalize(`${task.number} ${task.title}`);
          const link = normalize(task.link);
          return terms.every((term) => text.includes(term) || (!SHORT_NUMBER.test(term) && link.includes(term)));
        });
  const numbers = new Set(terms.filter((term) => SHORT_NUMBER.test(term)).map(Number));
  const exact = (task: T) => (task.number !== "" && numbers.has(Number(task.number)) ? 0 : 1);
  const group = (archived: boolean) =>
    hits.filter((task) => task.archived === archived).sort((a, b) => exact(a) - exact(b));
  return [...group(false), ...group(true)];
}

/** Текст для агента об упомянутой задаче. */
export function mentionContext(task: TaskEntry, path: string): string {
  const status = [task.status || "не указан", task.updated ? `обновлено ${task.updated}` : ""].filter(Boolean);
  return [
    "Пользователь упомянул задачу из журнала задач (плагин bb «Задачи и отчёт за день»):",
    `- Задача: ${task.number ? `${task.number}. ` : ""}${task.title}`,
    `- Статус: ${status.join(", ")}${task.archived ? " (в архиве)" : ""}`,
    `- Ссылка: ${task.link || "-"}`,
    `- Файл задачи: ${path}`,
    "Если тред работает по этой задаче, прочитай файл целиком и веди журнал по скиллу task-journal.",
    "Если задача упомянута для справки, смотри файл командами sed -n, grep, head или tail: чтение целиком переключит на неё время в отчёте за день.",
  ].join("\n");
}
