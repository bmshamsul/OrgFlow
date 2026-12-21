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
/** Most tasks the board loads; a note says so when more match the filters. */
export const BOARD_CAP = 500;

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

export type BoardData = { tasks: Task[]; count: number };

/** Reads every page (100 a page) up to the cap, for the board. */
export async function loadAll(
  fetchPage: (page: number, size: number) => Promise<{ results: Task[]; count: number }>,
): Promise<BoardData> {
  const size = 100;
  const tasks: Task[] = [];
  let count = 0;
  for (let page = 1; tasks.length < BOARD_CAP; page += 1) {
    const got = await fetchPage(page, size);
    count = got.count;
    tasks.push(...got.results);
    if (got.results.length < size || tasks.length >= count) break;
  }
  return { tasks: tasks.slice(0, BOARD_CAP), count };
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
}: {
  queryKey: QueryKey;
  data: BoardData;
  showCancelled: boolean;
}) {
  const queryClient = useQueryClient();
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [phone, setPhone] = useState<string>("todo");
  const statuses = showCancelled ? [...BOARD_STATUSES, "cancelled"] : [...BOARD_STATUSES];
  const move = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) =>
      call(tasksUpdate({ path: { task_id: id }, body: { status } })),
    onMutate: async ({ id, status }) => {
      await queryClient.cancelQueries({ queryKey });
      const before = queryClient.getQueryData<BoardData>(queryKey);
      if (before)
        queryClient.setQueryData<BoardData>(queryKey, {
          ...before,
          tasks: before.tasks.map((task) => (task.id === id ? { ...task, status } : task)),
        });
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
    const task = data.tasks.find((candidate) => candidate.id === id);
    if (task) request(task, status);
  };
  return (
    <div className="tboard-wrap">
      <ErrorBanner error={move.error instanceof ApiError ? move.error : null} />
      <div className="tboard-switch" role="group" aria-label={t("tskBoardStatus")}>
        {statuses.map((status) => (
          <button
            key={status}
            type="button"
            className="tboard-switch-button"
            aria-pressed={phone === status}
            onClick={() => setPhone(status)}
          >
            {label(status)} ({data.tasks.filter((task) => task.status === status).length})
          </button>
        ))}
      </div>
      <div className="tboard" role="group" aria-label={t("tskLayoutBoard")}>
        {statuses.map((status) => {
          const cards = data.tasks.filter((task) => task.status === status);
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
                {label(status)} <span className="tboard-count">{cards.length}</span>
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
            </section>
          );
        })}
      </div>
      {data.count > data.tasks.length ? (
        <p className="muted" role="note">
          {t("tskBoardCapped", { shown: data.tasks.length, total: data.count })}
        </p>
      ) : null}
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
