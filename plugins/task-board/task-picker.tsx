// Окно выбора задачи в композере: пункт «Упомянуть задачу» в меню «+».
//
// Поиск - по номеру, названию и ссылке на задачу (server.ts, task_search).
// Сверху задачи на доске, снизу архив. Выбранная задача встаёт в композер
// плашкой упоминания; при отправке сервер раскрывает её для агента в путь к
// файлу, статус и ссылку.
import { Fragment, useEffect, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import { useComposer, useRpc } from "@get-bb/plugin-sdk/app";
import type { FoundTask, rpcContract } from "./server";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";

/** Id окна в настройке композера. */
export const TASK_PICKER_POPUP = "task-picker";
// Same value as MENTION_PROVIDER in server.ts (not imported: app takes types only).
const MENTION_PROVIDER = "task";
const LIST_ID = "task-board-picker";

function errorText(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

function GroupTitle({ children }: { children: ReactNode }) {
  return (
    <div className="sticky -top-1 z-10 bg-popover px-2 pb-1 pt-2 text-xs font-medium text-subtle-foreground">
      {children}
    </div>
  );
}

export function TaskPicker() {
  const composer = useComposer();
  const rpc = useRpc<typeof rpcContract>();
  const [query, setQuery] = useState("");
  const [tasks, setTasks] = useState<FoundTask[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const rows = useRef<(HTMLDivElement | null)[]>([]);

  useEffect(() => {
    let live = true;
    const timer = window.setTimeout(
      () => {
        rpc.call("task_search", { query }).then(
          (result) => {
            if (!live) return;
            setTasks(result.tasks);
            setError(result.error);
            setActive(0);
          },
          (cause: unknown) => {
            if (live) setError(errorText(cause));
          },
        );
      },
      query === "" ? 0 : 80,
    );
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [rpc, query]);

  useEffect(() => {
    rows.current[active]?.scrollIntoView({ block: "nearest" });
  }, [active, tasks]);

  const list = tasks ?? [];
  const firstArchived = list.findIndex((task) => task.archived);

  const pick = (task: FoundTask) => {
    composer.insert([{ provider: MENTION_PROVIDER, id: task.file, label: task.label }, " "]);
    composer.experimental_closePopup();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (list.length === 0) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((index) => (index + step + list.length) % list.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const task = list[active];
      if (task !== undefined) pick(task);
    } else if (event.key === "Escape") {
      event.preventDefault();
      composer.experimental_closePopup();
    }
  };

  return (
    <div className="flex flex-col">
      <div className="flex items-center gap-2 border-b border-border px-3 py-1.5">
        <Icon name="Search" className="size-3.5 shrink-0 text-muted-foreground" />
        <input
          autoFocus
          aria-label="Поиск задачи"
          aria-controls={LIST_ID}
          aria-activedescendant={list.length > 0 ? `${LIST_ID}-${active}` : undefined}
          placeholder="Номер, название или ссылка на задачу"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={onKeyDown}
          className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
        />
      </div>
      {error !== null ? (
        <div role="alert" className="px-3 py-2 text-xs text-destructive">
          {error}
        </div>
      ) : null}
      <div id={LIST_ID} role="listbox" aria-label="Задачи" className="max-h-80 min-h-0 overflow-y-auto p-1">
        {tasks !== null && list.length === 0 && error === null ? (
          <div className="px-3 py-2 text-xs text-muted-foreground">
            {query.trim() === "" ? "Задач нет" : "Задачи не найдены"}
          </div>
        ) : null}
        {list.map((task, index) => (
          <Fragment key={task.file}>
            {index === 0 && !task.archived ? <GroupTitle>В работе</GroupTitle> : null}
            {index === firstArchived ? <GroupTitle>В архиве</GroupTitle> : null}
            <div
              id={`${LIST_ID}-${index}`}
              ref={(node) => {
                rows.current[index] = node;
              }}
              role="option"
              aria-selected={index === active}
              className={cn(
                "flex cursor-pointer select-none items-start gap-2 rounded px-2 py-1.5 text-xs",
                index === active ? "bg-state-active" : "hover:bg-state-hover",
              )}
              onMouseDown={(event) => event.preventDefault()}
              onMouseMove={() => {
                if (index !== active) setActive(index);
              }}
              onClick={() => pick(task)}
            >
              <Icon name="task-board.task" className="mt-0.5 size-3.5 shrink-0 text-subtle-foreground" />
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-foreground">
                  {task.number ? <span className="text-muted-foreground">{task.number}. </span> : null}
                  {task.title}
                </span>
                {task.status || task.link ? (
                  <span className="truncate text-2xs text-subtle-foreground">
                    {[task.status, task.link].filter(Boolean).join(" · ")}
                  </span>
                ) : null}
              </div>
            </div>
          </Fragment>
        ))}
      </div>
    </div>
  );
}
