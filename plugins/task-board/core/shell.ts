// Упрощённый разбор команды shell: на то, чем агенты читают и правят файлы.
// Нужен, чтобы по команде понять, прочитал агент файл задачи целиком (cat),
// поправил его (sed -i, >>, python) или только заглянул (sed -n, grep, head).

export interface SimpleCommand {
  /** Границы в тексте команды. */
  from: number;
  to: number;
  /** Слова без кавычек и экранирования; подстановка $( ) во внешней команде - слово с «$()». */
  words: string[];
  /** Пишет в файл (> или >>), кроме /dev/null и потоков. */
  write: boolean;
  /** Тело heredoc: его не разбираем. */
  body: boolean;
  /** Внешняя команда для команд из подстановки $( ) или `...`. */
  parent?: SimpleCommand;
}

/** Команды, которыми в файл заглядывают, не работая с ним: часть файла, поиск, список, переход. */
const PEEK_COMMANDS = new Set(["head", "tail", "grep", "egrep", "fgrep", "rg", "wc", "ls", "stat", "cut", "sort",
  "uniq", "cd", "echo", "printf", "true", "test", "[", "[["]);
/** Слова перед командой, сами командой не считаются. */
const PREFIX_WORDS = new Set(["command", "builtin", "time", "nohup", "!", "{", "if", "then", "else", "elif", "do",
  "while", "until"]);
/** Простые команды без своего действия: конец блока, заголовок цикла или выбора. */
const KEYWORD_WORDS = new Set(["}", "fi", "done", "esac", "for", "case", "select", "in"]);

/** Слова простой команды начиная с самой команды (без префиксов и присваиваний) или null. */
export function commandWords(s: SimpleCommand): string[] | null {
  const w = s.words;
  let i = 0;
  while (i < w.length && (PREFIX_WORDS.has(w[i]!) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(w[i]!))) i++;
  return i < w.length ? w.slice(i) : null;
}

/**
 * Простая команда только заглядывает в файл (true), работает с ним (false) или
 * сама не решает (null: присваивание, заголовок цикла - имя уходит другим командам).
 */
export function peekKind(s: SimpleCommand): boolean | null {
  if (s.body || s.write) return false;
  const w = commandWords(s);
  if (!w) return null;
  const name = w[0]!.split(/[\\/]/).pop() ?? "";
  if (KEYWORD_WORDS.has(name)) return null;
  const flags = w.slice(1).filter((x) => x.startsWith("-"));
  const operands = w.length - 1 - flags.length;
  if (name === "sed") {
    // sed -n - выбранные строки; без -n и файла - фильтр в конвейере; -i - правка.
    const quiet = flags.some((f) => f === "--quiet" || f === "--silent" || /^-[A-Za-z]*n/.test(f));
    const inPlace = flags.some((f) => f.startsWith("--in-place") || /^-[A-Za-z]*i/.test(f));
    return !inPlace && (quiet || operands <= 1);
  }
  // cat без файлов - фильтр в конвейере (`tail -8 "$f" | cat -A`).
  if (name === "cat") return operands === 0;
  return PEEK_COMMANDS.has(name);
}

interface Frame {
  kind: string;
  outer: SimpleCommand | null;
  word?: string | null;
}

/** Команда - простыми командами в том порядке, в каком они заканчиваются. */
export function shellCommands(command: string): SimpleCommand[] {
  const out: SimpleCommand[] = [];
  const stack: Frame[] = [];
  const heredocs: { word: string; strip: boolean }[] = [];
  const n = command.length;
  let cur: SimpleCommand = { from: 0, to: 0, words: [], write: false, body: false };
  let word: string | null = null;
  let target = false;
  const start = (i: number) => {
    cur = { from: i, to: i, words: [], write: false, body: false };
  };
  const endWord = () => {
    if (word === null) return;
    if (target) {
      if (!/^(?:\/dev\/(?:null|stdout|stderr|tty)|&?\d*-?)$/.test(word)) cur.write = true;
      target = false;
    } else {
      cur.words.push(word);
    }
    word = null;
  };
  const close = (i: number) => {
    endWord();
    cur.to = i;
    if (cur.words.length || cur.write) out.push(cur);
    start(i + 1);
  };
  const openSub = (kind: string, i: number) => {
    const outer = cur;
    stack.push({ kind, outer, word: (word ?? "") + "$()" });
    word = null;
    start(i);
    cur.parent = outer;
  };
  const closeSub = (top: Frame, i: number) => {
    close(i);
    cur = top.outer!;
    word = top.word ?? null;
  };
  start(0);
  for (let i = 0; i < n; i++) {
    const ch = command[i]!;
    const next = command[i + 1];
    if (ch === "\\") {
      if (next !== "\n") word = (word ?? "") + (next ?? "");
      i++;
    } else if (ch === "'") {
      const j = command.indexOf("'", i + 1);
      const k = j < 0 ? n : j;
      word = (word ?? "") + command.slice(i + 1, k);
      i = k;
    } else if (ch === '"') {
      let k = i + 1;
      let s = "";
      while (k < n && command[k] !== '"') {
        if (command[k] === "\\" && k + 1 < n) {
          s += command[k + 1];
          k += 2;
        } else {
          s += command[k++];
        }
      }
      word = (word ?? "") + s;
      i = k;
    } else if (ch === "#" && word === null) {
      // Комментарий - до конца строки.
      const j = command.indexOf("\n", i);
      i = (j < 0 ? n : j) - 1;
    } else if (ch === "\n" && heredocs.length) {
      // Тела heredoc - со следующей строки до строки-разделителя.
      close(i);
      let k = i + 1;
      for (const h of heredocs.splice(0)) {
        const from = k;
        let to = n;
        while (k < n) {
          const e = command.indexOf("\n", k);
          const end = e < 0 ? n : e;
          const line = command.slice(k, end);
          const at = k;
          k = end + 1;
          if ((h.strip ? line.replace(/^\t+/, "") : line) === h.word) {
            to = at;
            break;
          }
        }
        out.push({ from, to, words: [], write: false, body: true });
      }
      start(k);
      i = k - 1;
    } else if ((ch === "$" || ch === "<") && next === "(") {
      openSub(")", i + 2);
      i++;
    } else if (ch === "`") {
      const top = stack[stack.length - 1];
      if (top && top.kind === "`") closeSub(stack.pop()!, i);
      else openSub("`", i + 1);
    } else if (ch === "(") {
      stack.push({ kind: ")", outer: null });
      close(i);
    } else if (ch === ")") {
      const top = stack[stack.length - 1];
      if (top && top.kind === ")") stack.pop();
      if (top && top.kind === ")" && top.outer) closeSub(top, i);
      else close(i);
    } else if (ch === "<" && next === "<" && command[i + 2] !== "<") {
      endWord();
      let k = i + 2;
      const strip = command[k] === "-";
      if (strip) k++;
      while (command[k] === " " || command[k] === "\t") k++;
      let w = "";
      while (k < n && !/[\s;&|<>()]/.test(command[k]!)) {
        const q = command[k]!;
        if (q === "'" || q === '"') {
          const j = command.indexOf(q, k + 1);
          const e = j < 0 ? n : j;
          w += command.slice(k + 1, e);
          k = e + 1;
        } else if (q === "\\") {
          w += command[k + 1] ?? "";
          k += 2;
        } else {
          w += q;
          k++;
        }
      }
      if (w) heredocs.push({ word: w, strip });
      i = k - 1;
    } else if (ch === ">" || (ch === "&" && next === ">")) {
      // Перенаправление: номер потока перед ним - не слово; >&2, 2>&1 - в поток.
      if (word !== null && /^\d+$/.test(word)) word = null;
      endWord();
      if (ch === "&") i++;
      if (command[i + 1] === ">" || command[i + 1] === "|") i++;
      if (command[i + 1] === "&") {
        i++;
        while (/[\d-]/.test(command[i + 1] ?? "")) i++;
      } else {
        target = true;
      }
    } else if (ch === "<") {
      if (word !== null && /^\d+$/.test(word)) word = null;
      endWord();
    } else if (ch === ";" || ch === "&" || ch === "|" || ch === "\n") {
      close(i);
    } else if (ch === " " || ch === "\t" || ch === "\r") {
      endWord();
    } else {
      word = (word ?? "") + ch;
    }
  }
  close(n);
  return out;
}

/** Сообщение коммита из команды git commit (-m "..." или heredoc) - первая строка. */
export function commitMessage(cmd: string, max = 120): string {
  const at = cmd.search(/(?:^|[\n;&|(]\s*)git\b[^\n|;&]*\bcommit\b/);
  if (at < 0) return "";
  const rest = cmd.slice(at);
  const heredoc = /\s(?:-[a-zA-Z]*m|--message)(?:=|\s+)"\$\(cat\s*<<-?\s*(['"]?)(\w+)\1\s*\n([\s\S]*?)\n\s*\2\s*\n\s*\)"/.exec(rest);
  const quoted = /\s(?:-[a-zA-Z]*m|--message)(?:=|\s+)(?:"((?:[^"\\]|\\.)*)"|'([^']*)')/.exec(rest);
  // git commit -F - <<'EOF' ... EOF - сообщение в heredoc на stdin.
  const fromStdin = /\s(?:-F|--file)(?:=|\s+)-\s*<<-?\s*(['"]?)(\w+)\1\s*\n([\s\S]*?)\n\s*\2\s*(?:\n|$)/.exec(rest);
  const text = heredoc
    ? heredoc[3]!
    : quoted
      ? (quoted[1] ?? quoted[2] ?? "").replace(/\\(["\\$`])/g, "$1")
      : fromStdin
        ? fromStdin[3]!
        : "";
  const first = text.split("\n").map((x) => x.trim()).find(Boolean) ?? "";
  if (first.startsWith("$(")) return "";
  return first.length > max ? `${first.slice(0, max - 1)}\u2026` : first;
}
