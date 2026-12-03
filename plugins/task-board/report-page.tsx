// Страница «Отчёт за день»: строка - задача или проект, что сделано, время.
// Описание правится по щелчку, строку можно убрать; рабочий день можно
// раскидать по строкам пропорционально факту. Копирование - для таблиц (TSV:
// вставляется по ячейкам) и в Markdown.
import { useCallback, useEffect, useState } from "react";
import type { KeyboardEvent } from "react";
import { useRealtime, useRpc } from "@get-bb/plugin-sdk/app";
import type { ReportState, rpcContract } from "./server";
import { dayKey } from "./core/day.ts";
import {
  dateText,
  hm,
  parseWorkTime,
  timeText,
  toMarkdown,
  toTsv,
  workTimeText,
  type Report,
  type ReportRow,
} from "./core/report.ts";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

const ENGINE_NAMES: Record<string, string> = { claude: "Claude Code", codex: "Codex" };

function errorText(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

function shiftDay(day: string, delta: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return dayKey(new Date(y!, m! - 1, d! + delta));
}

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch {
    // Буфер обмена недоступен (не https) - старый способ.
  }
  const area = document.createElement("textarea");
  area.value = text;
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.select();
  document.execCommand("copy");
  area.remove();
}

function viaText(report: Report): string {
  if (report.via === "simple") return "простые описания";
  const name = ENGINE_NAMES[report.via] ?? report.via;
  return report.model ? `${name} (${report.model})` : name;
}

function useReport(day: string) {
  const rpc = useRpc<typeof rpcContract>();
  const [state, setState] = useState<ReportState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refetch = useCallback(() => {
    rpc.call("report_get", { day }).then(
      (next) => {
        setState(next);
        setError(null);
      },
      (cause: unknown) => setError(errorText(cause)),
    );
  }, [rpc, day]);
  useEffect(() => {
    setState(null);
    refetch();
  }, [refetch]);
  useRealtime("report-changed", (payload) => {
    const changed = (payload as { day?: unknown } | null)?.day;
    if (changed === undefined || changed === day) refetch();
  });
  return { rpc, state, setState, error, setError, refetch };
}

function RowView({
  row,
  distribute,
  onSave,
  onRemove,
  onCopy,
  copied,
}: {
  row: ReportRow;
  distribute: boolean;
  onSave: (summary: string) => void;
  onRemove: () => void;
  onCopy: () => void;
  copied: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(row.summary);
  useEffect(() => {
    if (!editing) setText(row.summary);
  }, [row.summary, editing]);
  const save = () => {
    const value = text.replace(/\s+/g, " ").trim();
    setEditing(false);
    if (value && value !== row.summary) onSave(value);
    else setText(row.summary);
  };
  const onKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      save();
    } else if (event.key === "Escape") {
      setEditing(false);
      setText(row.summary);
    }
  };
  const web = /^https?:\/\//i.test(row.link);
  return (
    <tr className="group border-b border-border align-top">
      <td className="w-[28%] py-2 pr-3">
        <div className="flex items-baseline gap-2">
          {row.number ? <span className="shrink-0 font-mono text-xs text-muted-foreground">{row.number}</span> : null}
          <span className="min-w-0 break-words leading-snug">{row.title}</span>
          {row.link ? (
            web ? (
              <a href={row.link} target="_blank" rel="noreferrer" title={row.link} className="shrink-0 text-muted-foreground hover:text-foreground">
                <Icon name="task-board.external" className="size-3.5" />
              </a>
            ) : (
              <span title={row.link} className="shrink-0 text-muted-foreground">
                <Icon name="task-board.link" className="size-3.5" />
              </span>
            )
          ) : null}
        </div>
        <div className="mt-0.5 text-[11px] text-muted-foreground/80">
          {row.kind === "project" ? "проект, вне задач" : row.kind === "extra" ? "строка по указаниям" : "задача"}
          {row.first && row.last ? ` · ${hm(row.first)}-${hm(row.last)}` : ""}
        </div>
      </td>
      <td className="py-2 pr-3">
        {editing ? (
          <textarea
            autoFocus
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={onKey}
            onBlur={save}
            rows={3}
            className="w-full resize-y rounded-md border border-input bg-transparent px-2 py-1 text-sm outline-none focus-visible:ring-1 focus-visible:ring-ring"
          />
        ) : (
          <button
            type="button"
            title="Поправить описание"
            onClick={() => setEditing(true)}
            className="w-full cursor-text rounded-md text-left leading-snug hover:bg-state-hover"
          >
            {row.summary}
          </button>
        )}
        {row.simple || row.edited ? (
          <div className="mt-0.5 text-[11px] text-muted-foreground/80">
            {row.edited ? "поправлено вручную" : "простое описание, без агента"}
          </div>
        ) : null}
      </td>
      <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{timeText(row.minutes)}</td>
      {distribute ? (
        <td className="whitespace-nowrap py-2 pr-3 text-right font-medium tabular-nums">{timeText((row.hours ?? 0) * 60)}</td>
      ) : null}
      <td className="whitespace-nowrap py-1 text-right">
        <span className="opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
          <Button type="button" variant="ghost" size="icon" className="size-7" aria-label="Копировать строку для таблицы" onClick={onCopy}>
            <Icon name={copied ? "task-board.check" : "task-board.copy"} className="size-3.5" />
          </Button>
          <Button type="button" variant="ghost" size="icon" className="size-7" aria-label="Убрать строку из отчёта" onClick={onRemove}>
            <Icon name="task-board.trash" className="size-3.5" />
          </Button>
        </span>
      </td>
    </tr>
  );
}

function InstructionsPanel({
  value,
  onSave,
}: {
  value: string;
  onSave: (instructions: string) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(value);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (!open) setText(value);
  }, [value, open]);
  const dirty = text.trim() !== value.trim();
  const first = value.trim().split("\n")[0] ?? "";
  return (
    <div className="mb-2 rounded-lg border border-border">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-state-hover"
      >
        <Icon name="task-board.prompt" className="size-4 shrink-0 text-muted-foreground" />
        <span className="shrink-0 font-medium">Указания агенту</span>
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
          {open ? "" : value.trim() ? first : "не заданы - отчёт как обычно"}
        </span>
        <Icon name={open ? "task-board.prev" : "task-board.next"} className={cn("size-4 shrink-0 text-muted-foreground", open && "-rotate-90", !open && "rotate-90")} />
      </button>
      {open ? (
        <div className="border-t border-border px-3 pb-3 pt-2">
          <p className="mb-2 text-xs text-muted-foreground">
            Что учесть агенту, который пишет отчёт: о чём не писать, как формулировать, какую строку добавить.
            Например: «Последней строкой добавляй 5 минут с текстом „Записаны трудозатраты по итогам дня
            dd.MM.yyyy.“» - дату агент подставит сам, у такой строки своё время. Действует со следующей сборки.
          </p>
          <textarea
            value={text}
            onChange={(event) => setText(event.target.value)}
            rows={4}
            placeholder="Например: не включай в отчёт выгрузку и загрузку баз"
            className="w-full resize-y rounded-md border border-input bg-transparent px-2 py-1 text-sm outline-none focus-visible:ring-1 focus-visible:ring-ring"
          />
          <div className="mt-2 flex items-center gap-2">
            <Button
              type="button"
              size="sm"
              disabled={!dirty || saving}
              onClick={() => {
                setSaving(true);
                void onSave(text).finally(() => setSaving(false));
              }}
            >
              Сохранить
            </Button>
            {dirty ? (
              <Button type="button" variant="ghost" size="sm" onClick={() => setText(value)}>
                Отменить
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function ReportPage() {
  const [day, setDay] = useState(() => dayKey(Date.now()));
  const { rpc, state, setState, error, setError, refetch } = useReport(day);
  const [copied, setCopied] = useState<string | null>(null);
  const [work, setWork] = useState("");
  const report = state?.report ?? null;
  const today = state?.today ?? dayKey(Date.now());
  const workMinutes = report?.workMinutes ?? state?.workMinutes ?? 0;
  const distribute = report?.distribute ?? false;

  useEffect(() => {
    setWork(workTimeText(workMinutes));
  }, [workMinutes, day]);

  const act = (call: Promise<ReportState>) => {
    call.then(setState, (cause: unknown) => setError(errorText(cause)));
  };
  const build = () => {
    rpc.call("report_build", { day }).then(refetch, (cause: unknown) => setError(errorText(cause)));
  };
  const cancel = () => {
    rpc.call("report_cancel", { day }).then(refetch, (cause: unknown) => setError(errorText(cause)));
  };
  const saveWork = (nextDistribute: boolean) => {
    const minutes = parseWorkTime(work);
    if (!minutes) {
      setError("Рабочий день - в виде ЧЧ:ММ, например 08:00");
      setWork(workTimeText(workMinutes));
      return;
    }
    if (!report || (minutes === report.workMinutes && nextDistribute === report.distribute)) return;
    act(rpc.call("report_work", { day, workMinutes: minutes, distribute: nextDistribute }));
  };
  const copy = (what: string, text: string) => {
    void copyText(text).then(() => {
      setCopied(what);
      window.setTimeout(() => setCopied((current) => (current === what ? null : current)), 1500);
    });
  };

  const rows = report?.rows ?? [];
  const totalMinutes = rows.reduce((sum, row) => sum + row.minutes, 0);
  const totalHours = rows.reduce((sum, row) => sum + (row.hours ?? 0), 0);

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-2 px-4 pb-2 pt-3">
        <Button type="button" variant="ghost" size="icon" className="size-8" aria-label="Предыдущий день" onClick={() => setDay(shiftDay(day, -1))}>
          <Icon name="task-board.prev" className="size-4" />
        </Button>
        <Input
          type="date"
          value={day}
          max={today}
          onChange={(event) => {
            if (/^\d{4}-\d{2}-\d{2}$/.test(event.target.value)) setDay(event.target.value);
          }}
          className="h-8 w-40"
        />
        <Button type="button" variant="ghost" size="icon" className="size-8" aria-label="Следующий день" disabled={day >= today} onClick={() => setDay(shiftDay(day, 1))}>
          <Icon name="task-board.next" className="size-4" />
        </Button>
        {day !== today ? (
          <Button type="button" variant="ghost" size="sm" onClick={() => setDay(today)}>
            Сегодня
          </Button>
        ) : null}
        <span className="flex-1" />
        {state?.building ? (
          <Button type="button" variant="outline" size="sm" aria-label="Отменить сборку" onClick={cancel}>
            <Icon name="task-board.refresh" className="size-4 animate-spin" />
            Собирается{state.startedAt ? ` с ${hm(state.startedAt)}` : ""}… Отменить
          </Button>
        ) : (
          <Button type="button" size="sm" disabled={state === null} onClick={build}>
            <Icon name="task-board.refresh" className="size-4" />
            {report ? "Пересобрать" : "Собрать"}
          </Button>
        )}
        <Button type="button" variant="outline" size="sm" disabled={!rows.length} aria-label="Копировать для Excel и других таблиц" onClick={() => report && copy("tsv", toTsv(report))}>
          <Icon name={copied === "tsv" ? "task-board.check" : "task-board.table"} className="size-4" />
          Для таблицы
        </Button>
        <Button type="button" variant="outline" size="sm" disabled={!rows.length} aria-label="Копировать таблицей Markdown" onClick={() => report && copy("md", toMarkdown(report))}>
          <Icon name={copied === "md" ? "task-board.check" : "task-board.copy"} className="size-4" />
          Markdown
        </Button>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 px-4 pb-2 text-sm">
        <label className={cn("flex items-center gap-2", !report && "opacity-50")}>
          <Checkbox checked={distribute} disabled={!report} onCheckedChange={(value) => saveWork(value === true)} />
          Раскидать рабочий день по строкам
        </label>
        <label className={cn("flex items-center gap-2", !report && "opacity-50")}>
          Рабочий день
          <Input
            value={work}
            disabled={!report}
            onChange={(event) => setWork(event.target.value)}
            onBlur={() => saveWork(distribute)}
            onKeyDown={(event) => {
              if (event.key === "Enter") saveWork(distribute);
            }}
            className="h-8 w-20"
          />
        </label>
        <span className="text-xs text-muted-foreground">
          {report
            ? `Собран ${report.day === dayKey(report.createdAt) ? "" : `${dateText(dayKey(report.createdAt))} `}в ${hm(report.createdAt)} · ${viaText(report)}`
            : state
              ? `Описания: ${state.engine}`
              : ""}
        </span>
      </div>

      <div className="shrink-0 px-4">
        {state ? (
          <InstructionsPanel
            value={state.instructions}
            onSave={(instructions) =>
              rpc.call("report_instructions", { day, instructions }).then(setState, (cause: unknown) => setError(errorText(cause)))
            }
          />
        ) : null}
        {error ?? state?.error ? (
          <p role="alert" className="mb-2 text-sm text-destructive">
            {error ?? state?.error}
          </p>
        ) : null}
        {report?.note && rows.length ? <p className="mb-2 text-sm text-muted-foreground">{report.note}</p> : null}
      </div>

      <div className="min-h-0 flex-1 overflow-auto px-4 pb-4">
        {state === null ? null : !report ? (
          <div className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
            {state.building
              ? "Отчёт собирается: история тредов за день, затем описания."
              : `Отчёта за ${dateText(day)} нет - соберите его кнопкой «Собрать». Строка отчёта - задача, с файлом которой работали агенты, или проект bb, если работа шла вне задач.`}
          </div>
        ) : rows.length ? (
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-muted-foreground">
                <th className="py-1.5 pr-3 font-medium">Задача</th>
                <th className="py-1.5 pr-3 font-medium">Что сделано</th>
                <th className="py-1.5 pr-3 text-right font-medium">Факт</th>
                {distribute ? <th className="py-1.5 pr-3 text-right font-medium">В табель</th> : null}
                <th className="w-16" />
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <RowView
                  key={row.key}
                  row={row}
                  distribute={distribute}
                  copied={copied === row.key}
                  onCopy={() => report && copy(row.key, toTsv({ ...report, rows: [row] }, false))}
                  onSave={(summary) => act(rpc.call("report_edit", { day, key: row.key, summary }))}
                  onRemove={() => act(rpc.call("report_remove_row", { day, key: row.key }))}
                />
              ))}
            </tbody>
            <tfoot>
              <tr className="text-xs text-muted-foreground">
                <td className="py-2 pr-3" colSpan={2}>
                  Строк: {rows.length}
                </td>
                <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{timeText(totalMinutes)}</td>
                {distribute ? (
                  <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">{timeText(totalHours * 60)}</td>
                ) : null}
                <td />
              </tr>
            </tfoot>
          </table>
        ) : (
          <div className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
            {report.note || "Строк нет."}
          </div>
        )}
      </div>
    </div>
  );
}
