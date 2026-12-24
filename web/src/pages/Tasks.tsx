import { useQueryPage, useQuerySearch } from "../queryState";
import {
  taskListsAddTask,
  taskListsCreate,
  taskListsDelete,
  taskListsRemoveTask,
  taskListsRename,
  tasksAttach,
  tasksComment,
  tasksCreate,
  tasksDelete,
  tasksGet,
  tasksMyList,
  tasksUpdate,
} from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ListChecks, Plus, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { useNavigate, useParams } from "react-router";

import { call } from "../api";
import { ConfirmDialog } from "../components/Dialog";
import { FileChooser } from "../components/DynamicField";
import { TextArea } from "../components/LeaveBits";
import { RichTextEditor } from "../components/RichTextEditor";
import {
  PersonSearch,
  TaskRow,
  statusOptions,
  useAddToList,
  useAssignable,
  useTaskLists,
} from "../components/TaskBits";
import {
  BOARD_STATUSES,
  LayoutSwitch,
  TaskBoard,
  loadColumns,
  useLayoutMode,
} from "../components/TaskBoard";
import { useToast } from "../components/Toast";
import {
  Button,
  Checkbox,
  EmptyState,
  ErrorBanner,
  Loading,
  Page,
  Pager,
  SearchField,
  SectionCard,
  SelectField,
  Segmented,
  TextField,
  fieldError,
} from "../components/ui";
import { AttachmentList, PriorityLabel, WorkStatus } from "../components/WorkBits";
import { formatDateTime } from "../format";
import { can } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";
import { PRIORITIES, as, useOn, type Page as PageOf, type Person, type Task } from "../workData";
import { NotFound } from "./Status";
import { FormProblem, useFormGuard } from "../components/formFocus";

const VIEWS = ["today", "upcoming", "overdue", "all", "assigned_by_me", "watching"] as const;
const PAGE_SIZE = 25;

/** My tasks: today, upcoming, overdue, everything, assigned by me, watching, and my own lists. */
export function MyTasks() {
  const formGuard = useFormGuard();
  const on = useOn("tasks", "tasks");
  const lists = useOn("tasks", "personal-lists");
  const { me } = useSession();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [mode, setMode] = useLayoutMode();
  // The board shows all your tasks; the list starts on today.
  const [view, setView] = useState<string>(() => (mode === "board" ? "all" : "today"));
  const [listId, setListId] = useState("");
  const [q, setQ] = useQuerySearch("q");
  const [page, setPage] = useQueryPage();
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const [newList, setNewList] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [removeList, setRemoveList] = useState(false);
  const myLists = useTaskLists(on && lists);
  const effective = listId ? "list" : view;
  const fetchColumn = (status: string, pageNo: number, size: number) =>
    call(
      tasksMyList({
        query: {
          view: effective,
          list: listId || undefined,
          q: q || undefined,
          status,
          page: pageNo,
          page_size: size,
        },
      }),
    ).then((r) => as<PageOf<Task>>(r));
  const boardKey = ["tasks", "mine", "board", { effective, listId, q }];
  const board = useQuery({
    enabled: on && mode === "board",
    queryKey: boardKey,
    queryFn: () => loadColumns(BOARD_STATUSES, fetchColumn),
    retry: false,
  });
  const tasks = useQuery({
    enabled: on && mode === "list",
    queryKey: ["tasks", "mine", { effective, listId, q, page }],
    queryFn: () =>
      call(
        tasksMyList({
          query: {
            view: effective,
            list: listId || undefined,
            q: q || undefined,
            page,
            page_size: PAGE_SIZE,
          },
        }),
      ).then((r) => as<PageOf<Task>>(r)),
    retry: false,
  });
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ["tasks"] }),
      queryClient.invalidateQueries({ queryKey: ["projects"] }),
    ]);
  const add = useMutation({
    mutationFn: async () => {
      const made = as<Task>(await call(tasksCreate({ body: { title, due_on: due || null } })));
      if (listId)
        await call(taskListsAddTask({ path: { list_id: listId }, body: { task_id: made.id } }));
      return made;
    },
    onSuccess: () => {
      setTitle("");
      setDue("");
      void refresh();
    },
  });
  const createList = useMutation({
    mutationFn: () => call(taskListsCreate({ body: { name: newList } })),
    onSuccess: (made) => {
      setNewList("");
      setListId(as<{ id: string }>(made).id);
      void refresh();
    },
  });
  const rename = useMutation({
    mutationFn: (name: string) =>
      call(taskListsRename({ path: { list_id: listId }, body: { name } })),
    onSuccess: () => {
      setRenaming(null);
      toast(t("tskListSaved"));
      void refresh();
    },
  });
  const dropList = useMutation({
    mutationFn: () => call(taskListsDelete({ path: { list_id: listId } })),
    onSuccess: () => {
      setRemoveList(false);
      setListId("");
      toast(t("tskListDeleted"));
      void refresh();
    },
  });
  const takeOut = useMutation({
    mutationFn: (taskId: string) =>
      call(taskListsRemoveTask({ path: { list_id: listId, task_id: taskId } })),
    onSuccess: () => void refresh(),
  });
  if (!on || !can(me, "tasks.task.create")) return <NotFound />;
  const rows = tasks.data?.results ?? [];
  const current = (myLists.data ?? []).find((l) => l.id === listId);
  return (
    <Page title={t("tskMine")} description={t("tskMineDescription")}>
      <SectionCard>
        <form
          className="task-quick"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            if (!formGuard.check([[!!title.trim(), t("needTitle")]])) return;
            if (title.trim()) add.mutate();
          }}
        >
          <TextField
            label={t("tskQuickAdd")}
            value={title}
            maxLength={200}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={t("tskQuickAddPlaceholder")}
          />
          <TextField
            label={t("tskDue")}
            type="date"
            value={due}
            onChange={(e) => setDue(e.target.value)}
          />
          <FormProblem problem={formGuard.problem} />
          <Button kind="primary" icon={Plus} type="submit" busy={add.isPending}>
            {t("tskAdd")}
          </Button>
        </form>
        <ErrorBanner error={add.error} />
      </SectionCard>
      <SectionCard>
        <div
          className="toolbar toolbar-fields task-filters"
          role="group"
          aria-label={t("tskFilters")}
        >
          <Segmented
            label={t("tskViews")}
            name="task-view"
            value={listId ? "" : view}
            onChange={(value) => {
              setView(value);
              setListId("");
              setPage(1);
            }}
            options={VIEWS.map((v) => ({ value: v, label: t(`tskView.${v}`) }))}
          />
          <SearchField
            label={t("tskSearch")}
            value={q}
            placeholder={t("tskSearch")}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
            }}
          />
          <Button
            kind="ghost"
            disabled={view === "today" && !listId && !q}
            onClick={() => {
              setView("today");
              setListId("");
              setQ("");
              setPage(1);
            }}
          >
            {t("tskClearFilters")}
          </Button>
          <LayoutSwitch
            mode={mode}
            onChange={(next) => {
              setMode(next);
              // Switching to the board shows everything unless a narrower view was chosen.
              if (next === "board" && view === "today" && !listId) setView("all");
            }}
          />
        </div>
        {lists ? (
          <div className="task-filters-lists">
            <h3 className="task-lists-title">{t("tskLists")}</h3>
            <ul className="task-lists task-lists-row">
              {(myLists.data ?? []).map((l) => (
                <li key={l.id}>
                  <button
                    type="button"
                    className="link-button"
                    aria-current={listId === l.id ? "true" : undefined}
                    onClick={() => {
                      setListId(l.id);
                      setPage(1);
                    }}
                  >
                    {l.name} ({l.count})
                  </button>
                </li>
              ))}
            </ul>
            <form
              className="task-new-list"
              onSubmit={(e) => {
                e.preventDefault();
                if (newList.trim()) createList.mutate();
              }}
            >
              <TextField
                label={t("tskNewList")}
                value={newList}
                maxLength={100}
                onChange={(e) => setNewList(e.target.value)}
                error={fieldError(createList.error, "name")}
              />
              <Button type="submit" icon={Plus} busy={createList.isPending}>
                {t("tskAddList")}
              </Button>
            </form>
          </div>
        ) : null}
      </SectionCard>
      <SectionCard
        title={current ? current.name : t(`tskView.${view}` as "tskView.today")}
        actions={
          current ? (
            <>
              <Button onClick={() => setRenaming(current.name)}>{t("tskRenameList")}</Button>
              <Button kind="danger" onClick={() => setRemoveList(true)}>
                {t("tskDeleteList")}
              </Button>
            </>
          ) : null
        }
      >
        <ErrorBanner error={mode === "board" ? board.error : tasks.error} />
        {mode === "board" ? (
          board.isPending || !board.data ? (
            <Loading />
          ) : (
            // The board always shows its columns, also when they are empty.
            <TaskBoard
              queryKey={boardKey}
              data={board.data}
              showCancelled={false}
              fetchColumn={fetchColumn}
            />
          )
        ) : tasks.isPending ? (
          <Loading />
        ) : rows.length === 0 ? (
          <EmptyState icon={ListChecks} title={t("tskNone")} body={t("tskNoneBody")} />
        ) : (
          <ul className="task-list" aria-label={t("tskMine")}>
            {rows.map((task) => (
              <div key={task.id} className="task-list-item">
                <TaskRow task={task} />
                {current ? (
                  <Button kind="ghost" onClick={() => takeOut.mutate(task.id)}>
                    {t("tskTakeOut")}
                    <span className="sr-only"> {task.title}</span>
                  </Button>
                ) : null}
              </div>
            ))}
          </ul>
        )}
        {mode === "list" ? (
          <Pager page={page} pageSize={PAGE_SIZE} count={tasks.data?.count ?? 0} onPage={setPage} />
        ) : null}
      </SectionCard>
      <ConfirmDialog
        open={renaming !== null}
        title={t("tskRenameList")}
        confirmLabel={t("save")}
        busy={rename.isPending}
        error={<ErrorBanner error={rename.error} />}
        onConfirm={() => rename.mutate(renaming ?? "")}
        onCancel={() => setRenaming(null)}
      >
        <TextField
          label={t("tskNewList")}
          value={renaming ?? ""}
          maxLength={100}
          onChange={(e) => setRenaming(e.target.value)}
        />
      </ConfirmDialog>
      <ConfirmDialog
        open={removeList}
        title={t("tskDeleteList")}
        body={t("tskDeleteListBody")}
        confirmLabel={t("delete")}
        danger
        busy={dropList.isPending}
        onConfirm={() => dropList.mutate()}
        onCancel={() => setRemoveList(false)}
      />
    </Page>
  );
}

type Edit = {
  title: string;
  description: string;
  assignee: string;
  dueOn: string;
  dueTime: string;
  priority: string;
  status: string;
  watchers: string[];
  checklist: { id?: string; text: string; done: boolean }[];
};

const fromTask = (task: Task): Edit => ({
  title: task.title,
  description: task.description ?? "",
  assignee: task.assignee?.id ?? "",
  dueOn: task.due_on ?? "",
  dueTime: task.due_time ?? "",
  priority: task.priority,
  status: task.status,
  watchers: (task.watchers ?? []).map((w) => w.id),
  checklist: (task.checklist ?? []).map((c) => ({ ...c })),
});

/** One task: details, checklist, comments and files. */
export function TaskPage() {
  const { id = "" } = useParams();
  const on = useOn("tasks", "tasks");
  const lists = useOn("tasks", "personal-lists");
  const { me } = useSession();
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();
  const detail = useQuery({
    enabled: on,
    queryKey: ["tasks", "one", id],
    queryFn: () => call(tasksGet({ path: { task_id: id } })).then((r) => as<Task>(r)),
    retry: false,
  });
  const people = useAssignable(on && can(me, "tasks.task.create"));
  const myLists = useTaskLists(on && lists);
  const addToList = useAddToList();
  const [edit, setEdit] = useState<Edit | null>(null);
  const [comment, setComment] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [newItem, setNewItem] = useState("");
  const [picked, setPicked] = useState<Person[]>([]);
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ["tasks"] }),
      queryClient.invalidateQueries({ queryKey: ["projects"] }),
    ]);
  const task = detail.data;
  const form = edit ?? (task ? fromTask(task) : null);
  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      call(tasksUpdate({ path: { task_id: id }, body })),
    onSuccess: () => {
      toast(t("tskSaved"));
      setEdit(null);
      void refresh();
    },
  });
  const post = useMutation({
    mutationFn: () => call(tasksComment({ path: { task_id: id }, body: { body: comment } })),
    onSuccess: () => {
      setComment("");
      void refresh();
    },
  });
  const attach = useMutation({
    mutationFn: (fileId: string) =>
      call(tasksAttach({ path: { task_id: id }, body: { file_id: fileId } })),
    onSuccess: () => void refresh(),
  });
  const remove = useMutation({
    mutationFn: () => call(tasksDelete({ path: { task_id: id } })),
    onSuccess: () => {
      toast(t("tskDeleted"));
      navigate("/tasks");
      void refresh();
    },
  });
  if (!on) return <NotFound />;
  if (detail.isPending) return <Loading />;
  if (detail.error || !task || !form) return <NotFound />;
  const editable = task.can_edit;
  const set = (patch: Partial<Edit>) => setEdit({ ...form, ...patch });
  const known = new Map<string, Person>(
    [
      ...(people.data ?? []),
      ...picked,
      ...(task.watchers ?? []),
      ...(task.assignee ? [task.assignee] : []),
    ].map((p) => [p.id, p]),
  );
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate(
      editable
        ? {
            title: form.title,
            description: form.description,
            assignee_id: form.assignee || null,
            due_on: form.dueOn || null,
            due_time: form.dueTime || null,
            priority: form.priority,
            status: form.status,
            watcher_ids: form.watchers,
            checklist: form.checklist,
          }
        : { status: form.status, checklist: form.checklist },
    );
  };
  return (
    <Page
      title={task.title}
      back={{ to: "/tasks", label: t("tskBack") }}
      actions={
        editable ? (
          <Button kind="danger" icon={Trash2} onClick={() => setConfirmDelete(true)}>
            {t("delete")}
          </Button>
        ) : null
      }
    >
      <SectionCard>
        <p className="task-badges">
          <WorkStatus status={task.status} /> <PriorityLabel priority={task.priority} />
          {task.context ? <span className="chip chip-quiet">{task.context.label}</span> : null}
        </p>
        <form className="stack" onSubmit={submit} noValidate>
          <TextField
            label={t("tskTitle")}
            value={form.title}
            disabled={!editable}
            maxLength={200}
            onChange={(e) => set({ title: e.target.value })}
            error={fieldError(save.error, "title")}
          />
          <RichTextEditor
            label={t("tskDescription")}
            value={form.description}
            disabled={!editable}
            maxLength={4000}
            onChange={(description) => set({ description })}
          />
          <div className="field-row">
            <SelectField
              label={t("tskStatus")}
              value={form.status}
              disabled={!task.can_progress}
              onChange={(e) => set({ status: e.target.value })}
              options={statusOptions()}
            />
            <SelectField
              label={t("tskPriority")}
              value={form.priority}
              disabled={!editable}
              onChange={(e) => set({ priority: e.target.value })}
              options={PRIORITIES.map((p) => ({ value: p, label: t(`priority.${p}`) }))}
            />
          </div>
          <div className="field-row">
            <TextField
              label={t("tskDue")}
              type="date"
              value={form.dueOn}
              disabled={!editable}
              onChange={(e) => set({ dueOn: e.target.value })}
              error={fieldError(save.error, "due_on")}
            />
            <TextField
              label={t("tskDueTime")}
              type="time"
              value={form.dueTime}
              disabled={!editable}
              onChange={(e) => set({ dueTime: e.target.value })}
              error={fieldError(save.error, "due_time")}
            />
          </div>
          {editable ? (
            <>
              <PersonSearch
                label={t("tskAssignee")}
                value={form.assignee}
                source="assignable"
                known={[...known.values()]}
                onChange={(value) => set({ assignee: value })}
              />
              {fieldError(save.error, "assignee_id") ? (
                <p className="field-error">{fieldError(save.error, "assignee_id")}</p>
              ) : null}
              <fieldset className="field">
                <legend>{t("tskWatchers")}</legend>
                {form.watchers.map((id) => (
                  <Checkbox
                    key={id}
                    label={known.get(id)?.full_name ?? id}
                    checked
                    onChange={() => set({ watchers: form.watchers.filter((w) => w !== id) })}
                  />
                ))}
                <PersonSearch
                  label={t("tskWatcherAdd")}
                  value=""
                  source="assignable"
                  known={[...known.values()]}
                  exclude={new Set(form.watchers)}
                  onPicked={(p) => {
                    setPicked((all) => [...all, p]);
                    set({ watchers: [...form.watchers, p.id] });
                  }}
                />
                {fieldError(save.error, "watcher_ids") ? (
                  <p className="field-error">{fieldError(save.error, "watcher_ids")}</p>
                ) : null}
              </fieldset>
            </>
          ) : (
            <p className="muted">
              {t("tskAssignee")}: {task.assignee?.full_name ?? t("tskNobody")}
            </p>
          )}
          <fieldset className="field">
            <legend>{t("tskChecklist")}</legend>
            {form.checklist.map((item, index) => (
              <Checkbox
                key={item.id ?? `new-${index}`}
                label={item.text}
                checked={item.done}
                disabled={!task.can_progress}
                onChange={(e) =>
                  set({
                    checklist: form.checklist.map((c, i) =>
                      i === index ? { ...c, done: e.target.checked } : c,
                    ),
                  })
                }
              />
            ))}
            {editable ? (
              <div className="field-row">
                <TextField
                  label={t("tskChecklistAdd")}
                  value={newItem}
                  maxLength={200}
                  onChange={(e) => setNewItem(e.target.value)}
                />
                <Button
                  disabled={!newItem.trim()}
                  onClick={() => {
                    set({ checklist: [...form.checklist, { text: newItem.trim(), done: false }] });
                    setNewItem("");
                  }}
                >
                  {t("tskChecklistAddButton")}
                </Button>
              </div>
            ) : null}
          </fieldset>
          <ErrorBanner error={save.error} />
          <div className="form-actions">
            <Button kind="primary" type="submit" busy={save.isPending} disabled={!edit}>
              {t("save")}
            </Button>
          </div>
        </form>
      </SectionCard>
      {lists && (myLists.data ?? []).length ? (
        <SectionCard title={t("tskLists")}>
          <div className="chip-row">
            {(myLists.data ?? []).map((l) => (
              <Button
                key={l.id}
                onClick={() => addToList.mutate({ listId: l.id, taskId: task.id })}
              >
                {t("tskAddToList", { name: l.name })}
              </Button>
            ))}
          </div>
        </SectionCard>
      ) : null}
      <SectionCard title={t("tskFiles")}>
        <AttachmentList files={task.attachments ?? []} />
        {task.can_progress && !["done", "cancelled"].includes(task.status) ? (
          <FileChooser
            label={t("tskAttach")}
            purpose="tasks.attachment"
            value={null}
            onChange={(file) => file && attach.mutate(file.id)}
          />
        ) : null}
        <ErrorBanner error={attach.error} />
      </SectionCard>
      <SectionCard title={t("tskComments")}>
        {(task.comments ?? []).length === 0 ? <p className="muted">{t("tskNoComments")}</p> : null}
        <ul className="comment-list">
          {(task.comments ?? []).map((c) => (
            <li key={c.id}>
              <strong>{c.author.name}</strong>{" "}
              <time className="muted">{formatDateTime(c.created_at)}</time>
              <p>{c.body}</p>
            </li>
          ))}
        </ul>
        <TextArea
          label={t("tskAddComment")}
          value={comment}
          maxLength={2000}
          onChange={(e) => setComment(e.target.value)}
        />
        <Button disabled={!comment.trim()} busy={post.isPending} onClick={() => post.mutate()}>
          {t("tskPostComment")}
        </Button>
        <ErrorBanner error={post.error} />
      </SectionCard>
      <ConfirmDialog
        open={confirmDelete}
        title={t("tskDeleteTitle")}
        body={t("tskDeleteBody")}
        confirmLabel={t("delete")}
        danger
        busy={remove.isPending}
        onConfirm={() => remove.mutate()}
        onCancel={() => setConfirmDelete(false)}
      />
    </Page>
  );
}
