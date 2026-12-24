import { tasksUpdate } from "@orgflow/api-client";
import { useMutation, useQueryClient, type QueryKey } from "@tanstack/react-query";
import { ArrowRightLeft } from "lucide-react";
import { useCallback, useState, type DragEvent } from "react";
import { Link, useSearchParams } from "react-router";

import { ApiError, call } from "../api";
import { useSession } from "../session";
import { t, type MessageKey } from "../strings";
import type { Task } from "../workData";
import { Avatar } from "./Avatar";
import { Menu, MenuItem } from "./Menu";
import { dueText } from "./TaskBits";
import { ErrorBanner, Segmented } from "./ui";
import { PriorityLabel } from "./WorkBits";

export type LayoutMode = "list" | "board";
const MODE_KEY = "orgflow.tasks.view.";
export const BOARD_STATUSES = ["todo", "in_progress", "blocked", "done"] as const;

function stored(userId: string | undefined): LayoutMode {
  if (!userId) return "list";
  try {
    return window.localStorage.getItem(MODE_KEY + userId) === "board" ? "board" : "list";
  } catch {
    return "list";
  }
}

/** List or board: the URL (?view=board) decides, else what this person chose last. */
export function useLayoutMode(): [LayoutMode, (mode: LayoutMode) => void] {
  const { me } = useSession();
  const userId = me?.user.id;
  const [params, setParams] = useSearchParams();
  const asked = params.get("view");
  const mode: LayoutMode = asked === "board" || asked === "list" ? asked : stored(userId);
  const set = useCallback(
    (next: LayoutMode) => {
      try {
        if (userId) window.localStorage.setItem(MODE_KEY + userId, next);
      } catch {
        // storage may be blocked; the URL still keeps the choice
      }
      setParams(
        (old) => {
          const copy = new URLSearchParams(old);
          if (next === "board") copy.set("view", "board");
          else copy.delete("view");
          return copy;
        },
        { replace: true },
      );
    },
    [setParams, userId],
  );
  return [mode, set];
}

export function LayoutSwitch({
  mode,
  onChange,
}: {
  mode: LayoutMode;
  onChange: (mode: LayoutMode) => void;
}) {
  return (
    <Segmented
      label={t("tskLayout")}
      name="task-layout"
      value={mode}
      onChange={(value) => onChange(value as LayoutMode)}
      options={[
        { value: "list", label: t("tskLayoutList") },
        { value: "board", label: t("tskLayoutBoard") },
      ]}
    />
  );
}

export const BOARD_PAGE = 50;

export type BoardColumn = { tasks: Task[]; count: number; page: number };
export type BoardData = { columns: Record<string, BoardColumn> };
export type FetchColumn = (
  status: string,
  page: number,
  size: number,
) => Promise<{ results: Task[]; count: number }>;

/** First page (50 cards) of every column; the header counts come from the server's totals. */
export async function loadColumns(
  statuses: readonly string[],
  fetchColumn: FetchColumn,
): Promise<BoardData> {
  const got = await Promise.all(
    statuses.map(async (status) => {
      const { results, count } = await fetchColumn(status, 1, BOARD_PAGE);
      return [
        status,
        { tasks: results.filter((t) => t.status === status), count, page: 1 },
      ] as const;
    }),
  );
  return { columns: Object.fromEntries(got) };
}

export const boardTotal = (data: BoardData): number =>
  Object.values(data.columns).reduce((sum, column) => sum + column.count, 0);

/** The board after one card changed column: counts follow the card. */
function moved(data: BoardData, id: string, status: string): BoardData {
  let task: Task | undefined;
  const columns: Record<string, BoardColumn> = {};
  for (const [key, column] of Object.entries(data.columns)) {
    const found = column.tasks.find((candidate) => candidate.id === id);
    if (found) {
      task = found;
      columns[key] = {
        ...column,
        tasks: column.tasks.filter((candidate) => candidate.id !== id),
        count: Math.max(0, column.count - 1),
      };
    } else columns[key] = column;
  }
  const target = columns[status];
  if (!task || !target) return data;
  columns[status] = {
    ...target,
    tasks: [{ ...task, status }, ...target.tasks],
    count: target.count + 1,
  };
  return { columns };
}

const label = (status: string) => t(`workStatus.${status}` as MessageKey);

/**
 * Tasks as columns by status. A card moves by dragging or with its "Move to" menu; the change is
 * shown at once and put back when the server refuses it (same rule as the task page: only a
 * person who may progress the task, and only the transitions the server allows).
 */
export function TaskBoard({
  queryKey,
  data,
  showCancelled,
  fetchColumn,
}: {
  queryKey: QueryKey;
  data: BoardData;
  showCancelled: boolean;
  fetchColumn: FetchColumn;
}) {
  const queryClient = useQueryClient();
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [phone, setPhone] = useState<string>("todo");
  const [loadingMore, setLoadingMore] = useState<string | null>(null);
  const [moreError, setMoreError] = useState<ApiError | null>(null);
  const statuses = showCancelled ? [...BOARD_STATUSES, "cancelled"] : [...BOARD_STATUSES];
  const move = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) =>
      call(tasksUpdate({ path: { task_id: id }, body: { status } })),
    onMutate: async ({ id, status }) => {
      await queryClient.cancelQueries({ queryKey });
      const before = queryClient.getQueryData<BoardData>(queryKey);
      if (before) queryClient.setQueryData<BoardData>(queryKey, moved(before, id, status));
      return { before };
    },
    onError: (_error, _vars, context) => {
      if (context?.before) queryClient.setQueryData(queryKey, context.before);
    },
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ["tasks"] }),
        queryClient.invalidateQueries({ queryKey: ["projects"] }),
      ]),
  });
  const request = (task: Task, status: string) => {
    if (!task.can_progress || task.status === status) return;
    move.mutate({ id: task.id, status });
  };
  const onDrop = (event: DragEvent, status: string) => {
    event.preventDefault();
    const id = event.dataTransfer.getData("text/plain") || dragging;
    setDragging(null);
    setOver(null);
    const task = Object.values(data.columns)
      .flatMap((column) => column.tasks)
      .find((candidate) => candidate.id === id);
    if (task) request(task, status);
  };
  const loadMore = async (status: string) => {
    const column = data.columns[status];
    if (!column || loadingMore) return;
    setLoadingMore(status);
    setMoreError(null);
    try {
      const next = await fetchColumn(status, column.page + 1, BOARD_PAGE);
      queryClient.setQueryData<BoardData>(queryKey, (old) => {
        if (!old) return old;
        const have = old.columns[status] ?? { tasks: [], count: 0, page: 0 };
        const known = new Set(have.tasks.map((task) => task.id));
        const added = next.results.filter((task) => task.status === status && !known.has(task.id));
        return {
          columns: {
            ...old.columns,
            [status]: {
              tasks: [...have.tasks, ...added],
              count: next.count,
              page: column.page + 1,
            },
          },
        };
      });
    } catch (error) {
      if (error instanceof ApiError) setMoreError(error);
    } finally {
      setLoadingMore(null);
    }
  };
  return (
    <div className="tboard-wrap">
      <ErrorBanner error={move.error instanceof ApiError ? move.error : moreError} />
      <div className="tboard-switch" role="group" aria-label={t("tskBoardStatus")}>
        {statuses.map((status) => (
          <button
            key={status}
            type="button"
            className="tboard-switch-button"
            aria-pressed={phone === status}
            onClick={() => setPhone(status)}
          >
            {label(status)} ({data.columns[status]?.count ?? 0})
          </button>
        ))}
      </div>
      <div className="tboard" role="group" aria-label={t("tskLayoutBoard")}>
        {statuses.map((status) => {
          const column = data.columns[status];
          const cards = column?.tasks ?? [];
          const left = (column?.count ?? 0) - cards.length;
          return (
            <section
              key={status}
              className={`tboard-column${phone === status ? " is-current" : ""}${
                over === status ? " is-over" : ""
              }`}
              aria-labelledby={`tboard-h-${status}`}
              data-status={status}
              onDragOver={(event) => {
                if (!dragging) return;
                event.preventDefault();
                setOver(status);
              }}
              onDragLeave={() => setOver((now) => (now === status ? null : now))}
              onDrop={(event) => onDrop(event, status)}
            >
              <h3 id={`tboard-h-${status}`} className="tboard-heading">
                {label(status)} <span className="tboard-count">{column?.count ?? 0}</span>
              </h3>
              <ul className="tboard-cards">
                {cards.map((task) => (
                  <Card
                    key={task.id}
                    task={task}
                    statuses={statuses}
                    onMove={(to) => request(task, to)}
                    onDragStart={(event) => {
                      event.dataTransfer.setData("text/plain", task.id);
                      event.dataTransfer.effectAllowed = "move";
                      setDragging(task.id);
                    }}
                    onDragEnd={() => {
                      setDragging(null);
                      setOver(null);
                    }}
                  />
                ))}
                {cards.length === 0 ? <li className="tboard-empty">{t("tskBoardEmpty")}</li> : null}
              </ul>
              {left > 0 ? (
                <button
                  type="button"
                  className="tboard-more"
                  disabled={loadingMore !== null}
                  onClick={() => void loadMore(status)}
                >
                  {loadingMore === status
                    ? t("loading")
                    : t("tskBoardMore", { label: label(status), left })}
                </button>
              ) : null}
            </section>
          );
        })}
      </div>
    </div>
  );
}

function Card({
  task,
  statuses,
  onMove,
  onDragStart,
  onDragEnd,
}: {
  task: Task;
  statuses: string[];
  onMove: (status: string) => void;
  onDragStart: (event: DragEvent) => void;
  onDragEnd: () => void;
}) {
  return (
    <li
      className="tboard-card"
      draggable={task.can_progress}
      onDragStart={task.can_progress ? onDragStart : undefined}
      onDragEnd={onDragEnd}
    >
      <div className="tboard-card-head">
        <Link to={`/tasks/${task.id}`} className="task-title">
          {task.title}
        </Link>
        {task.can_progress ? (
          <Menu
            label={t("tskMoveTitle", { title: task.title })}
            trigger={<ArrowRightLeft size={16} aria-hidden="true" />}
            header={<span className="muted">{t("tskMoveTo")}</span>}
          >
            {statuses
              .filter((status) => status !== task.status)
              .map((status) => (
                <MenuItem key={status} onSelect={() => onMove(status)}>
                  {label(status)}
                </MenuItem>
              ))}
          </Menu>
        ) : null}
      </div>
      <div className="tboard-card-meta">
        <PriorityLabel priority={task.priority} />
        {task.due_on ? (
          <span className={task.is_overdue ? "overdue" : "muted"}>
            {task.is_overdue ? `${t("tskOverdue")}: ` : ""}
            {dueText(task)}
          </span>
        ) : null}
        {task.context ? <span className="chip chip-quiet">{task.context.label}</span> : null}
      </div>
      {task.assignee ? (
        <div className="tboard-card-person">
          <Avatar name={task.assignee.full_name} seed={task.assignee.id} size={24} />
          <span>{task.assignee.full_name}</span>
        </div>
      ) : null}
    </li>
  );
}
