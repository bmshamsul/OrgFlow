import {
  projectsPeople,
  tasksAssignable,
  tasksUpdate,
  taskListsAddTask,
  taskListsList,
} from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link } from "react-router";

import { call } from "../api";
import { formatDate } from "../format";
import { t } from "../strings";
import { as, TASK_STATUSES, type Person, type Task, type TaskList } from "../workData";
import { Combobox } from "./Combobox";
import { Checkbox } from "./ui";
import { PriorityLabel, WorkStatus } from "./WorkBits";

export function useAssignable(enabled = true, q = "") {
  return useQuery({
    enabled,
    queryKey: ["tasks", "assignable", q],
    queryFn: () =>
      call(tasksAssignable({ query: { q: q || undefined } })).then((r) => as<Person[]>(r)),
  });
}

export function useTaskLists(enabled = true) {
  return useQuery({
    enabled,
    queryKey: ["tasks", "lists"],
    queryFn: () => call(taskListsList()).then((r) => as<TaskList[]>(r)),
  });
}

/** Ticks a task done or open from a list row. */
export function useSetStatus() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) =>
      call(tasksUpdate({ path: { task_id: id }, body: { status } })),
    // A task of a project moves the project's board and progress too.
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ["tasks"] }),
        queryClient.invalidateQueries({ queryKey: ["projects"] }),
      ]),
  });
}

export function useAddToList() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ listId, taskId }: { listId: string; taskId: string }) =>
      call(taskListsAddTask({ path: { list_id: listId }, body: { task_id: taskId } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["tasks"] }),
  });
}

export function dueText(task: Task): string {
  if (!task.due_on) return "";
  return task.due_time ? `${formatDate(task.due_on)} ${task.due_time}` : formatDate(task.due_on);
}

/** One task as a list row: tick, title (link), due date, priority and assignee. */
export function TaskRow({ task, showAssignee = true }: { task: Task; showAssignee?: boolean }) {
  const set = useSetStatus();
  const done = task.status === "done";
  return (
    <li className={`task-row${done ? " task-done" : ""}`}>
      <Checkbox
        label={t(done ? "tskReopen" : "tskMarkDone", { title: task.title })}
        checked={done}
        disabled={!task.can_progress || task.status === "cancelled" || set.isPending}
        onChange={(e) => set.mutate({ id: task.id, status: e.target.checked ? "done" : "todo" })}
      />
      <div className="task-main">
        <Link to={`/tasks/${task.id}`} className="task-title">
          {task.title}
        </Link>
        <span className="task-meta">
          {task.due_on ? (
            <span className={task.is_overdue ? "overdue" : undefined}>
              {task.is_overdue ? `${t("tskOverdue")}: ` : ""}
              {dueText(task)}
            </span>
          ) : null}
          {showAssignee && task.assignee ? <span>{task.assignee.full_name}</span> : null}
          {task.context ? <span className="chip chip-quiet">{task.context.label}</span> : null}
          {task.checklist_total ? (
            <span>
              {t("tskChecklistCount", { done: task.checklist_done, total: task.checklist_total })}
            </span>
          ) : null}
        </span>
      </div>
      <PriorityLabel priority={task.priority} />
      <WorkStatus status={task.status} />
    </li>
  );
}

export function PersonCombo({
  label,
  value,
  onChange,
  people,
  clearable = true,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (id: string) => void;
  people: Person[];
  clearable?: boolean;
  placeholder?: string;
}) {
  return (
    <Combobox
      label={label}
      options={people.map((p) => ({
        value: p.id,
        label: p.employee_code ? `${p.full_name} (${p.employee_code})` : p.full_name,
      }))}
      value={value}
      onChange={onChange}
      clearable={clearable}
      placeholder={placeholder ?? t("choose")}
    />
  );
}

export const statusOptions = () =>
  TASK_STATUSES.map((s) => ({ value: s, label: t(`workStatus.${s}`) }));

/**
 * A person chosen by searching the server (the lists behind it stop at 30 names, so a long
 * directory cannot be scrolled). ``known`` names people already chosen so their label shows
 * before anything is typed. ``onPicked`` receives the whole person (watchers are added by it).
 */
export function PersonSearch({
  label,
  value,
  onChange,
  onPicked,
  source,
  enabled = true,
  known = [],
  exclude,
  clearable = true,
  placeholder,
}: {
  label: string;
  value: string;
  onChange?: (id: string) => void;
  onPicked?: (person: Person) => void;
  source: "assignable" | "projects";
  enabled?: boolean;
  known?: Person[];
  exclude?: Set<string>;
  clearable?: boolean;
  placeholder?: string;
}) {
  const [typed, setTyped] = useState("");
  const [q, setQ] = useState("");
  const [seen, setSeen] = useState<Map<string, Person>>(new Map());
  useEffect(() => {
    const timer = setTimeout(() => setQ(typed.trim()), 250);
    return () => clearTimeout(timer);
  }, [typed]);
  const found = useQuery({
    enabled,
    queryKey: [source === "projects" ? "projects" : "tasks", "people-search", q],
    queryFn: () =>
      source === "projects"
        ? call(projectsPeople({ query: { q: q || undefined } })).then((r) => as<Person[]>(r))
        : call(tasksAssignable({ query: { q: q || undefined } })).then((r) => as<Person[]>(r)),
  });
  const rows = (found.data ?? []).filter((p) => !exclude?.has(p.id));
  const byId = new Map<string, Person>([...known, ...seen.values()].map((p) => [p.id, p]));
  const option = (p: Person) => ({
    value: p.id,
    label: p.employee_code ? `${p.full_name} (${p.employee_code})` : p.full_name,
  });
  const current = byId.get(value);
  return (
    <Combobox
      label={label}
      options={rows.map(option)}
      value={value}
      selected={current ? option(current) : null}
      loading={found.isFetching}
      clearable={clearable}
      placeholder={placeholder ?? t("choose")}
      onQueryChange={setTyped}
      onChange={(id) => {
        const person = rows.find((p) => p.id === id);
        if (person) setSeen((all) => new Map(all).set(person.id, person));
        onChange?.(id);
        if (person) onPicked?.(person);
      }}
    />
  );
}
