// Уведомления в Telegram о тредах bb.
//
// Агент закончил, задал вопрос, ждёт разрешения или упал - плагин пишет в
// Telegram. Если человек за компьютером, писать не нужно: он и так видит bb.
// Поэтому сообщение уходит не сразу, а через задержку, и только если за это
// время человек ничего не делал в bb (не открывал треды, не отправлял
// сообщения). Признак активности - событие experimental_thread.read: bb шлёт
// его, когда тред открыли, отметили прочитанным или отправили в него ход.
import { request } from "node:https";
import type { BbPluginApi } from "@get-bb/plugin-sdk";

type Kind = "finished" | "questions" | "permissions" | "errors";

type Thread = {
  id: string;
  title?: string | null;
  titleFallback?: string | null;
  parentThreadId?: string | null;
};

const TELEGRAM_LIMIT = 4000;

/**
 * POST в Bot API. Не fetch: он перебирает адреса IPv6/IPv4 и бросает каждый
 * через 250 мс, а из WSL до Telegram соединение дольше - fetch падает.
 * Подключаемся сразу по IPv4. В тексте ошибки нет URL, значит и токена.
 */
function postTelegram(token: string, body: string): Promise<{ status: number; answer: string }> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: "api.telegram.org",
        path: `/bot${token}/sendMessage`,
        method: "POST",
        family: 4,
        timeout: 15_000,
        headers: { "content-type": "application/json", "content-length": Buffer.byteLength(body) },
      },
      (res) => {
        let answer = "";
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => (answer += chunk));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, answer }));
      },
    );
    req.on("timeout", () => req.destroy(new Error("нет ответа от Telegram за 15 секунд")));
    req.on("error", (e) => reject(new Error(`ошибка соединения с Telegram: ${(e as NodeJS.ErrnoException).code ?? e.message}`)));
    req.end(body);
  });
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function cut(text: string, length: number): string {
  const clean = text.trim();
  return clean.length <= length ? clean : `${clean.slice(0, length - 1).trimEnd()}…`;
}

function threadTitle(thread: Thread): string {
  return thread.title || thread.titleFallback || thread.id;
}

/** Что ждёт ответа: вопрос, план или разрешение на инструмент. */
function describeInteraction(interaction: unknown): { kind: Kind; header: string; text: string } {
  const payload = (interaction as { payload?: Record<string, unknown> } | null)?.payload ?? {};
  const kind = String(payload.kind ?? "");
  const pick = (...keys: string[]) => {
    for (const key of keys) {
      const value = payload[key];
      if (typeof value === "string" && value.trim() !== "") return value;
    }
    return "";
  };
  if (kind === "user_question" || kind === "request_answer") {
    return { kind: "questions", header: "❓ Задаёт вопрос", text: pick("question", "prompt", "title", "message") };
  }
  if (kind === "plan") {
    return { kind: "questions", header: "📋 Просит утвердить план", text: pick("plan", "title", "message") };
  }
  return { kind: "permissions", header: "🔐 Ждёт разрешения", text: pick("title", "reason", "command", "name", "message") };
}

export default async function plugin(bb: BbPluginApi) {
  const settings = bb.settings.define({
    enabled: { type: "boolean", label: "Отправлять уведомления", default: true },
    chatId: { type: "string", label: "Chat id в Telegram", default: "" },
    botToken: {
      type: "string",
      label: "Токен бота от @BotFather",
      secret: true,
    },
    skipWhenActive: {
      type: "boolean",
      label: "Не писать, если я за компьютером (был активен в bb за время задержки)",
      default: true,
    },
    delaySeconds: { type: "number", label: "Задержка перед отправкой, секунд", default: 120 },
    finished: { type: "boolean", label: "Агент закончил", default: true },
    questions: { type: "boolean", label: "Вопрос или план", default: true },
    permissions: { type: "boolean", label: "Ждёт разрешения", default: true },
    errors: { type: "boolean", label: "Ошибка", default: true },
    childThreads: { type: "boolean", label: "Дочерние треды тоже", default: false },
    summaryLength: { type: "number", label: "Длина текста в сообщении", default: 600 },
  });

  /** Время последнего действия человека в bb. */
  let lastActivityAt = 0;
  /** Отложенные уведомления: по одному на тред, новое заменяет старое. */
  const pending = new Map<string, NodeJS.Timeout>();

  function drop(threadId: string) {
    const timer = pending.get(threadId);
    if (timer) clearTimeout(timer);
    pending.delete(threadId);
  }

  async function send(text: string): Promise<string | null> {
    const s = await settings.get();
    const token = String(s.botToken ?? "").trim();
    const chatId = String(s.chatId ?? "").trim();
    if (!token || !chatId) return "не заданы токен бота или chat id";
    const body = JSON.stringify({
      chat_id: chatId,
      text: cut(text, TELEGRAM_LIMIT),
      parse_mode: "HTML",
      disable_web_page_preview: true,
    });
    const { status, answer } = await postTelegram(token, body);
    if (status >= 200 && status < 300) return null;
    return `Telegram ответил ${status}: ${answer.slice(0, 200)}`;
  }

  async function notify(thread: Thread, kind: Kind, header: string, details: string | null) {
    const s = await settings.get();
    if (!s.enabled || !s[kind]) return;
    if (thread.parentThreadId && !s.childThreads) return;

    const length = Math.max(50, Number(s.summaryLength) || 600);
    const lines = [`<b>${escapeHtml(header)}</b>`, escapeHtml(threadTitle(thread))];
    if (details && details.trim() !== "") lines.push("", escapeHtml(cut(details, length)));
    const text = lines.join("\n");

    const deliver = async () => {
      const error = await send(text).catch((e: unknown) => String(e));
      if (error) bb.log.warn(`не отправлено: ${error}`);
    };

    drop(thread.id);
    if (!s.skipWhenActive) {
      await deliver();
      return;
    }
    const createdAt = Date.now();
    const delay = Math.max(0, Number(s.delaySeconds) || 0) * 1000;
    const timer = setTimeout(() => {
      if (pending.get(thread.id) !== timer) return;
      pending.delete(thread.id);
      // Человек что-то делал в bb после события - он за компьютером.
      if (lastActivityAt > createdAt) return;
      void deliver();
    }, delay);
    timer.unref?.();
    pending.set(thread.id, timer);
  }

  bb.events.on("experimental_thread.read", ({ thread }) => {
    lastActivityAt = Date.now();
    drop(thread.id);
  });
  // Тред снова в работе (например, ответили с телефона) - старое уведомление неактуально.
  bb.events.on("thread.active", ({ thread }) => drop(thread.id));

  bb.events.on("thread.idle", ({ thread, lastAssistantText }) =>
    notify(thread, "finished", "✅ Агент закончил", lastAssistantText),
  );
  bb.events.on("thread.failed", ({ thread, error }) => notify(thread, "errors", "⛔ Ошибка", error));
  bb.events.on("interaction.pending", ({ thread, interaction }) => {
    const { kind, header, text } = describeInteraction(interaction);
    return notify(thread, kind, header, text);
  });

  bb.cli.register({
    name: "telegram-notify",
    summary: "Уведомления в Telegram: проверка отправки",
    commands: [{ name: "test", summary: "Отправить пробное сообщение", usage: "bb telegram-notify test" }],
    async run(argv) {
      if (argv[0] !== "test") return { exitCode: 1, stderr: "Использование: bb telegram-notify test" };
      const error = await send("<b>🔔 Проверка</b>\nУведомления bb в Telegram работают.").catch((e: unknown) =>
        String(e),
      );
      return error ? { exitCode: 1, stderr: error } : { exitCode: 0, stdout: "Отправлено." };
    },
  });

  return () => {
    for (const timer of pending.values()) clearTimeout(timer);
    pending.clear();
  };
}
