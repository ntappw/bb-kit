// Task Board - фронтенд: канбан задач и отчёт за день, обе страницы - в левой
// панели bb, и пункт «Упомянуть задачу» в меню «+» композера (task-picker.tsx).
//
// Карточки перетаскиваются между колонками и внутри них (HTML5 drag-and-drop),
// колонки - за заголовок. Любое изменение идёт через сервер (server.ts): он
// переписывает файл задачи и шлёт «board-changed», открытые доски обновляются.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DragEvent, FormEvent, ReactNode } from "react";
import {
  definePluginApp,
  useBbNavigate,
  useRealtime,
  useRpc,
} from "@get-bb/plugin-sdk/app";
import type { Board, Card, Column, rpcContract } from "./server";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { ICONS } from "./icons";
import { ReportPage } from "./report-page";
import { TASK_PICKER_POPUP, TaskPicker } from "./task-picker";

const CARD_MIME = "application/x-bb-task-board-card";
const COLUMN_MIME = "application/x-bb-task-board-column";
const POLL_MS = 30_000;
const UNSORTED_ID = "__unsorted__";
// Same value as ARCHIVE_ID in server.ts (not imported: app.tsx takes types only).
const ARCHIVE_ID = "__archive__";

function normalize(value: string): string {
  return value.trim().toLowerCase().replace(/ё/g, "е");
}

function useBoard() {
  const rpc = useRpc<typeof rpcContract>();
  const [board, setBoard] = useState<Board | null>(null);
  const [error, setError] = useState<string | null>(null);
  const report = useCallback((cause: unknown) => {
    setError(cause instanceof Error ? cause.message : String(cause));
  }, []);
  const refetch = useCallback(() => {
    rpc.call("board_get").then((result) => {
      setBoard(result);
      setError(result.error);
    }, report);
  }, [rpc, report]);
  useEffect(() => {
    refetch();
    // Task files are edited by agents outside the plugin: poll while visible
    // and refetch when the window regains focus.
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") refetch();
    }, POLL_MS);
    window.addEventListener("focus", refetch);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refetch);
    };
  }, [refetch]);
  useRealtime("board-changed", refetch);
  return { rpc, board, setBoard, error, setError, report, refetch };
}

/** Status text without the column title, shown as a note on the card. */
function statusNote(card: Card, column: Column | undefined): string {
  if (column === undefined) return card.status;
  const status = normalize(card.status);
  for (const name of [column.title, ...column.aliases]) {
    const prefix = normalize(name);
    if (status.startsWith(prefix)) {
      const rest = card.status.slice(prefix.length).trim();
      if (normalize(name) === normalize(column.title)) {
        return rest.replace(/^[,;:(\s]+|\)$/g, "").trim();
      }
      return card.status;
    }
  }
  return card.status;
}

function TaskCard({
  card,
  column,
  dimmed,
  onOpen,
}: {
  card: Card;
  column: Column | undefined;
  dimmed: boolean;
  onOpen: () => void;
}) {
  const note = statusNote(card, column);
  return (
    <div
      draggable
      onDragStart={(event) => {
        event.dataTransfer.setData(CARD_MIME, card.file);
        event.dataTransfer.effectAllowed = "move";
      }}
      onClick={onOpen}
      title={card.file}
      data-card-file={card.file}
      className={cn(
        "cursor-grab rounded-md border border-border bg-card px-3 py-2 text-sm shadow-sm",
        "hover:border-foreground/30 active:cursor-grabbing",
        dimmed && "opacity-40",
      )}
    >
      <div className="flex items-baseline gap-2">
        <span className="shrink-0 font-mono text-xs text-muted-foreground">
          {card.number}
        </span>
        <span className="min-w-0 break-words leading-snug">{card.title}</span>
      </div>
      {note === "" ? null : (
        <div className="mt-1 line-clamp-3 text-xs text-muted-foreground">{note}</div>
      )}
      {card.updated === "" ? null : (
        <div className="mt-1 text-[11px] text-muted-foreground/80">{card.updated}</div>
      )}
    </div>
  );
}

function DropMarker() {
  return <div className="h-0.5 rounded bg-primary" />;
}

function BoardColumn({
  column,
  title,
  cards,
  draggingFile,
  canDrop,
  onDropCard,
  onDragColumn,
  onDropColumn,
  onOpenCard,
  columnById,
}: {
  column: Column | null;
  title: string;
  cards: Card[];
  draggingFile: string | null;
  canDrop: boolean;
  onDropCard: (file: string, beforeIndex: number) => void;
  onDragColumn: ((event: DragEvent) => void) | null;
  onDropColumn: ((columnId: string) => void) | null;
  onOpenCard: (card: Card) => void;
  columnById: Map<string, Column>;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);
  const [columnOver, setColumnOver] = useState(false);

  const indexAt = (clientY: number): number => {
    const list = listRef.current;
    if (list === null) return cards.length;
    const nodes = Array.from(list.querySelectorAll<HTMLElement>("[data-card-file]"));
    for (let i = 0; i < nodes.length; i += 1) {
      const rect = nodes[i]!.getBoundingClientRect();
      if (clientY < rect.top + rect.height / 2) return i;
    }
    return nodes.length;
  };

  const onDragOver = (event: DragEvent) => {
    const types = event.dataTransfer.types;
    if (canDrop && types.includes(CARD_MIME)) {
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      setDropIndex(indexAt(event.clientY));
    } else if (onDropColumn !== null && types.includes(COLUMN_MIME)) {
      event.preventDefault();
      setColumnOver(true);
    }
  };
  const onDragLeave = (event: DragEvent) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setDropIndex(null);
      setColumnOver(false);
    }
  };
  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    const file = event.dataTransfer.getData(CARD_MIME);
    const columnId = event.dataTransfer.getData(COLUMN_MIME);
    const index = dropIndex ?? cards.length;
    setDropIndex(null);
    setColumnOver(false);
    if (file !== "" && canDrop) onDropCard(file, index);
    else if (columnId !== "" && onDropColumn !== null) onDropColumn(columnId);
  };

  return (
    <section
      aria-label={title}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      className={cn(
        "flex max-h-full w-72 shrink-0 flex-col rounded-lg border border-border bg-muted/40",
        columnOver && "ring-2 ring-primary",
        column === null && "border-dashed",
      )}
    >
      <header
        draggable={onDragColumn !== null}
        onDragStart={onDragColumn ?? undefined}
        className={cn(
          "flex items-center gap-2 px-3 py-2 text-sm font-medium",
          onDragColumn !== null && "cursor-grab",
        )}
      >
        <span className="min-w-0 flex-1 truncate">{title}</span>
        <span className="text-xs text-muted-foreground">{cards.length}</span>
      </header>
      <div
        ref={listRef}
        className="flex min-h-12 flex-1 flex-col gap-2 overflow-y-auto px-2 pb-2"
      >
        {cards.map((card, index) => (
          <div key={card.file} className="flex flex-col gap-2">
            {dropIndex === index ? <DropMarker /> : null}
            <TaskCard
              card={card}
              column={card.columnId === null ? undefined : columnById.get(card.columnId)}
              dimmed={draggingFile === card.file}
              onOpen={() => onOpenCard(card)}
            />
          </div>
        ))}
        {dropIndex === cards.length ? <DropMarker /> : null}
      </div>
    </section>
  );
}

function ColumnEditor({
  columns,
  onSave,
  onClose,
  newId,
}: {
  columns: Column[];
  onSave: (columns: Column[]) => Promise<void>;
  onClose: () => void;
  newId: () => Promise<string>;
}) {
  const [draft, setDraft] = useState(() =>
    columns.map((column) => ({ ...column, aliasText: column.aliases.join(", ") })),
  );
  const [pending, setPending] = useState(false);
  const update = (index: number, patch: Partial<(typeof draft)[number]>) => {
    setDraft((rows) => rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  };
  const move = (index: number, delta: number) => {
    setDraft((rows) => {
      const target = index + delta;
      if (target < 0 || target >= rows.length) return rows;
      const next = [...rows];
      const [row] = next.splice(index, 1);
      next.splice(target, 0, row!);
      return next;
    });
  };
  const add = async () => {
    const id = await newId();
    setDraft((rows) => [...rows, { id, title: "", aliases: [], aliasText: "" }]);
  };
  const save = async (event: FormEvent) => {
    event.preventDefault();
    setPending(true);
    try {
      await onSave(
        draft
          .filter((row) => row.title.trim() !== "")
          .map((row) => ({
            id: row.id,
            title: row.title.trim(),
            aliases: row.aliasText
              .split(",")
              .map((alias) => alias.trim())
              .filter((alias) => alias !== ""),
          })),
      );
      onClose();
    } finally {
      setPending(false);
    }
  };
  return (
    <form
      onSubmit={save}
      className="mb-3 rounded-lg border border-border bg-card p-3 text-sm"
    >
      <p className="mb-2 text-xs text-muted-foreground">
        Название колонки - это значение, которое пишется в строку «Статус» при
        переносе карточки. Карточка попадает в колонку, если статус начинается с
        названия или с одного из доп. вариантов (через запятую).
      </p>
      <div className="flex flex-col gap-2">
        {draft.map((row, index) => (
          <div key={row.id} className="flex items-center gap-2">
            <Input
              value={row.title}
              onChange={(event) => update(index, { title: event.target.value })}
              placeholder="Название (статус)"
              aria-label="Название колонки"
              className="h-8 w-56"
            />
            <Input
              value={row.aliasText}
              onChange={(event) => update(index, { aliasText: event.target.value })}
              placeholder="Доп. варианты статуса"
              aria-label="Доп. варианты статуса"
              className="h-8 flex-1"
            />
            <Button type="button" variant="ghost" size="icon" className="size-8"
              aria-label="Выше" onClick={() => move(index, -1)}>
              <Icon name="task-board.up" className="size-4" />
            </Button>
            <Button type="button" variant="ghost" size="icon" className="size-8"
              aria-label="Ниже" onClick={() => move(index, 1)}>
              <Icon name="task-board.down" className="size-4" />
            </Button>
            <Button type="button" variant="ghost" size="icon" className="size-8"
              aria-label="Удалить колонку"
              onClick={() => setDraft((rows) => rows.filter((_, i) => i !== index))}>
              <Icon name="task-board.trash" className="size-4" />
            </Button>
          </div>
        ))}
      </div>
      <div className="mt-3 flex items-center gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => void add()}>
          <Icon name="task-board.plus" className="size-4" />
          Колонка
        </Button>
        <span className="flex-1" />
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          Отмена
        </Button>
        <Button type="submit" size="sm" disabled={pending}>
          Сохранить
        </Button>
      </div>
    </form>
  );
}

function EmptyState({ children }: { children: ReactNode }) {
  return (
    <div
      role="status"
      className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground"
    >
      {children}
    </div>
  );
}

function BoardPage() {
  const { rpc, board, setBoard, error, setError, report, refetch } = useBoard();
  const navigate = useBbNavigate();
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState(false);
  const [draggingColumn, setDraggingColumn] = useState<string | null>(null);
  const [showArchive, setShowArchive] = useState(false);
  const [archiveOver, setArchiveOver] = useState(false);

  const columnById = useMemo(
    () =>
      new Map(
        [...(board?.columns ?? []), ...(board === null ? [] : [board.archive])].map(
          (column) => [column.id, column],
        ),
      ),
    [board],
  );

  const visibleCards = useMemo(() => {
    const cards = board?.cards ?? [];
    const q = normalize(query);
    if (q === "") return cards;
    return cards.filter((card) =>
      normalize(`${card.number} ${card.title} ${card.status} ${card.file}`).includes(q),
    );
  }, [board, query]);

  const lanes = useMemo(() => {
    const byColumn = new Map<string, Card[]>();
    for (const card of visibleCards) {
      const key = card.columnId ?? UNSORTED_ID;
      const list = byColumn.get(key) ?? [];
      list.push(card);
      byColumn.set(key, list);
    }
    return byColumn;
  }, [visibleCards]);

  const saveColumns = async (columns: Column[]) => {
    try {
      const result = await rpc.call("columns_set", { columns });
      setBoard((current) => (current === null ? current : { ...current, columns: result.columns }));
      refetch();
    } catch (cause) {
      report(cause);
      throw cause;
    }
  };

  const dropCard = (columnId: string, file: string, beforeIndex: number) => {
    if (board === null) return;
    const card = board.cards.find((candidate) => candidate.file === file);
    const column = columnById.get(columnId);
    if (card === undefined || column === undefined) return;
    // New order of the target column; indexes come from the filtered view,
    // so map them onto the full column list.
    // The card the dragged one lands before (skip the dragged card itself).
    const shown = lanes.get(columnId) ?? [];
    const anchor =
      shown.slice(beforeIndex).find((c) => c.file !== file)?.file ?? null;
    const full = board.cards.filter((c) => c.columnId === columnId && c.file !== file);
    const at = anchor === null ? full.length : full.findIndex((c) => c.file === anchor);
    const columnCards = [...full];
    const moved: Card = { ...card, columnId, status: card.columnId === columnId ? card.status : column.title };
    columnCards.splice(at < 0 ? full.length : at, 0, moved);
    const columnFiles = columnCards.map((c) => c.file);

    // Optimistic update.
    const order = new Map(columnFiles.map((f, i) => [f, i]));
    setBoard({
      ...board,
      cards: [
        ...columnCards,
        ...board.cards.filter((c) => !order.has(c.file)),
      ],
    });
    rpc
      .call("card_move", {
        file,
        columnId,
        columnFiles,
        expectedSha256: card.sha256,
      })
      .then(() => {
        setError(null);
        refetch();
      }, (cause) => {
        report(cause);
        refetch();
      });
  };

  const dropColumn = (targetId: string, sourceId: string) => {
    if (board === null || sourceId === targetId) return;
    const columns = [...board.columns];
    const from = columns.findIndex((c) => c.id === sourceId);
    const to = columns.findIndex((c) => c.id === targetId);
    if (from < 0 || to < 0) return;
    const [column] = columns.splice(from, 1);
    columns.splice(to, 0, column!);
    setBoard({ ...board, columns });
    void saveColumns(columns).catch(() => undefined);
  };

  const openCard = (card: Card) => {
    if (board?.hostId == null) return;
    navigate.experimental_openFilePreview({
      target: { kind: "host", hostId: board.hostId, path: `${board.tasksDir}/${card.file}` },
      location: null,
    });
  };

  const unsorted = lanes.get(UNSORTED_ID) ?? [];
  const archivedCount =
    board?.cards.filter((card) => card.columnId === ARCHIVE_ID).length ?? 0;

  // The toolbar "Архив" button: drop a card on it to archive the task.
  const archiveDropProps = {
    onDragOver: (event: DragEvent) => {
      if (!event.dataTransfer.types.includes(CARD_MIME)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      setArchiveOver(true);
    },
    onDragLeave: () => setArchiveOver(false),
    onDrop: (event: DragEvent) => {
      event.preventDefault();
      setArchiveOver(false);
      const file = event.dataTransfer.getData(CARD_MIME);
      if (file !== "") dropCard(ARCHIVE_ID, file, 0);
    },
  };

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-2 px-4 pb-2 pt-3">
        <Input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Поиск по номеру, названию, статусу"
          aria-label="Поиск"
          className="h-8 max-w-sm"
        />
        <span className="flex-1" />
        <Button variant="ghost" size="sm" onClick={refetch} aria-label="Обновить">
          <Icon name="task-board.refresh" className="size-4" />
        </Button>
        <Button
          variant="outline"
          size="sm"
          aria-pressed={showArchive}
          aria-label="Архив: перетащите сюда карточку, чтобы убрать задачу в архив; клик - показать архив"
          onClick={() => setShowArchive((value) => !value)}
          className={cn(archiveOver && "ring-2 ring-primary bg-state-hover")}
          {...archiveDropProps}
        >
          <Icon name="task-board.archive" className="size-4" />
          Архив
          <span className="text-xs text-muted-foreground">{archivedCount}</span>
        </Button>
        <Button
          variant="outline"
          size="sm"
          aria-pressed={editing}
          onClick={() => setEditing((value) => !value)}
        >
          <Icon name="task-board.board" className="size-4" />
          Колонки
        </Button>
      </div>
      <div className="shrink-0 px-4">
        {error === null ? null : (
          <p role="alert" className="mb-2 text-sm text-destructive">
            {error}
          </p>
        )}
        {editing && board !== null ? (
          <ColumnEditor
            columns={board.columns}
            onSave={saveColumns}
            onClose={() => setEditing(false)}
            newId={async () => (await rpc.call("column_new_id")).id}
          />
        ) : null}
      </div>
      {board === null ? (
        <div className="px-4">
          <EmptyState>Загрузка задач...</EmptyState>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 items-start gap-3 overflow-x-auto px-4 pb-4">
          {board.columns.map((column) => (
            <BoardColumn
              key={column.id}
              column={column}
              title={column.title}
              cards={lanes.get(column.id) ?? []}
              draggingFile={null}
              canDrop
              onDropCard={(file, index) => dropCard(column.id, file, index)}
              onDragColumn={(event) => {
                event.dataTransfer.setData(COLUMN_MIME, column.id);
                event.dataTransfer.effectAllowed = "move";
                setDraggingColumn(column.id);
              }}
              onDropColumn={(sourceId) => {
                setDraggingColumn(null);
                dropColumn(column.id, sourceId);
              }}
              onOpenCard={openCard}
              columnById={columnById}
            />
          ))}
          {unsorted.length === 0 ? null : (
            <BoardColumn
              column={null}
              title="Без колонки"
              cards={unsorted}
              draggingFile={null}
              canDrop={false}
              onDropCard={() => undefined}
              onDragColumn={null}
              onDropColumn={null}
              onOpenCard={openCard}
              columnById={columnById}
            />
          )}
          {showArchive && board !== null ? (
            <BoardColumn
              column={board.archive}
              title={`Архив (${board.archive.title})`}
              cards={lanes.get(ARCHIVE_ID) ?? []}
              draggingFile={null}
              canDrop
              onDropCard={(file, index) => dropCard(ARCHIVE_ID, file, index)}
              onDragColumn={null}
              onDropColumn={null}
              onOpenCard={openCard}
              columnById={columnById}
            />
          ) : null}
          {draggingColumn === null ? null : <span className="sr-only">Перенос колонки</span>}
        </div>
      )}
    </div>
  );
}

export default definePluginApp((app) => {
  for (const [name, component] of Object.entries(ICONS)) app.experimental_icons.register({ name, component });
  app.slots.navPanel({
    id: "board",
    title: "Задачи",
    icon: "task-board.board",
    path: "board",
    component: BoardPage,
  });
  app.slots.navPanel({
    id: "report",
    title: "Отчёт за день",
    icon: "task-board.report",
    path: "report",
    component: ReportPage,
  });
  app.composer.customize({
    id: "task-mention",
    experimental_popups: [{ id: TASK_PICKER_POPUP, label: "Упомянуть задачу", component: TaskPicker }],
    plusMenu: [
      {
        id: "task",
        label: "Упомянуть задачу",
        icon: "task-board.task",
        description: "Поиск по номеру, названию и ссылке на задачу",
        run: ({ composer }) => {
          composer.experimental_openPopup(TASK_PICKER_POPUP);
        },
      },
    ],
  });
});
