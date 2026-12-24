/** Tasks on the phone: my tasks (today, upcoming, overdue, everything, assigned by me, watching,
 * my own lists), one task with its checklist, comments and files, the team's tasks and the report. */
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
  tasksReportExport,
  tasksUpdate,
} from "@orgflow/api-client";
import { FileBarChart, ListChecks } from "lucide-react-native";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Share, StyleSheet, View } from "react-native";

import { useParamFlag, useParamSearch, useParamState } from "../paramState";
import { call, errorText, fieldErrors, useLoad } from "../admin/api";
import { FileInput } from "../hr/FileInput";
import { AttachmentRow } from "../leave/Attachments";
import { longDay, relativeTime } from "../format";
import { t, type MessageKey } from "../strings";
import { space } from "../theme";
import {
  Button,
  CheckRow,
  ConfirmDialog,
  DateField,
  EmptyState,
  ErrorText,
  FilterChip,
  ListGroup,
  ListRow,
  PageHeader,
  Picker,
  PickerField,
  Screen,
  SearchField,
  SectionCard,
  SegmentedControl,
  Skeleton,
  SkeletonRows,
  Snackbar,
  TextField,
  Txt,
} from "../ui";
import {
  PAGE_SIZE,
  loadAssignable,
  loadMyTasks,
  loadTaskLists,
  loadTaskReport,
  loadTeamTasks,
} from "./api";
import { WorkStatus, statusLabel, usePageFeed, useSettled } from "./Bits";
import { RichTextEditor } from "./RichTextEditor";
import {
  BOARD_STATUSES,
  LayoutToggle,
  TaskBoard,
  boardTotal,
  loadBoardColumns,
  type LayoutMode,
  type LoadColumn,
} from "./TaskBoard";
import {
  PRIORITIES,
  TASK_STATUSES,
  TASK_VIEWS,
  type Person,
  type Task,
  type TaskList,
} from "./model";

const dueText = (task: Task): string =>
  task.due_on
    ? `${longDay(task.due_on) ?? task.due_on}${task.due_time ? ` ${task.due_time}` : ""}`
    : "";

function TaskRows({ rows, onDone }: { rows: Task[]; onDone: () => void }) {
  const [busy, setBusy] = useState("");
  async function toggle(task: Task) {
    setBusy(task.id);
    await call(
      tasksUpdate({
        path: { task_id: task.id },
        body: { status: task.status === "done" ? "todo" : "done" },
      }),
    );
    setBusy("");
    onDone();
  }
  return (
    <ListGroup>
      {rows.map((task) => (
        <View key={task.id}>
          <ListRow
            icon={ListChecks}
            title={task.title}
            subtitle={[
              task.is_overdue ? t("tskOverdue") : null,
              dueText(task) || null,
              task.assignee?.full_name,
              task.context?.label,
              task.checklist_total
                ? t("tskChecklistCount", { done: task.checklist_done, total: task.checklist_total })
                : null,
              statusLabel(task.status),
            ]
              .filter(Boolean)
              .join(" · ")}
            onPress={() => router.push({ pathname: "/task/[id]", params: { id: task.id } })}
            testID={`task-${task.id}`}
          />
          {task.can_progress && task.status !== "cancelled" ? (
            <CheckRow
              label={task.status === "done" ? t("tskReopen") : t("tskMarkDone")}
              checked={task.status === "done"}
              disabled={busy === task.id}
              onChange={() => void toggle(task)}
              testID={`task-${task.id}-done`}
            />
          ) : null}
        </View>
      ))}
    </ListGroup>
  );
}

export function MyTasks({ lists }: { lists: boolean }) {
  const [view, setView] = useParamState("view", "today");
  const [listId, setListId] = useState<string | null>(null);
  const [q, setQ] = useParamSearch("q");
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const [newList, setNewList] = useState("");
  const [message, setMessage] = useState("");
  const myLists = useLoad(() => loadTaskLists(), "lists", lists);
  const current: TaskList | undefined = (myLists.data ?? []).find((l) => l.id === listId);
  const effective = listId ? "list" : view;
  const [mode, setMode] = useState<LayoutMode>("list");
  const feed = usePageFeed<Task>(
    (page) => loadMyTasks(effective, page, listId, q),
    `${effective}|${listId}|${q}`,
    PAGE_SIZE,
    mode === "list",
  );
  const loadColumn = (status: string, page: number, size: number) =>
    loadMyTasks(effective, page, listId, q, size, status);
  const board = useLoad(
    () => loadBoardColumns(BOARD_STATUSES, loadColumn),
    `board|${effective}|${listId}|${q}`,
    mode === "board",
  );
  const refresh = () => {
    feed.reload();
    board.reload();
    myLists.reload();
  };

  async function add() {
    setBusy(true);
    setError("");
    const made = await call(tasksCreate({ body: { title, due_on: due || null } }));
    if (made.ok && listId)
      await call(
        taskListsAddTask({
          path: { list_id: listId },
          body: { task_id: (made.data as unknown as { id: string }).id },
        }),
      );
    setBusy(false);
    if (!made.ok) {
      setError(fieldErrors(made).title ?? errorText(made));
      return;
    }
    setTitle("");
    setDue("");
    refresh();
  }

  async function createList() {
    const made = await call(taskListsCreate({ body: { name: newList } }));
    if (!made.ok) {
      setError(errorText(made));
      return;
    }
    setNewList("");
    setListId((made.data as unknown as { id: string }).id);
    refresh();
  }

  return (
    <Screen
      testID="my-tasks"
      refreshing={false}
      onRefresh={refresh}
      overlay={<Snackbar message={message} onDismiss={() => setMessage("")} testID="tasks-flash" />}
    >
      <SectionCard>
        <TextField
          label={t("tskQuickAdd")}
          value={title}
          maxLength={200}
          placeholder={t("tskQuickAddPlaceholder")}
          onChangeText={setTitle}
          testID="task-quick-title"
        />
        <DateField label={t("tskDue")} value={due} onChange={setDue} testID="task-quick-due" />
        {error ? <ErrorText testID="task-quick-error">{error}</ErrorText> : null}
        <Button
          label={t("tskAdd")}
          busy={busy}
          missing={!title.trim() ? t("missingTitle") : null}
          onPress={() => void add()}
          testID="task-quick-add"
        />
      </SectionCard>
      <LayoutToggle mode={mode} onChange={setMode} />
      <SegmentedControl
        value={listId ? "" : view}
        onChange={(key) => {
          setView(key);
          setListId(null);
        }}
        segments={TASK_VIEWS.slice(0, 4).map((key) => ({
          key,
          label: t(`tskView.${key}` as MessageKey),
          testID: `task-view-${key}`,
        }))}
      />
      <View style={styles.row}>
        {TASK_VIEWS.slice(4).map((key) => (
          <FilterChip
            key={key}
            label={t(`tskView.${key}` as MessageKey)}
            value={!listId && view === key ? t(`tskView.${key}` as MessageKey) : null}
            onPress={() => {
              setView(key);
              setListId(null);
            }}
            testID={`task-view-${key}`}
          />
        ))}
        {(myLists.data ?? []).map((l) => (
          <FilterChip
            key={l.id}
            label={`${l.name} (${l.count})`}
            value={listId === l.id ? l.name : null}
            onPress={() => setListId(l.id)}
            testID={`task-list-${l.id}`}
          />
        ))}
        {view !== "today" || listId || q ? (
          <FilterChip
            label={t("clearFilters")}
            onPress={() => {
              setView("today");
              setListId(null);
              setQ("");
            }}
            testID="task-clear-filters"
          />
        ) : null}
      </View>
      {lists ? (
        <View style={styles.pad}>
          <TextField
            label={t("tskNewList")}
            value={newList}
            maxLength={100}
            onChangeText={setNewList}
            testID="task-list-new"
          />
          <Button
            label={t("tskNewList")}
            kind="outlined"
            missing={!newList.trim() ? t("missingName") : null}
            onPress={() => void createList()}
            testID="task-list-create"
          />
        </View>
      ) : null}
      <SearchField
        value={q}
        onChangeText={setQ}
        placeholder={t("tskSearch")}
        testID="task-search"
      />
      {current ? (
        <View style={styles.row}>
          <Button
            label={t("tskRenameList")}
            kind="outlined"
            fullWidth={false}
            onPress={() => setRenaming(current.name)}
            testID="task-list-rename"
          />
          <Button
            label={t("tskDeleteList")}
            kind="danger"
            fullWidth={false}
            onPress={() => setRemoving(true)}
            testID="task-list-delete"
          />
        </View>
      ) : null}
      <SectionCard padded={false}>
        {mode === "board" ? (
          board.loading && !board.data ? (
            <SkeletonRows count={3} />
          ) : board.failed && !board.data ? (
            <View style={styles.pad}>
              <ErrorText>{t("loadFailed")}</ErrorText>
              <Button label={t("retry")} kind="outlined" onPress={board.reload} />
            </View>
          ) : (board.data ? boardTotal(board.data) : 0) === 0 ? (
            <EmptyState icon={ListChecks} title={t("workNothingHere")} testID="tasks-empty" />
          ) : (
            <View style={styles.pad}>
              <TaskBoard
                data={board.data!}
                showCancelled={false}
                onChanged={refresh}
                loadColumn={loadColumn}
              />
            </View>
          )
        ) : feed.loading ? (
          <SkeletonRows count={3} />
        ) : feed.failed ? (
          <View style={styles.pad}>
            <ErrorText>{t("loadFailed")}</ErrorText>
            <Button label={t("retry")} kind="outlined" onPress={feed.reload} />
          </View>
        ) : feed.rows.length === 0 ? (
          <EmptyState icon={ListChecks} title={t("workNothingHere")} testID="tasks-empty" />
        ) : (
          <>
            <TaskRows rows={feed.rows} onDone={refresh} />
            {current
              ? feed.rows.map((task) => (
                  <Button
                    key={task.id}
                    label={`${t("tskTakeOut")}: ${task.title}`}
                    kind="text"
                    onPress={() =>
                      void call(
                        taskListsRemoveTask({ path: { list_id: current.id, task_id: task.id } }),
                      ).then(refresh)
                    }
                    testID={`task-${task.id}-takeout`}
                  />
                ))
              : null}
            {feed.hasMore ? (
              <View style={styles.pad}>
                <Button
                  label={t("loadMore")}
                  kind="outlined"
                  busy={feed.loadingMore}
                  onPress={feed.more}
                  testID="tasks-more"
                />
              </View>
            ) : null}
          </>
        )}
      </SectionCard>
      <ConfirmDialog
        visible={renaming !== null}
        title={t("tskRenameList")}
        confirmLabel={t("save")}
        onConfirm={() => {
          if (!current) return;
          void call(
            taskListsRename({ path: { list_id: current.id }, body: { name: renaming ?? "" } }),
          ).then((r) => {
            setRenaming(null);
            if (r.ok) refresh();
            else setError(errorText(r));
          });
        }}
        onCancel={() => setRenaming(null)}
        testID="task-list-rename-dialog"
      >
        <TextField
          label={t("tskListName")}
          value={renaming ?? ""}
          maxLength={100}
          onChangeText={setRenaming}
          testID="task-list-rename-input"
        />
      </ConfirmDialog>
      <ConfirmDialog
        visible={removing}
        title={t("tskDeleteList")}
        body={t("tskDeleteListBody")}
        confirmLabel={t("delete")}
        danger
        onConfirm={() => {
          if (!current) return;
          void call(taskListsDelete({ path: { list_id: current.id } })).then(() => {
            setRemoving(false);
            setListId(null);
            refresh();
          });
        }}
        onCancel={() => setRemoving(false)}
        testID="task-list-delete-dialog"
      />
    </Screen>
  );
}

export function TeamTasks() {
  const [status, setStatus] = useParamState("status");
  const [overdue, setOverdue] = useParamFlag("overdue");
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<LayoutMode>("list");
  const feed = usePageFeed<Task>(
    (page) => loadTeamTasks(page, status, overdue),
    `${status}|${overdue}`,
    PAGE_SIZE,
    mode === "list",
  );
  // A status filter leaves only its own column with cards.
  const loadColumn: LoadColumn = (column, page, size) =>
    status && status !== column
      ? Promise.resolve({ ok: true, data: { count: 0, page, page_size: size, results: [] } })
      : loadTeamTasks(page, column, overdue, size);
  const board = useLoad(
    () =>
      loadBoardColumns(
        status === "cancelled" ? [...BOARD_STATUSES, "cancelled"] : BOARD_STATUSES,
        loadColumn,
      ),
    `board|${status}|${overdue}`,
    mode === "board",
  );
  const reload = () => {
    feed.reload();
    board.reload();
  };
  return (
    <Screen testID="team-tasks" refreshing={false} onRefresh={reload}>
      <LayoutToggle mode={mode} onChange={setMode} />
      <View style={styles.row}>
        <FilterChip
          label={t("tskStatus")}
          value={status ? statusLabel(status) : null}
          onPress={() => setOpen(true)}
          testID="team-status"
        />
        <FilterChip
          label={t("tskOnlyOverdue")}
          value={overdue ? t("tskOnlyOverdue") : null}
          onPress={() => setOverdue(!overdue)}
          testID="team-overdue"
        />
        {status || overdue ? (
          <FilterChip
            label={t("clearFilters")}
            onPress={() => {
              setStatus("");
              setOverdue(false);
            }}
            testID="team-clear-filters"
          />
        ) : null}
      </View>
      <Picker
        visible={open}
        title={t("tskStatus")}
        options={TASK_STATUSES.map((key) => ({ key, label: statusLabel(key) }))}
        selected={status || null}
        clearLabel={t("workAllStatuses")}
        onClose={() => setOpen(false)}
        onSelect={(key) => {
          setOpen(false);
          setStatus(key ?? "");
        }}
      />
      <SectionCard padded={false}>
        {mode === "board" ? (
          board.loading && !board.data ? (
            <SkeletonRows count={3} />
          ) : (board.data ? boardTotal(board.data) : 0) === 0 ? (
            <EmptyState icon={ListChecks} title={t("workNothingHere")} />
          ) : (
            <View style={styles.pad}>
              <TaskBoard
                data={board.data!}
                showCancelled={status === "cancelled"}
                onChanged={reload}
                loadColumn={loadColumn}
              />
            </View>
          )
        ) : feed.loading ? (
          <SkeletonRows count={3} />
        ) : feed.rows.length === 0 ? (
          <EmptyState icon={ListChecks} title={t("workNothingHere")} />
        ) : (
          <>
            <TaskRows rows={feed.rows} onDone={feed.reload} />
            {feed.hasMore ? (
              <View style={styles.pad}>
                <Button label={t("loadMore")} kind="outlined" onPress={feed.more} />
              </View>
            ) : null}
          </>
        )}
      </SectionCard>
    </Screen>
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

export function TaskDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const loaded = useLoad<Task>(
    () => call(tasksGet({ path: { task_id: String(id) } })) as never,
    String(id),
  );
  const people = useLoad(() => loadAssignable(), "assignable");
  const [typed, setTyped] = useState("");
  const [picked, setPicked] = useState<Person[]>([]);
  const q = useSettled(typed);
  const found = useLoad(() => loadAssignable(q), `assignable:${q}`, q !== "");
  const myLists = useLoad(() => loadTaskLists(), "lists");
  const task = loaded.data;
  const [edit, setEdit] = useState<Edit | null>(null);
  const [statusOpen, setStatusOpen] = useState(false);
  const [priorityOpen, setPriorityOpen] = useState(false);
  const [assigneeOpen, setAssigneeOpen] = useState(false);
  const [comment, setComment] = useState("");
  const [item, setItem] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState("");
  if (!task)
    return (
      <Screen testID="task">
        {loaded.failed ? (
          <>
            <ErrorText>{t("loadFailed")}</ErrorText>
            <Button label={t("retry")} kind="outlined" onPress={loaded.reload} />
          </>
        ) : (
          <Skeleton height={200} />
        )}
      </Screen>
    );
  const form: Edit = edit ?? {
    title: task.title,
    description: task.description ?? "",
    assignee: task.assignee?.id ?? "",
    dueOn: task.due_on ?? "",
    dueTime: task.due_time ?? "",
    priority: task.priority,
    status: task.status,
    watchers: (task.watchers ?? []).map((w) => w.id),
    checklist: (task.checklist ?? []).map((c) => ({ ...c })),
  };
  const set = (patch: Partial<Edit>) => setEdit({ ...form, ...patch });
  const known = new Map(
    [
      ...(people.data ?? []),
      ...picked,
      ...(task.watchers ?? []),
      ...(task.assignee ? [task.assignee] : []),
    ].map((p) => [p.id, p]),
  );

  async function save() {
    setBusy(true);
    setError("");
    setErrors({});
    const body = task?.can_edit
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
      : { status: form.status, checklist: form.checklist };
    const result = await call(tasksUpdate({ path: { task_id: String(id) }, body }));
    setBusy(false);
    if (!result.ok) {
      setErrors(fieldErrors(result));
      setError(errorText(result));
      return;
    }
    setEdit(null);
    setMessage(t("workSaved"));
    loaded.reload();
  }

  async function post() {
    setBusy(true);
    const result = await call(
      tasksComment({ path: { task_id: String(id) }, body: { body: comment } }),
    );
    setBusy(false);
    if (!result.ok) {
      setError(errorText(result));
      return;
    }
    setComment("");
    loaded.reload();
  }

  return (
    <Screen
      testID="task"
      overlay={<Snackbar message={message} onDismiss={() => setMessage("")} testID="task-flash" />}
    >
      <PageHeader icon={ListChecks} title={task.title} subtitle={task.context?.label}>
        <WorkStatus status={task.status} />
      </PageHeader>
      <TextField
        label={t("tskTitle")}
        value={form.title}
        editable={task.can_edit}
        maxLength={200}
        onChangeText={(title) => set({ title })}
        error={errors.title}
        testID="task-title"
      />
      <RichTextEditor
        label={t("tskDescription")}
        value={form.description}
        editable={task.can_edit}
        onChange={(description) => set({ description })}
        testID="task-description"
      />
      <PickerField
        label={t("tskStatus")}
        value={statusLabel(form.status)}
        disabled={!task.can_progress}
        onPress={() => setStatusOpen(true)}
        testID="task-status"
      />
      <Picker
        visible={statusOpen}
        title={t("tskStatus")}
        options={TASK_STATUSES.map((key) => ({ key, label: statusLabel(key) }))}
        selected={form.status}
        onClose={() => setStatusOpen(false)}
        onSelect={(key) => {
          setStatusOpen(false);
          if (key) set({ status: key });
        }}
        testID="task-status-picker"
      />
      <PickerField
        label={t("tskPriority")}
        value={t(`priority.${form.priority}` as MessageKey)}
        disabled={!task.can_edit}
        onPress={() => setPriorityOpen(true)}
        testID="task-priority"
      />
      <Picker
        visible={priorityOpen}
        title={t("tskPriority")}
        options={PRIORITIES.map((key) => ({ key, label: t(`priority.${key}` as MessageKey) }))}
        selected={form.priority}
        onClose={() => setPriorityOpen(false)}
        onSelect={(key) => {
          setPriorityOpen(false);
          if (key) set({ priority: key });
        }}
      />
      {task.can_edit ? (
        <>
          <DateField
            label={t("tskDue")}
            value={form.dueOn}
            onChange={(dueOn) => set({ dueOn })}
            error={errors.due_on}
            testID="task-due"
          />
          <TextField
            label={t("tskDueTime")}
            value={form.dueTime}
            maxLength={5}
            onChangeText={(dueTime) => set({ dueTime })}
            error={errors.due_time}
            testID="task-due-time"
          />
          <PickerField
            label={t("tskAssignee")}
            value={known.get(form.assignee)?.full_name ?? t("tskNobody")}
            error={errors.assignee_id}
            onPress={() => setAssigneeOpen(true)}
            testID="task-assignee"
          />
          <Picker
            visible={assigneeOpen}
            title={t("tskAssignee")}
            options={(q ? (found.data ?? []) : [...known.values()]).map((p) => ({
              key: p.id,
              label: p.full_name,
            }))}
            selected={form.assignee || null}
            clearLabel={t("tskNobody")}
            searchable
            onSearch={setTyped}
            loading={q !== "" && found.loading}
            onClose={() => setAssigneeOpen(false)}
            onSelect={(key) => {
              setAssigneeOpen(false);
              if (key) {
                const chosen = (found.data ?? []).find((p) => p.id === key);
                if (chosen) setPicked((all) => [...all, chosen]);
              }
              set({ assignee: key ?? "" });
            }}
            testID="task-assignee-picker"
          />
          <Txt variant="label" tone="secondary">
            {t("tskWatchers")}
          </Txt>
          {[...known.values()].map((p) => (
            <CheckRow
              key={p.id}
              label={p.full_name}
              checked={form.watchers.includes(p.id)}
              onChange={(on) =>
                set({
                  watchers: on ? [...form.watchers, p.id] : form.watchers.filter((w) => w !== p.id),
                })
              }
              testID={`task-watcher-${p.id}`}
            />
          ))}
          {errors.watcher_ids ? <ErrorText>{errors.watcher_ids}</ErrorText> : null}
        </>
      ) : (
        <ListGroup>
          <ListRow title={t("tskAssignee")} value={task.assignee?.full_name ?? t("tskNobody")} />
          {task.due_on ? <ListRow title={t("tskDue")} value={dueText(task)} /> : null}
        </ListGroup>
      )}
      <Txt variant="label" tone="secondary">
        {t("tskChecklist")}
      </Txt>
      {form.checklist.map((c, index) => (
        <CheckRow
          key={c.id ?? `new-${index}`}
          label={c.text}
          checked={c.done}
          disabled={!task.can_progress}
          onChange={(done) =>
            set({ checklist: form.checklist.map((x, i) => (i === index ? { ...x, done } : x)) })
          }
          testID={`task-check-${index}`}
        />
      ))}
      {task.can_edit ? (
        <>
          <TextField
            label={t("tskChecklistAdd")}
            value={item}
            maxLength={200}
            onChangeText={setItem}
            testID="task-check-new"
          />
          <Button
            label={t("tskChecklistAddButton")}
            kind="outlined"
            disabled={!item.trim()}
            onPress={() => {
              set({ checklist: [...form.checklist, { text: item.trim(), done: false }] });
              setItem("");
            }}
            testID="task-check-add"
          />
        </>
      ) : null}
      {error ? <ErrorText testID="task-error">{error}</ErrorText> : null}
      <Button
        label={t("save")}
        busy={busy}
        disabled={!edit}
        onPress={() => void save()}
        testID="task-save"
      />
      {(myLists.data ?? []).length ? (
        <SectionCard title={t("tskAddToList")} padded={false}>
          <ListGroup>
            {(myLists.data ?? []).map((l) => (
              <ListRow
                key={l.id}
                title={l.name}
                onPress={() =>
                  void call(
                    taskListsAddTask({ path: { list_id: l.id }, body: { task_id: String(id) } }),
                  ).then((r) => setMessage(r.ok ? t("workSaved") : errorText(r)))
                }
                testID={`task-addlist-${l.id}`}
              />
            ))}
          </ListGroup>
        </SectionCard>
      ) : null}
      <SectionCard title={t("tskFiles")} padded={false}>
        <ListGroup>
          {(task.attachments ?? []).map((f) => (
            <AttachmentRow key={f.id} file={f} />
          ))}
        </ListGroup>
        {task.can_progress && !["done", "cancelled"].includes(task.status) ? (
          <View style={styles.pad}>
            <FileInput
              label={t("tskAttach")}
              purpose="tasks.attachment"
              value={null}
              onChange={(file) =>
                file &&
                void call(
                  tasksAttach({ path: { task_id: String(id) }, body: { file_id: file.id } }),
                ).then((r) => {
                  if (r.ok) loaded.reload();
                  else setError(errorText(r));
                })
              }
              testID="task-file"
            />
          </View>
        ) : null}
      </SectionCard>
      <SectionCard title={t("tskComments")} padded={false}>
        <ListGroup>
          {(task.comments ?? []).length === 0 ? (
            <ListRow title={t("tskNoComments")} chevron={false} />
          ) : (
            (task.comments ?? []).map((c) => (
              <ListRow
                key={c.id}
                title={c.body}
                subtitle={`${c.author.name} · ${relativeTime(c.created_at)}`}
                chevron={false}
              />
            ))
          )}
        </ListGroup>
        <View style={styles.pad}>
          <TextField
            label={t("tskAddComment")}
            value={comment}
            multiline
            onChangeText={setComment}
            testID="task-comment"
          />
          <Button
            label={t("tskPostComment")}
            kind="outlined"
            disabled={!comment.trim()}
            busy={busy}
            onPress={() => void post()}
            testID="task-comment-send"
          />
        </View>
      </SectionCard>
      {task.can_edit ? (
        <Button
          label={t("delete")}
          kind="danger"
          onPress={() => setConfirm(true)}
          testID="task-delete"
        />
      ) : null}
      <ConfirmDialog
        visible={confirm}
        title={t("tskDeleteTitle")}
        body={t("tskDeleteBody")}
        confirmLabel={t("delete")}
        danger
        busy={busy}
        error={error}
        onConfirm={() =>
          void call(tasksDelete({ path: { task_id: String(id) } })).then((r) => {
            if (r.ok) router.back();
            else setError(errorText(r));
          })
        }
        onCancel={() => setConfirm(false)}
        testID="task-confirm"
      />
    </Screen>
  );
}

const GROUPS = ["status", "assignee", "department", "priority"];

export function TaskReport() {
  const [group, setGroup] = useState("status");
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState("");
  const report = useLoad(() => loadTaskReport(group), group);
  const data = report.data;

  async function share() {
    const result = await call(tasksReportExport({ query: { group } }));
    if (!result.ok) {
      setError(errorText(result));
      return;
    }
    await Share.share({ message: result.data as unknown as string, title: "tasks-report.csv" });
  }

  return (
    <Screen testID="task-report" refreshing={false} onRefresh={report.reload}>
      <PickerField
        label={t("tskReportGroup")}
        value={t(`tskGroup.${group}` as MessageKey)}
        onPress={() => setPicking(true)}
        testID="task-report-group"
      />
      <Picker
        visible={picking}
        title={t("tskReportGroup")}
        options={GROUPS.map((key) => ({ key, label: t(`tskGroup.${key}` as MessageKey) }))}
        selected={group}
        onClose={() => setPicking(false)}
        onSelect={(key) => {
          setPicking(false);
          if (key) setGroup(key);
        }}
      />
      {report.loading ? (
        <SkeletonRows count={3} />
      ) : !data || data.rows.length === 0 ? (
        <EmptyState icon={FileBarChart} title={t("workNothingHere")} />
      ) : (
        <SectionCard padded={false}>
          <ListGroup>
            {data.rows.map((r) => (
              <ListRow
                key={r.key || r.label}
                title={r.label}
                subtitle={t("tskReportRow", {
                  total: r.total,
                  open: r.open,
                  done: r.done,
                  overdue: r.overdue,
                })}
                chevron={false}
                testID={`task-report-${r.key || r.label}`}
              />
            ))}
          </ListGroup>
        </SectionCard>
      )}
      {error ? <ErrorText>{error}</ErrorText> : null}
      <Button
        label={t("reqShareCsv")}
        kind="outlined"
        onPress={() => void share()}
        testID="task-report-share"
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  pad: { padding: space.lg, gap: space.md },
  row: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
});
