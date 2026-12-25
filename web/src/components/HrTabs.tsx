/** Documents, History and Onboarding panels of an employee profile and of "My HR record". */
import { useToday } from "../financeData";
import { RichText } from "./RichText";
import {
  hrDocumentsDelete,
  hrEmployeeDocumentsCreate,
  hrEmployeeDocumentsList,
  hrEmployeeHistoryCreate,
  hrEmployeeHistoryList,
  hrEmployeeOnboardingList,
  hrEmployeeRequestsCreate,
  hrEmployeeOnboardingStart,
  hrMyDocumentsList,
  hrMyHistoryList,
  hrMyOnboardingTasks,
  hrOnboardingChecklistCancel,
  hrOnboardingTaskUpdate,
} from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Ban,
  CalendarClock,
  CircleCheck,
  FilePlus,
  FileText,
  Lock,
  Plus,
  RotateCcw,
  Send,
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
  type HrTaskKind,
  type HrDocumentRow,
  type HrEventRow,
  type HrTaskRow,
  type StoredFile,
} from "../hrData";
import { formatDate } from "../format";
import { can, canFor } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";
import { Combobox } from "./Combobox";
import { AddEquipmentDialog, kindLabel } from "./HrEquipment";
import { ConfirmDialog, Modal } from "./Dialog";
import { FileChooser, FileLink } from "./DynamicField";
import { FileItem } from "./FileViewer";
import { useHrProfile } from "./HrSections";
import { TextArea } from "./LeaveBits";
import { useToast } from "./Toast";
import {
  Button,
  ButtonLink,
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
import { FormProblem, useFormGuard } from "./formFocus";

const PAGE_SIZE = 10;

// --- documents ------------------------------------------------------------------------------------

function daysUntil(date: string, today: string): number {
  const [ty, tm, td] = today.split("-").map(Number);
  const start = Date.UTC(ty ?? 0, (tm ?? 1) - 1, td ?? 1);
  const [y, m, d] = date.split("-").map(Number);
  return Math.round((Date.UTC(y ?? 0, (m ?? 1) - 1, d ?? 1) - start) / 86_400_000);
}

function ExpiryPill({ doc }: { doc: HrDocumentRow }) {
  const today = useToday();
  if (!doc.expires_on) return <span className="muted">{t("hrNoExpiry")}</span>;
  const soon = !doc.expired && daysUntil(doc.expires_on, today) <= 30;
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

function AddDocumentDialog({
  employeeId,
  initialTypeId = "",
  onClose,
}: {
  employeeId: string;
  initialTypeId?: string;
  onClose: () => void;
}) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const types = useDocumentTypes(true);
  const [typeId, setTypeId] = useState(initialTypeId);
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
      // A document task finishes by itself.
      await queryClient.invalidateQueries({ queryKey: ["hr", "onboarding"] });
      await queryClient.invalidateQueries({ queryKey: ["hr", "my-tasks"] });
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
  const today = useToday();
  const [date, setDate] = useState(today);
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

type TaskUpdate = { id: string; done: boolean; note?: string; file_id?: string };

function useTaskToggle() {
  const toast = useToast();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (v: TaskUpdate) =>
      call(
        hrOnboardingTaskUpdate({
          path: { task_id: v.id },
          body: {
            done: v.done,
            ...(v.note !== undefined ? { note: v.note } : {}),
            ...(v.file_id ? { file_id: v.file_id } : {}),
          },
        }),
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["hr", "onboarding"] });
      await queryClient.invalidateQueries({ queryKey: ["hr", "my-tasks"] });
      toast(t("hrTaskUpdated"));
    },
  });
}

function useNotNeeded() {
  const toast = useToast();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: string; not_needed: boolean; reason?: string }) =>
      call(
        hrOnboardingTaskUpdate({
          path: { task_id: v.id },
          body: {
            not_needed: v.not_needed,
            ...(v.reason !== undefined ? { reason: v.reason } : {}),
          },
        }),
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["hr", "onboarding"] });
      await queryClient.invalidateQueries({ queryKey: ["hr", "my-tasks"] });
      toast(t("hrTaskUpdated"));
    },
  });
}

/** HR closes an equipment or account task as not needed; the reason is required. */
function NotNeededDialog({
  task,
  busy,
  error,
  onConfirm,
  onClose,
}: {
  task: HrTaskRow;
  busy: boolean;
  error: unknown;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState<string>();
  return (
    <Modal open title={t("hrNotNeededTitle", { task: task.title })} onClose={onClose}>
      <form
        noValidate
        className="form-stack"
        onSubmit={(event) => {
          event.preventDefault();
          if (!reason.trim()) {
            setProblem(t("hrNotNeededReasonRequired"));
            return;
          }
          setProblem(undefined);
          onConfirm(reason.trim());
        }}
      >
        <p className="muted">{t("hrNotNeededHelp")}</p>
        <ErrorBanner error={error instanceof ApiError && error.details.length ? null : error} />
        <TextArea
          label={t("hrNotNeededReason")}
          hint={t("hrNotNeededReasonHelp")}
          value={reason}
          maxLength={500}
          onChange={(event) => setReason(event.target.value)}
          error={problem ?? fieldError(error, "reason")}
        />
        <div className="dialog-actions">
          <Button onClick={onClose}>{t("cancel")}</Button>
          <Button kind="primary" type="submit" icon={Ban} busy={busy}>
            {t("hrNotNeededConfirm")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** Marking a plain task done needs a short note and may carry a file as evidence. */
function DoneDialog({
  task,
  busy,
  error,
  onConfirm,
  onClose,
}: {
  task: HrTaskRow;
  busy: boolean;
  error: unknown;
  onConfirm: (note: string, fileId?: string) => void;
  onClose: () => void;
}) {
  const [note, setNote] = useState("");
  const [file, setFile] = useState<StoredFile | null>(null);
  const [problem, setProblem] = useState<string>();
  return (
    <Modal open title={t("hrDoneDialogTitle", { task: task.title })} onClose={onClose}>
      <form
        noValidate
        className="form-stack"
        onSubmit={(event) => {
          event.preventDefault();
          if (!note.trim()) {
            setProblem(t("hrDoneNoteRequired"));
            return;
          }
          setProblem(undefined);
          onConfirm(note.trim(), file?.id);
        }}
      >
        <ErrorBanner error={error instanceof ApiError && error.details.length ? null : error} />
        <TextArea
          label={t("hrDoneNote")}
          hint={t("hrDoneNoteHelp")}
          value={note}
          maxLength={500}
          onChange={(event) => setNote(event.target.value)}
          error={problem ?? fieldError(error, "note")}
        />
        <FileChooser
          label={t("hrDoneFile")}
          purpose="hr.onboarding_evidence"
          value={file}
          onChange={setFile}
          error={fieldError(error, "file_id")}
        />
        <div className="dialog-actions">
          <Button onClick={onClose}>{t("cancel")}</Button>
          <Button kind="primary" type="submit" icon={CircleCheck} busy={busy}>
            {t("hrMarkDoneShort")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function RequestDocumentButton({ task, employeeId }: { task: HrTaskRow; employeeId: string }) {
  const profile = useHrProfile(employeeId, true);
  const toast = useToast();
  const queryClient = useQueryClient();
  const send = useMutation({
    mutationFn: () =>
      call(
        hrEmployeeRequestsCreate({
          path: { employee_id: employeeId },
          body: { document_types: task.document_type ? [task.document_type.id] : [] },
        }),
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["hr", "requests"] });
      toast(t("hrRequestDocumentSent"));
    },
  });
  if (profile.data?.can_sign_in === false) {
    return <span className="muted hr-task-auto">{t("hrNoAccountNote")}</span>;
  }
  return (
    <>
      <Button icon={Send} busy={send.isPending} onClick={() => send.mutate()}>
        {t("hrRequestDocument")}
        <span className="sr-only"> {task.title}</span>
      </Button>
      {send.error ? <ErrorBanner error={send.error} /> : null}
    </>
  );
}

/** What finishes an automatic task, and the shortcut to do it. */
function TaskEvidence({
  task,
  employeeId,
  done,
  offboarding = false,
}: {
  task: HrTaskRow;
  employeeId: string;
  done: boolean;
  offboarding?: boolean;
}) {
  const { me } = useSession();
  const [recording, setRecording] = useState(false);
  const [uploading, setUploading] = useState(false);
  const kind = task.kind as HrTaskKind | undefined;
  const evidence = task.evidence;
  if (kind === "settlement") {
    return <span className="muted hr-task-auto">{t("hrTaskAutoSettlement")}</span>;
  }
  if (offboarding && (kind === "equipment" || kind === "account")) {
    return (
      <span className="muted hr-task-auto">
        {kind === "equipment" ? t("hrTaskAutoReturned") : t("hrTaskAutoInactive")}
      </span>
    );
  }
  if (kind === "equipment") {
    const item = evidence?.equipment;
    const label = task.equipment_kind ? kindLabel(task.equipment_kind).toLowerCase() : "";
    return (
      <div className="hr-task-evidence">
        {done ? (
          item ? (
            <span>
              {t("hrTaskEquipmentDone", { item: item.make_model, serial: item.serial_or_tag })}
            </span>
          ) : null
        ) : (
          <>
            <span className="muted hr-task-auto">
              {label ? t("hrTaskAutoEquipmentNamed", { kind: label }) : t("hrTaskAutoEquipment")}
            </span>
            {canFor(me, "hr.equipment.manage", employeeId) ? (
              <Button icon={Plus} onClick={() => setRecording(true)}>
                {label ? t("hrRecordEquipment", { kind: label }) : t("hrRecordEquipmentAny")}
                <span className="sr-only"> {task.title}</span>
              </Button>
            ) : null}
          </>
        )}
        {recording ? (
          <AddEquipmentDialog
            employeeId={employeeId}
            kind={task.equipment_kind || undefined}
            onClose={() => setRecording(false)}
          />
        ) : null}
      </div>
    );
  }
  if (kind === "account") {
    return (
      <div className="hr-task-evidence">
        {done ? (
          evidence?.account_email ? (
            <span>{t("hrTaskAccountDone", { email: evidence.account_email })}</span>
          ) : null
        ) : (
          <>
            <span className="muted hr-task-auto">{t("hrTaskAutoAccount")}</span>
            {can(me, "accounts.user.view") ? (
              <ButtonLink to={`/employees/${employeeId}?tab=access`}>
                {t("hrGiveAccess")}
                <span className="sr-only"> {task.title}</span>
              </ButtonLink>
            ) : null}
          </>
        )}
      </div>
    );
  }
  if (kind === "document") {
    const doc = evidence?.document;
    return (
      <div className="hr-task-evidence">
        {done ? (
          doc?.file ? (
            <FileItem file={doc.file} />
          ) : doc ? (
            <span>{doc.title}</span>
          ) : null
        ) : (
          <>
            <span className="muted hr-task-auto">
              {task.document_type
                ? t("hrTaskAutoDocumentNamed", { type: task.document_type.name })
                : t("hrTaskAutoDocument")}
            </span>
            {canFor(me, "hr.document.manage", employeeId) ? (
              <Button icon={FilePlus} onClick={() => setUploading(true)}>
                {t("hrUploadDocument")}
                <span className="sr-only"> {task.title}</span>
              </Button>
            ) : null}
            {canFor(me, "hr.profile.update", employeeId) && task.document_type ? (
              <RequestDocumentButton task={task} employeeId={employeeId} />
            ) : null}
          </>
        )}
        {uploading ? (
          <AddDocumentDialog
            employeeId={employeeId}
            initialTypeId={task.document_type?.id ?? ""}
            onClose={() => setUploading(false)}
          />
        ) : null}
      </div>
    );
  }
  if (kind === "profile") {
    return <span className="muted hr-task-auto">{t("hrReqTaskAutoNote")}</span>;
  }
  return null;
}

function TaskRow({
  task,
  mayAct,
  busy,
  onToggle,
  employeeId,
  showEmployee = false,
  offboarding = false,
}: {
  task: HrTaskRow;
  mayAct: boolean;
  busy: boolean;
  onToggle: (update: Omit<TaskUpdate, "id">) => Promise<unknown>;
  employeeId: string;
  showEmployee?: boolean;
  offboarding?: boolean;
}) {
  const done = Boolean(task.done_at);
  const automatic = Boolean(task.kind && task.kind !== "manual");
  const [marking, setMarking] = useState(false);
  const [markError, setMarkError] = useState<unknown>(null);
  const [sending, setSending] = useState(false);
  const { me } = useSession();
  const notNeeded = useNotNeeded();
  const [closing, setClosing] = useState(false);
  const waived = task.not_needed ?? null;
  const mayWaive =
    canFor(me, "hr.onboarding.manage", employeeId) &&
    (task.kind === "equipment" || task.kind === "account");
  async function confirm(note: string, fileId?: string) {
    setSending(true);
    setMarkError(null);
    try {
      await onToggle({ done: true, note, file_id: fileId });
      setMarking(false);
    } catch (caught) {
      setMarkError(caught);
    } finally {
      setSending(false);
    }
  }
  return (
    <li className={`hr-task${done ? " hr-task-done" : ""}`}>
      <div className="hr-task-main">
        <strong>{task.title}</strong>
        {task.description ? <RichText value={task.description} /> : null}
        <span className="hr-task-meta muted">
          {showEmployee && task.employee?.full_name ? (
            <span>{t("hrTaskFor", { name: task.employee.full_name })}</span>
          ) : null}
          <span>{assigneeText(task)}</span>
          {task.due_on ? <span>{t("hrTaskDue", { date: formatDate(task.due_on) })}</span> : null}
          {done && task.done_by ? (
            <span>{t("hrTaskDoneBy", { name: task.done_by.display_name })}</span>
          ) : null}
          {done && automatic && !waived ? <span>{t("hrTaskDoneAuto")}</span> : null}
        </span>
        {waived ? (
          <span className="hr-task-evidence">
            <span>{t("hrTaskNotNeeded")}</span>
            <span>{t("hrTaskNotNeededReason", { reason: waived.reason })}</span>
            <span className="muted">
              {t("hrTaskNotNeededBy", {
                name: waived.by?.display_name ?? "",
                date: formatDate(waived.at),
              })}
            </span>
          </span>
        ) : automatic ? (
          <TaskEvidence task={task} employeeId={employeeId} done={done} offboarding={offboarding} />
        ) : null}
        {!automatic && done ? (
          <span className="hr-task-evidence">
            {task.note ? <span>{t("hrTaskDoneNote", { note: task.note })}</span> : null}
            {task.evidence?.file ? <FileItem file={task.evidence.file} /> : null}
          </span>
        ) : null}
      </div>
      <div className="hr-task-state">
        {done ? (
          <StatusPill tone={waived ? "neutral" : "success"}>
            {waived ? t("hrNotNeeded") : t("hrTaskDone")}
          </StatusPill>
        ) : task.overdue ? (
          <StatusPill tone="danger">{t("hrTaskOverdue")}</StatusPill>
        ) : null}
        {mayWaive && !done ? (
          <Button kind="ghost" icon={Ban} onClick={() => setClosing(true)}>
            {t("hrNotNeededNamed", { task: task.title })}
          </Button>
        ) : null}
        {mayWaive && waived ? (
          <Button
            kind="ghost"
            icon={RotateCcw}
            busy={notNeeded.isPending}
            onClick={() => notNeeded.mutate({ id: task.id, not_needed: false })}
          >
            {t("hrNeededAgainNamed", { task: task.title })}
          </Button>
        ) : null}
        {!automatic && mayAct ? (
          done ? (
            <Button
              kind="ghost"
              icon={RotateCcw}
              busy={busy}
              onClick={() => void onToggle({ done: false })}
            >
              {t("hrReopenTask", { task: task.title })}
            </Button>
          ) : (
            <Button icon={CircleCheck} onClick={() => setMarking(true)}>
              {t("hrMarkDone", { task: task.title })}
            </Button>
          )
        ) : null}
      </div>
      {closing ? (
        <NotNeededDialog
          task={task}
          busy={notNeeded.isPending}
          error={notNeeded.error}
          onConfirm={(reason) =>
            notNeeded.mutate(
              { id: task.id, not_needed: true, reason },
              { onSuccess: () => setClosing(false) },
            )
          }
          onClose={() => setClosing(false)}
        />
      ) : null}
      {marking ? (
        <DoneDialog
          task={task}
          busy={sending}
          error={markError}
          onConfirm={(note, fileId) => void confirm(note, fileId)}
          onClose={() => setMarking(false)}
        />
      ) : null}
    </li>
  );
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

export function OnboardingPanel({
  employeeId,
  active,
  purpose = "onboarding",
}: {
  employeeId: string;
  active: boolean;
  /** "offboarding" shows the checklist of an exit (started with the exit, not from here). */
  purpose?: "onboarding" | "offboarding";
}) {
  const offboarding = purpose === "offboarding";
  const formGuard = useFormGuard();
  const { me } = useSession();
  const toast = useToast();
  const queryClient = useQueryClient();
  const manages = canFor(me, "hr.onboarding.manage", employeeId);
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
  const activeTemplates = (templates.data ?? []).filter(
    (x) => x.is_active && (x.purpose ?? "onboarding") === "onboarding",
  );
  const checklists = (list.data ?? []).filter((c) => (c.purpose ?? "onboarding") === purpose);
  return (
    <div className="tab-stack">
      <SectionCard
        title={offboarding ? t("exitChecklistTitle") : t("hrOnboardingTitle")}
        actions={
          manages && active && !offboarding ? (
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
            title={offboarding ? t("exitNoChecklist") : t("hrNoChecklists")}
            body={manages && !offboarding ? t("hrNoChecklistsBody") : undefined}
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
                    {manages && !offboarding && checklist.status !== "cancelled" ? (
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
                      employeeId={employeeId}
                      offboarding={offboarding}
                      onToggle={(update) => toggle.mutateAsync({ id: task.id, ...update })}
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
            if (!formGuard.check([[!!templateId, t("needTemplate")]])) return;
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
            <FormProblem problem={formGuard.problem} />
            <Button kind="primary" type="submit" busy={start.isPending}>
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
                employeeId={task.employee?.id ?? ""}
                onToggle={(update) => toggle.mutateAsync({ id: task.id, ...update })}
              />
            ))}
          </ul>
        </>
      )}
    </SectionCard>
  );
}
