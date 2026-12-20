/** Documents, History and Onboarding panels of an employee profile and of "My HR record". */
import {
  hrDocumentsDelete,
  hrEmployeeDocumentsCreate,
  hrEmployeeDocumentsList,
  hrEmployeeHistoryCreate,
  hrEmployeeHistoryList,
  hrEmployeeOnboardingList,
  hrEmployeeOnboardingStart,
  hrMyDocumentsList,
  hrMyHistoryList,
  hrMyOnboardingTasks,
  hrOnboardingChecklistCancel,
  hrOnboardingTaskUpdate,
} from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CalendarClock,
  CircleCheck,
  FilePlus,
  FileText,
  Lock,
  Plus,
  RotateCcw,
  Trash2,
  UserPlus,
} from "lucide-react";
import { useState, type FormEvent } from "react";

import { ApiError, call } from "../api";
import {
  as,
  useDocumentTypes,
  useTemplates,
  type HrChecklist,
  type HrDocumentRow,
  type HrEventRow,
  type HrTaskRow,
  type StoredFile,
} from "../hrData";
import { formatDate } from "../format";
import { isoDate } from "../leaveData";
import { can } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";
import { Combobox } from "./Combobox";
import { ConfirmDialog, Modal } from "./Dialog";
import { FileChooser, FileLink } from "./DynamicField";
import { TextArea } from "./LeaveBits";
import { useToast } from "./Toast";
import {
  Button,
  EmptyState,
  ErrorBanner,
  Loading,
  Pager,
  SectionCard,
  SelectField,
  StatusPill,
  TextField,
  fieldError,
} from "./ui";

const PAGE_SIZE = 10;

// --- documents ------------------------------------------------------------------------------------

function daysUntil(date: string): number {
  const today = new Date();
  const start = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  const [y, m, d] = date.split("-").map(Number);
  return Math.round((Date.UTC(y ?? 0, (m ?? 1) - 1, d ?? 1) - start) / 86_400_000);
}

function ExpiryPill({ doc }: { doc: HrDocumentRow }) {
  if (!doc.expires_on) return <span className="muted">{t("hrNoExpiry")}</span>;
  const soon = !doc.expired && daysUntil(doc.expires_on) <= 30;
  return (
    <span className="hr-expiry">
      <span>{formatDate(doc.expires_on)}</span>
      {doc.expired ? (
        <StatusPill tone="danger">{t("hrExpired")}</StatusPill>
      ) : soon ? (
        <StatusPill tone="warning">{t("hrExpiresSoon")}</StatusPill>
      ) : null}
    </span>
  );
}

function AddDocumentDialog({ employeeId, onClose }: { employeeId: string; onClose: () => void }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const types = useDocumentTypes(true);
  const [typeId, setTypeId] = useState("");
  const [title, setTitle] = useState("");
  const [file, setFile] = useState<StoredFile | null>(null);
  const [issued, setIssued] = useState("");
  const [expires, setExpires] = useState("");
  const [problem, setProblem] = useState<Record<string, string>>({});
  const type = types.data?.find((x) => x.id === typeId);
  const create = useMutation({
    mutationFn: () =>
      call(
        hrEmployeeDocumentsCreate({
          path: { employee_id: employeeId },
          body: {
            document_type_id: typeId,
            title: title.trim(),
            file_id: file?.id,
            issued_on: issued || null,
            expires_on: expires || null,
          },
        }),
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["hr", "documents"] });
      toast(t("hrDocumentAdded"));
      onClose();
    },
  });
  function submit(event: FormEvent) {
    event.preventDefault();
    const issues: Record<string, string> = {};
    if (!typeId) issues.document_type_id = t("hrDocumentTypeRequired");
    if (!title.trim()) issues.title = t("hrDocumentTitleRequired");
    if (!file) issues.file_id = t("hrDocumentFileRequired");
    if (type?.requires_expiry && !expires) issues.expires_on = t("hrExpiresRequired");
    setProblem(issues);
    if (Object.keys(issues).length === 0) create.mutate();
  }
  const message = (name: string) => problem[name] ?? fieldError(create.error, name);
  const options = (types.data ?? [])
    .filter((x) => x.is_active)
    .map((x) => ({
      value: x.id,
      label: x.name,
      detail: x.private ? t("hrPrivateLock") : undefined,
    }));
  return (
    <Modal open title={t("hrAddDocument")} onClose={onClose}>
      <form noValidate className="form-stack" onSubmit={submit}>
        <ErrorBanner
          error={
            create.error instanceof ApiError && create.error.details.length ? null : create.error
          }
        />
        <Combobox
          label={t("hrDocumentType")}
          options={options}
          value={typeId}
          onChange={setTypeId}
          placeholder={t("choose")}
          error={message("document_type_id")}
        />
        <TextField
          label={t("hrDocumentTitle")}
          value={title}
          maxLength={150}
          onChange={(event) => setTitle(event.target.value)}
          error={message("title")}
        />
        <FileChooser
          label={t("hrDocumentFile")}
          purpose="hr.document"
          value={file}
          onChange={setFile}
          error={message("file_id")}
        />
        <div className="form-grid">
          <TextField
            label={t("hrIssuedOn")}
            type="date"
            value={issued}
            onChange={(event) => setIssued(event.target.value)}
            error={message("issued_on")}
          />
          <TextField
            label={t("hrExpiresOn")}
            type="date"
            value={expires}
            min={issued || undefined}
            onChange={(event) => setExpires(event.target.value)}
            error={message("expires_on")}
          />
        </div>
        <div className="dialog-actions">
          <Button onClick={onClose}>{t("cancel")}</Button>
          <Button kind="primary" type="submit" busy={create.isPending}>
            {t("save")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** Documents of one employee (``who``) or of the signed-in person ("me"). */
export function DocumentsPanel({ who, canManage }: { who: string; canManage: boolean }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [pageNumber, setPageNumber] = useState(1);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<HrDocumentRow | null>(null);
  const list = useQuery({
    queryKey: ["hr", "documents", who, pageNumber],
    retry: false,
    queryFn: async () => {
      const result =
        who === "me"
          ? await call(hrMyDocumentsList({ query: { page: pageNumber, page_size: PAGE_SIZE } }))
          : await call(
              hrEmployeeDocumentsList({
                path: { employee_id: who },
                query: { page: pageNumber, page_size: PAGE_SIZE },
              }),
            );
      return { ...result, results: as<HrDocumentRow[]>(result.results) };
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => call(hrDocumentsDelete({ path: { document_id: id } })),
    onSuccess: async () => {
      setRemoving(null);
      await queryClient.invalidateQueries({ queryKey: ["hr", "documents"] });
      toast(t("hrDocumentRemoved"));
    },
  });
  const rows = list.data?.results ?? [];
  return (
    <SectionCard
      title={t("hrDocumentsTitle")}
      actions={
        canManage ? (
          <Button icon={FilePlus} onClick={() => setAdding(true)}>
            {t("hrAddDocument")}
          </Button>
        ) : undefined
      }
    >
      {list.isPending ? (
        <Loading />
      ) : list.error ? (
        <ErrorBanner error={list.error} />
      ) : rows.length === 0 ? (
        <EmptyState icon={FileText} title={t("hrNoDocuments")} body={t("hrNoDocumentsBody")} />
      ) : (
        <>
          <ul className="hr-doc-list" aria-label={t("hrDocumentsTitle")}>
            {rows.map((doc) => (
              <li key={doc.id} className="hr-doc">
                <div className="hr-doc-main">
                  <strong>{doc.title}</strong>
                  <span className="muted">
                    {doc.document_type.name}
                    {doc.document_type.private ? (
                      <span className="hr-lock hr-lock-text">
                        <Lock size={13} aria-hidden="true" /> {t("hrPrivateLock")}
                      </span>
                    ) : null}
                  </span>
                </div>
                <dl className="hr-doc-dates">
                  <div>
                    <dt>{t("hrIssuedOn")}</dt>
                    <dd>{doc.issued_on ? formatDate(doc.issued_on) : "—"}</dd>
                  </div>
                  <div>
                    <dt>{t("hrExpiresOn")}</dt>
                    <dd>
                      <ExpiryPill doc={doc} />
                    </dd>
                  </div>
                </dl>
                <div className="hr-doc-actions">
                  {doc.file ? <FileLink file={doc.file} /> : null}
                  {canManage ? (
                    <Button kind="ghost" icon={Trash2} onClick={() => setRemoving(doc)}>
                      {t("delete")}
                      <span className="sr-only"> {doc.title}</span>
                    </Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
          {(list.data?.count ?? 0) > PAGE_SIZE ? (
            <Pager
              page={pageNumber}
              pageSize={PAGE_SIZE}
              count={list.data?.count ?? 0}
              onPage={setPageNumber}
            />
          ) : null}
        </>
      )}
      {adding ? <AddDocumentDialog employeeId={who} onClose={() => setAdding(false)} /> : null}
      <ConfirmDialog
        open={removing !== null}
        danger
        title={t("hrRemoveDocumentTitle")}
        body={t("hrRemoveDocumentBody")}
        confirmLabel={t("delete")}
        busy={remove.isPending}
        error={<ErrorBanner error={remove.error} />}
        onCancel={() => {
          setRemoving(null);
          remove.reset();
        }}
        onConfirm={() => removing && remove.mutate(removing.id)}
      />
    </SectionCard>
  );
}

// --- history --------------------------------------------------------------------------------------

function eventText(event: HrEventRow): { title: string; detail: string } {
  const d = event.details;
  const place = (department?: string, branch?: string) =>
    [department, branch].filter(Boolean).join(", ");
  switch (event.kind) {
    case "joined": {
      const where = place(d.department, d.branch);
      const parts = [d.job_title ? t("hrEventJoinedAs", { title: d.job_title }) : "", where];
      return { title: t("hrEventJoined"), detail: parts.filter(Boolean).join(" · ") };
    }
    case "status_change":
      return {
        title: d.to === "active" ? t("hrEventStatusActive") : t("hrEventStatusInactive"),
        detail: "",
      };
    case "transfer":
      return {
        title: t("hrEventTransfer"),
        detail: t("hrEventTransferDetail", {
          from: place(d.from_department, d.from_branch) || t("hrNoDepartment"),
          to: place(d.to_department, d.to_branch) || t("hrNoDepartment"),
        }),
      };
    case "manager_change":
      return {
        title: t("hrEventManager"),
        detail: t("hrEventManagerDetail", {
          from: d.from || t("hrNobody"),
          to: d.to || t("hrNobody"),
        }),
      };
    case "job_title_change":
      return {
        title: t("hrEventJobTitle"),
        detail: t("hrEventJobTitleDetail", { from: d.from || "—", to: d.to || "—" }),
      };
    case "confirmation":
      return { title: t("hrEventConfirmation"), detail: d.text ?? "" };
    default:
      return { title: t("hrEventNote"), detail: d.text ?? "" };
  }
}

function AddEntryDialog({ employeeId, onClose }: { employeeId: string; onClose: () => void }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [kind, setKind] = useState("note");
  const [date, setDate] = useState(isoDate(new Date()));
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<Record<string, string>>({});
  const create = useMutation({
    mutationFn: () =>
      call(
        hrEmployeeHistoryCreate({
          path: { employee_id: employeeId },
          body: { kind: kind as "note" | "confirmation", effective_date: date, text: text.trim() },
        }),
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["hr", "history"] });
      toast(t("hrEntryAdded"));
      onClose();
    },
  });
  return (
    <Modal open title={t("hrAddEntry")} onClose={onClose}>
      <form
        noValidate
        className="form-stack"
        onSubmit={(event) => {
          event.preventDefault();
          if (kind === "note" && !text.trim()) {
            setProblem({ text: t("hrEntryTextRequired") });
            return;
          }
          setProblem({});
          create.mutate();
        }}
      >
        <ErrorBanner
          error={
            create.error instanceof ApiError && create.error.details.length ? null : create.error
          }
        />
        <SelectField
          label={t("hrEntryKind")}
          value={kind}
          onChange={(event) => setKind(event.target.value)}
          options={[
            { value: "note", label: t("hrKindNote") },
            { value: "confirmation", label: t("hrKindConfirmation") },
          ]}
        />
        <TextField
          label={t("hrEntryDate")}
          type="date"
          value={date}
          onChange={(event) => setDate(event.target.value)}
          error={fieldError(create.error, "effective_date")}
        />
        <TextArea
          label={t("hrEntryText")}
          value={text}
          maxLength={1000}
          onChange={(event) => setText(event.target.value)}
          error={problem.text ?? fieldError(create.error, "text")}
        />
        <div className="dialog-actions">
          <Button onClick={onClose}>{t("cancel")}</Button>
          <Button kind="primary" type="submit" busy={create.isPending}>
            {t("save")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function HistoryPanel({ who, canManage }: { who: string; canManage: boolean }) {
  const [pageNumber, setPageNumber] = useState(1);
  const [adding, setAdding] = useState(false);
  const list = useQuery({
    queryKey: ["hr", "history", who, pageNumber],
    retry: false,
    queryFn: async () => {
      const result =
        who === "me"
          ? await call(hrMyHistoryList({ query: { page: pageNumber, page_size: PAGE_SIZE } }))
          : await call(
              hrEmployeeHistoryList({
                path: { employee_id: who },
                query: { page: pageNumber, page_size: PAGE_SIZE },
              }),
            );
      return { ...result, results: as<HrEventRow[]>(result.results) };
    },
  });
  const rows = list.data?.results ?? [];
  return (
    <SectionCard
      title={t("hrHistoryTitle")}
      actions={
        canManage ? (
          <Button icon={Plus} onClick={() => setAdding(true)}>
            {t("hrAddNote")}
          </Button>
        ) : undefined
      }
    >
      {list.isPending ? (
        <Loading />
      ) : list.error ? (
        <ErrorBanner error={list.error} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={CalendarClock}
          title={t("hrHistoryEmpty")}
          body={t("hrHistoryEmptyBody")}
        />
      ) : (
        <>
          <ol className="hr-timeline" aria-label={t("hrHistoryTitle")}>
            {rows.map((event) => {
              const { title, detail } = eventText(event);
              return (
                <li key={event.id} className="hr-event">
                  <span className="hr-event-dot" aria-hidden="true" />
                  <div>
                    <p className="hr-event-title">
                      <strong>{title}</strong>
                      <time dateTime={event.effective_date} className="muted">
                        {formatDate(event.effective_date)}
                      </time>
                    </p>
                    {detail ? <p className="hr-multiline">{detail}</p> : null}
                    {event.created_by?.display_name ? (
                      <p className="muted hr-event-by">
                        {t("hrEventBy", { name: event.created_by.display_name })}
                      </p>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ol>
          {(list.data?.count ?? 0) > PAGE_SIZE ? (
            <Pager
              page={pageNumber}
              pageSize={PAGE_SIZE}
              count={list.data?.count ?? 0}
              onPage={setPageNumber}
            />
          ) : null}
        </>
      )}
      {adding ? <AddEntryDialog employeeId={who} onClose={() => setAdding(false)} /> : null}
    </SectionCard>
  );
}

// --- onboarding -----------------------------------------------------------------------------------

function assigneeText(task: HrTaskRow): string {
  if (task.assignee) return t("hrTaskAssignee", { name: task.assignee.display_name });
  if (task.assignee_rule === "line_manager") return t("hrTaskAssigneeLine");
  if (task.assignee_rule === "employee") return t("hrTaskAssigneeEmployee");
  return t("hrTaskNoAssignee");
}

function TaskRow({
  task,
  mayAct,
  busy,
  onToggle,
  showEmployee = false,
}: {
  task: HrTaskRow;
  mayAct: boolean;
  busy: boolean;
  onToggle: (done: boolean) => void;
  showEmployee?: boolean;
}) {
  const done = Boolean(task.done_at);
  return (
    <li className={`hr-task${done ? " hr-task-done" : ""}`}>
      <div className="hr-task-main">
        <strong>{task.title}</strong>
        {task.description ? <span className="muted">{task.description}</span> : null}
        <span className="hr-task-meta muted">
          {showEmployee && task.employee?.full_name ? (
            <span>{t("hrTaskFor", { name: task.employee.full_name })}</span>
          ) : null}
          <span>{assigneeText(task)}</span>
          {task.due_on ? <span>{t("hrTaskDue", { date: formatDate(task.due_on) })}</span> : null}
          {done && task.done_by ? (
            <span>{t("hrTaskDoneBy", { name: task.done_by.display_name })}</span>
          ) : null}
        </span>
      </div>
      <div className="hr-task-state">
        {done ? (
          <StatusPill tone="success">{t("hrTaskDone")}</StatusPill>
        ) : task.overdue ? (
          <StatusPill tone="danger">{t("hrTaskOverdue")}</StatusPill>
        ) : null}
        {task.kind === "profile" ? (
          <span className="muted hr-task-auto">{t("hrReqTaskAutoNote")}</span>
        ) : mayAct ? (
          done ? (
            <Button kind="ghost" icon={RotateCcw} busy={busy} onClick={() => onToggle(false)}>
              {t("hrReopenTask", { task: task.title })}
            </Button>
          ) : (
            <Button icon={CircleCheck} busy={busy} onClick={() => onToggle(true)}>
              {t("hrMarkDone", { task: task.title })}
            </Button>
          )
        ) : null}
      </div>
    </li>
  );
}

function useTaskToggle() {
  const toast = useToast();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: string; done: boolean }) =>
      call(hrOnboardingTaskUpdate({ path: { task_id: v.id }, body: { done: v.done } })),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["hr", "onboarding"] });
      await queryClient.invalidateQueries({ queryKey: ["hr", "my-tasks"] });
      toast(t("hrTaskUpdated"));
    },
  });
}

function mayAct(
  task: HrTaskRow,
  userId: string | undefined,
  manages: boolean,
  ownEmployee?: string | null,
) {
  if (manages) return true;
  if (task.assignee?.id === userId) return true;
  return (
    task.assignee_rule === "employee" && Boolean(ownEmployee) && task.employee?.id === ownEmployee
  );
}

export function OnboardingPanel({ employeeId, active }: { employeeId: string; active: boolean }) {
  const { me } = useSession();
  const toast = useToast();
  const queryClient = useQueryClient();
  const manages = can(me, "hr.onboarding.manage");
  const toggle = useTaskToggle();
  const [starting, setStarting] = useState(false);
  const [templateId, setTemplateId] = useState("");
  const [cancelling, setCancelling] = useState<HrChecklist | null>(null);
  const templates = useTemplates(manages);
  const list = useQuery({
    queryKey: ["hr", "onboarding", employeeId],
    retry: false,
    queryFn: async () =>
      as<HrChecklist[]>(
        await call(hrEmployeeOnboardingList({ path: { employee_id: employeeId } })),
      ),
  });
  const start = useMutation({
    mutationFn: () =>
      call(
        hrEmployeeOnboardingStart({
          path: { employee_id: employeeId },
          body: { template_id: templateId },
        }),
      ),
    onSuccess: async () => {
      setStarting(false);
      setTemplateId("");
      await queryClient.invalidateQueries({ queryKey: ["hr", "onboarding"] });
      toast(t("hrChecklistStarted"));
    },
  });
  const cancel = useMutation({
    mutationFn: (id: string) => call(hrOnboardingChecklistCancel({ path: { checklist_id: id } })),
    onSuccess: async () => {
      setCancelling(null);
      await queryClient.invalidateQueries({ queryKey: ["hr", "onboarding"] });
      toast(t("hrChecklistCancelled"));
    },
  });
  const activeTemplates = (templates.data ?? []).filter((x) => x.is_active);
  const checklists = list.data ?? [];
  return (
    <div className="tab-stack">
      <SectionCard
        title={t("hrOnboardingTitle")}
        actions={
          manages && active ? (
            <Button icon={UserPlus} onClick={() => setStarting(true)}>
              {t("hrStartChecklist")}
            </Button>
          ) : undefined
        }
      >
        {list.isPending ? (
          <Loading />
        ) : list.error ? (
          <ErrorBanner error={list.error} />
        ) : checklists.length === 0 ? (
          <EmptyState
            icon={CircleCheck}
            title={t("hrNoChecklists")}
            body={manages ? t("hrNoChecklistsBody") : undefined}
          />
        ) : (
          <div className="hr-checklists">
            <ErrorBanner error={toggle.error} />
            {checklists.map((checklist) => (
              <section
                key={checklist.id}
                className="hr-checklist"
                aria-label={checklist.template_name}
              >
                <header className="hr-checklist-head">
                  <div>
                    <h3 className="subsection-title">{checklist.template_name}</h3>
                    <p className="muted">
                      {t("hrChecklistProgress", {
                        done: checklist.progress.done,
                        total: checklist.progress.total,
                      })}
                      {" · "}
                      {formatDate(checklist.started_on)}
                    </p>
                  </div>
                  <div className="hr-checklist-state">
                    {checklist.status === "cancelled" ? (
                      <StatusPill tone="neutral">{t("hrChecklistCancelledChip")}</StatusPill>
                    ) : checklist.progress.total > 0 &&
                      checklist.progress.done === checklist.progress.total ? (
                      <StatusPill tone="success">{t("hrChecklistDoneChip")}</StatusPill>
                    ) : null}
                    {manages && checklist.status !== "cancelled" ? (
                      <Button kind="ghost" onClick={() => setCancelling(checklist)}>
                        {t("hrCancelChecklist")}
                        <span className="sr-only"> {checklist.template_name}</span>
                      </Button>
                    ) : null}
                  </div>
                </header>
                <progress
                  className="hr-progress"
                  max={Math.max(1, checklist.progress.total)}
                  value={checklist.progress.done}
                  aria-label={checklist.template_name}
                />
                <ul className="hr-task-list">
                  {checklist.tasks.map((task) => (
                    <TaskRow
                      key={task.id}
                      task={task}
                      mayAct={
                        checklist.status !== "cancelled" &&
                        mayAct(task, me?.user.id, manages, employeeId)
                      }
                      busy={toggle.isPending && toggle.variables?.id === task.id}
                      onToggle={(done) => toggle.mutate({ id: task.id, done })}
                    />
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </SectionCard>
      <Modal open={starting} title={t("hrStartFromTemplate")} onClose={() => setStarting(false)}>
        <form
          noValidate
          className="form-stack"
          onSubmit={(event) => {
            event.preventDefault();
            if (templateId) start.mutate();
          }}
        >
          <ErrorBanner error={start.error} />
          {activeTemplates.length === 0 && !templates.isPending ? (
            <p className="muted">{t("hrNoTemplates")}</p>
          ) : (
            <Combobox
              label={t("hrTemplate")}
              value={templateId}
              onChange={setTemplateId}
              placeholder={t("choose")}
              options={activeTemplates.map((x) => ({ value: x.id, label: x.name }))}
            />
          )}
          <div className="dialog-actions">
            <Button onClick={() => setStarting(false)}>{t("cancel")}</Button>
            <Button kind="primary" type="submit" busy={start.isPending} disabled={!templateId}>
              {t("hrStartChecklist")}
            </Button>
          </div>
        </form>
      </Modal>
      <ConfirmDialog
        open={cancelling !== null}
        danger
        title={t("hrCancelChecklistTitle")}
        body={t("hrCancelChecklistBody")}
        confirmLabel={t("hrCancelChecklist")}
        busy={cancel.isPending}
        error={<ErrorBanner error={cancel.error} />}
        onCancel={() => {
          setCancelling(null);
          cancel.reset();
        }}
        onConfirm={() => cancelling && cancel.mutate(cancelling.id)}
      />
    </div>
  );
}

/** Onboarding tasks assigned to the signed-in person (for any employee). */
export function MyTasksPanel() {
  const [finished, setFinished] = useState(false);
  const toggle = useTaskToggle();
  const list = useQuery({
    queryKey: ["hr", "my-tasks", { finished }],
    retry: false,
    queryFn: async () =>
      as<HrTaskRow[]>(
        await call(hrMyOnboardingTasks({ query: { include_done: finished || undefined } })),
      ),
  });
  const rows = list.data ?? [];
  return (
    <SectionCard
      title={t("hrTabMyTasks")}
      actions={
        <label className="hr-inline-check">
          <input
            type="checkbox"
            checked={finished}
            onChange={(event) => setFinished(event.target.checked)}
          />
          {t("hrShowFinished")}
        </label>
      }
    >
      {list.isPending ? (
        <Loading />
      ) : list.error ? (
        <ErrorBanner error={list.error} />
      ) : rows.length === 0 ? (
        <EmptyState icon={CircleCheck} title={t("hrNoMyTasks")} body={t("hrNoMyTasksBody")} />
      ) : (
        <>
          <ErrorBanner error={toggle.error} />
          <ul className="hr-task-list" aria-label={t("hrTabMyTasks")}>
            {rows.map((task) => (
              <TaskRow
                key={task.id}
                task={task}
                showEmployee
                mayAct
                busy={toggle.isPending && toggle.variables?.id === task.id}
                onToggle={(done) => toggle.mutate({ id: task.id, done })}
              />
            ))}
          </ul>
        </>
      )}
    </SectionCard>
  );
}
