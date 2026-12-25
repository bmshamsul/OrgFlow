/** Onboarding checklists: the ones of one employee (profile tab) and the tasks the signed-in person
 * has to do (Me tab). A task is ticked done and unticked again; the server decides who may. */
import {
  hrEmployeeOnboardingStart,
  hrEmployeeRequestsCreate,
  hrOnboardingChecklistCancel,
  hrOnboardingTaskUpdate,
} from "@orgflow/api-client";
import { router } from "expo-router";
import { ClipboardList, FilePlus, KeyRound, Laptop, Plus, Send } from "lucide-react-native";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { adminAccess } from "../admin/permissions";
import { errorText, fieldErrors, useLoad, type Outcome } from "../admin/api";
import { FormSheet } from "../admin/QuickCreate";
import { canShowHere, openAttachment } from "../files";
import { longDay } from "../format";
import { useSession } from "../SessionContext";
import { t, type MessageKey } from "../strings";
import { space } from "../theme";
import { RichText } from "../work/RichText";
import {
  Button,
  CheckRow,
  ConfirmDialog,
  EmptyState,
  ErrorText,
  ListGroup,
  ListRow,
  Picker,
  SectionCard,
  SkeletonRows,
  StatusPill,
  SwitchRow,
  TextField,
  Txt,
} from "../ui";
import { FileViewerModal } from "../viewer/FileViewerModal";
import { DocumentSheet } from "./Documents";
import { EquipmentSheet, kindName } from "./Equipment";
import { FileInput } from "./FileInput";
import { hrAccess } from "./access";
import {
  hrCall,
  loadChecklists,
  loadDocumentTypes,
  loadMyTasks,
  loadProfile,
  loadTemplates,
} from "./api";
import type { Checklist, FileRef, OnboardingTask } from "./model";

/** "Line manager", "HR", the person's name... for the one who does a task. */
export function assigneeText(task: OnboardingTask): string {
  if (task.assignee) return task.assignee.display_name;
  return t(`hrAssignee.${task.assignee_rule}` as MessageKey);
}

export function taskSubtitle(task: OnboardingTask, withEmployee = false): string {
  const automatic = Boolean(task.kind && task.kind !== "manual");
  const parts = [
    withEmployee ? (task.employee?.full_name ?? "") : "",
    t("hrTaskBy", { who: assigneeText(task) }),
    task.due_on ? t("hrTaskDue", { date: longDay(task.due_on) ?? "" }) : "",
    task.overdue ? t("hrTaskOverdue") : "",
    task.done_at && task.done_by ? t("hrTaskDoneBy", { name: task.done_by.display_name }) : "",
    task.done_at && automatic && !task.not_needed ? t("hrEvDoneAuto") : "",
    task.not_needed
      ? [
          t("hrEvTaskNotNeeded"),
          t("hrEvTaskNotNeededReason", { reason: task.not_needed.reason }),
          t("hrEvTaskNotNeededBy", { name: task.not_needed.by?.display_name ?? "" }),
        ].join(" · ")
      : "",
    // A plain task keeps the note it was marked done with.
    task.note && !automatic ? t("hrEvNoteLine", { note: task.note }) : "",
  ];
  return parts.filter(Boolean).join(" · ");
}

/** A plain task is marked done with a short note (and an optional file); a task that finishes by
 * itself shows what finishes it and the shortcut to do it. */
function DoneSheet({
  task,
  onClose,
  onDone,
}: {
  task: OnboardingTask;
  onClose: () => void;
  onDone: () => void;
}) {
  const [note, setNote] = useState("");
  const [file, setFile] = useState<{ id: string; name: string; size: number } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const fields = fieldErrors(failure);

  async function save() {
    if (!note.trim()) {
      setProblem(t("hrEvDoneNoteRequired"));
      return;
    }
    setProblem("");
    setBusy(true);
    setFailure(null);
    const result = await hrCall<OnboardingTask>(
      hrOnboardingTaskUpdate({
        path: { task_id: task.id },
        body: { done: true, note: note.trim(), ...(file ? { file_id: file.id } : {}) },
      }),
    );
    setBusy(false);
    if (!result.ok) {
      setFailure(result);
      return;
    }
    onDone();
  }

  return (
    <FormSheet
      visible
      title={t("hrEvDoneTitle", { task: task.title })}
      onClose={onClose}
      testID="hr-done-sheet"
    >
      <TextField
        label={t("hrEvDoneNote")}
        helper={t("hrEvDoneNoteHelp")}
        value={note}
        onChangeText={setNote}
        maxLength={500}
        error={problem || fields.note}
        testID="hr-done-note"
      />
      <FileInput
        label={t("hrEvDoneFile")}
        purpose="hr.onboarding_evidence"
        value={file}
        onChange={setFile}
        onBusy={setUploading}
        error={fields.file_id}
        testID="hr-done-file"
      />
      {failure && !failure.ok && Object.keys(fields).length === 0 ? (
        <ErrorText testID="hr-done-error">{errorText(failure)}</ErrorText>
      ) : null}
      <View style={styles.sheetActions}>
        <Button label={t("cancel")} kind="text" fullWidth={false} onPress={onClose} />
        <Button
          label={t("hrEvMarkDone")}
          fullWidth={false}
          busy={busy}
          disabled={uploading}
          onPress={() => void save()}
          testID="hr-done-save"
        />
      </View>
    </FormSheet>
  );
}

/** HR closes an equipment or account task as not needed; the reason is required. */
function NotNeededSheet({
  task,
  onClose,
  onDone,
}: {
  task: OnboardingTask;
  onClose: () => void;
  onDone: () => void;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const fields = fieldErrors(failure);

  async function save() {
    if (!reason.trim()) {
      setProblem(t("hrEvNotNeededReasonRequired"));
      return;
    }
    setProblem("");
    setBusy(true);
    setFailure(null);
    const result = await hrCall<OnboardingTask>(
      hrOnboardingTaskUpdate({
        path: { task_id: task.id },
        body: { not_needed: true, reason: reason.trim() },
      }),
    );
    setBusy(false);
    if (!result.ok) {
      setFailure(result);
      return;
    }
    onDone();
  }

  return (
    <FormSheet
      visible
      title={t("hrEvNotNeededTitle", { task: task.title })}
      onClose={onClose}
      testID="hr-notneeded-sheet"
    >
      <Txt variant="secondary" tone="secondary">
        {t("hrEvNotNeededHelp")}
      </Txt>
      <TextField
        label={t("hrEvNotNeededReason")}
        helper={t("hrEvNotNeededReasonHelp")}
        value={reason}
        onChangeText={setReason}
        maxLength={500}
        error={problem || fields.reason}
        testID="hr-notneeded-reason"
      />
      {failure && !failure.ok && Object.keys(fields).length === 0 ? (
        <ErrorText testID="hr-notneeded-error">{errorText(failure)}</ErrorText>
      ) : null}
      <View style={styles.sheetActions}>
        <Button label={t("cancel")} kind="text" fullWidth={false} onPress={onClose} />
        <Button
          label={t("hrEvNotNeededConfirm")}
          fullWidth={false}
          busy={busy}
          onPress={() => void save()}
          testID="hr-notneeded-save"
        />
      </View>
    </FormSheet>
  );
}

/** The file of a finished task, opened like a document file. */
function EvidenceFile({ file, testID }: { file: FileRef; testID: string }) {
  const [viewing, setViewing] = useState(false);
  const [failed, setFailed] = useState(false);
  async function open() {
    setFailed(false);
    if (canShowHere(file)) {
      setViewing(true);
      return;
    }
    const result = await openAttachment({ id: file.id, name: file.name });
    if (result !== "opened") setFailed(true);
  }
  return (
    <>
      <Button
        label={file.name || t("hrEvOpenFile")}
        kind="text"
        fullWidth={false}
        onPress={() => void open()}
        testID={testID}
      />
      {failed ? <ErrorText>{t("attachmentOpenFailed")}</ErrorText> : null}
      {viewing ? (
        <FileViewerModal
          file={file}
          source={{ kind: "file" }}
          watermark={null}
          canDownload={file.can_download ?? true}
          onClose={() => setViewing(false)}
        />
      ) : null}
    </>
  );
}

/** What finishes an automatic task, and the shortcut to do it. */
function Evidence({
  task,
  employeeId,
  onChanged,
  onFail,
}: {
  task: OnboardingTask;
  employeeId: string;
  onChanged: () => void;
  onFail: (message: string) => void;
}) {
  const { me } = useSession();
  const hr = hrAccess(me);
  const [recording, setRecording] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);
  const done = Boolean(task.done_at);
  const types = useLoad(
    () => loadDocumentTypes(),
    "document-types",
    task.kind === "document" && !done && hr.manageDocuments,
  );

  // A person with no active account cannot be asked: HR uploads for them.
  const account = useLoad(
    () => loadProfile(employeeId),
    employeeId,
    task.kind === "document" && !done && hr.updateProfile && Boolean(employeeId),
  );
  const cannotSignIn = account.data?.can_sign_in === false;

  async function request() {
    if (!task.document_type) return;
    setSending(true);
    const result = await hrCall<unknown>(
      hrEmployeeRequestsCreate({
        path: { employee_id: employeeId },
        body: { document_types: [task.document_type.id] },
      }),
    );
    setSending(false);
    if (!result.ok) {
      onFail(errorText(result));
      return;
    }
    onFail("");
    onChanged();
  }

  if (task.kind === "equipment") {
    const label = task.equipment_kind ? kindName(task.equipment_kind).toLowerCase() : "";
    const item = task.evidence?.equipment;
    return (
      <View style={styles.evidence}>
        <Txt variant="secondary" tone="secondary" testID={`hr-task-auto-${task.id}`}>
          {done && item
            ? t("hrEvEquipmentDone", { item: item.make_model, serial: item.serial_or_tag })
            : label
              ? t("hrEvAutoEquipmentNamed", { kind: label })
              : t("hrEvAutoEquipment")}
        </Txt>
        {!done && hr.manageEquipment && employeeId ? (
          <Button
            label={label ? t("hrEvRecordEquipment", { kind: label }) : t("hrEvRecordEquipmentAny")}
            icon={Laptop}
            kind="tonal"
            fullWidth={false}
            onPress={() => setRecording(true)}
            testID={`hr-task-record-${task.id}`}
          />
        ) : null}
        {recording ? (
          <EquipmentSheet
            employeeId={employeeId}
            visible
            kind={task.equipment_kind || undefined}
            onClose={() => setRecording(false)}
            onSaved={() => {
              setRecording(false);
              onChanged();
            }}
          />
        ) : null}
      </View>
    );
  }
  if (task.kind === "account") {
    const email = task.evidence?.account_email;
    return (
      <View style={styles.evidence}>
        <Txt variant="secondary" tone="secondary" testID={`hr-task-auto-${task.id}`}>
          {done && email ? t("hrEvAccountDone", { email }) : t("hrEvAutoAccount")}
        </Txt>
        {!done && adminAccess(me).viewAccess && employeeId ? (
          <Button
            label={t("hrEvGiveAccess")}
            icon={KeyRound}
            kind="tonal"
            fullWidth={false}
            onPress={() =>
              router.push({ pathname: "/employee/[id]", params: { id: employeeId, tab: "access" } })
            }
            testID={`hr-task-access-${task.id}`}
          />
        ) : null}
      </View>
    );
  }
  if (task.kind === "document") {
    const doc = task.evidence?.document;
    return (
      <View style={styles.evidence}>
        <Txt variant="secondary" tone="secondary" testID={`hr-task-auto-${task.id}`}>
          {done
            ? (doc?.title ?? t("hrEvDoneAuto"))
            : task.document_type
              ? t("hrEvAutoDocumentNamed", { type: task.document_type.name })
              : t("hrEvAutoDocument")}
        </Txt>
        {done && doc?.file ? (
          <EvidenceFile file={doc.file} testID={`hr-task-file-${task.id}`} />
        ) : null}
        {!done && hr.manageDocuments && employeeId ? (
          <Button
            label={t("hrEvUpload")}
            icon={FilePlus}
            kind="tonal"
            fullWidth={false}
            onPress={() => setUploading(true)}
            testID={`hr-task-upload-${task.id}`}
          />
        ) : null}
        {!done && hr.updateProfile && task.document_type && employeeId && cannotSignIn ? (
          <Txt variant="secondary" tone="secondary" testID={`hr-task-no-account-${task.id}`}>
            {t("hrNoAccountNote")}
          </Txt>
        ) : null}
        {!done && hr.updateProfile && task.document_type && employeeId && !cannotSignIn ? (
          <Button
            label={t("hrEvRequest")}
            icon={Send}
            kind="outlined"
            fullWidth={false}
            busy={sending}
            onPress={() => void request()}
            testID={`hr-task-request-${task.id}`}
          />
        ) : null}
        {uploading ? (
          <DocumentSheet
            employeeId={employeeId}
            visible
            document={null}
            types={(types.data ?? []).filter((x) => x.is_active)}
            initialTypeId={task.document_type?.id ?? ""}
            onClose={() => setUploading(false)}
            onSaved={() => {
              setUploading(false);
              onChanged();
            }}
          />
        ) : null}
      </View>
    );
  }
  return null;
}

/** A task as a row. A plain task is ticked with a note and unticked again; a task that finishes by
 * itself has no tick. The server decides who may do what. */
function TaskRow({
  task,
  employeeId,
  withEmployee,
  onChanged,
  onFail,
  offboarding = false,
}: {
  task: OnboardingTask;
  employeeId: string;
  withEmployee?: boolean;
  onChanged: () => void;
  onFail: (message: string) => void;
  offboarding?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [marking, setMarking] = useState(false);
  const [closing, setClosing] = useState(false);
  const { me } = useSession();
  const waived = Boolean(task.not_needed);
  const mayWaive =
    hrAccess(me).manageOnboarding && (task.kind === "equipment" || task.kind === "account");
  async function needAgain() {
    setBusy(true);
    const result = await hrCall<OnboardingTask>(
      hrOnboardingTaskUpdate({ path: { task_id: task.id }, body: { not_needed: false } }),
    );
    setBusy(false);
    if (!result.ok) {
      onFail(errorText(result));
      return;
    }
    onChanged();
  }
  if (task.kind && task.kind !== "manual")
    return (
      <View testID={`hr-task-${task.id}`}>
        <ListRow
          title={task.title}
          subtitle={[
            taskSubtitle(task, withEmployee),
            task.kind === "profile" ? t("hrReqTaskAutoNote") : "",
            task.kind === "settlement" ? t("exitAutoSettlement") : "",
            offboarding && task.kind === "equipment" ? t("exitAutoReturned") : "",
            offboarding && task.kind === "account" ? t("exitAutoInactive") : "",
          ]
            .filter(Boolean)
            .join(" · ")}
          trailing={
            task.done_at ? (
              <StatusPill
                label={waived ? t("hrEvNotNeeded") : t("hrReqItemDone")}
                tone={waived ? "neutral" : "success"}
              />
            ) : undefined
          }
          chevron={false}
        />
        {task.description ? (
          <View style={styles.description}>
            <RichText value={task.description} testID={`hr-task-description-${task.id}`} />
          </View>
        ) : null}
        {waived ||
        task.kind === "settlement" ||
        (offboarding && task.kind !== "document") ? null : (
          <Evidence task={task} employeeId={employeeId} onChanged={onChanged} onFail={onFail} />
        )}
        {mayWaive && !task.done_at ? (
          <View style={styles.evidence}>
            <Button
              label={t("hrEvNotNeeded")}
              kind="outlined"
              fullWidth={false}
              onPress={() => setClosing(true)}
              testID={`hr-task-notneeded-${task.id}`}
            />
          </View>
        ) : null}
        {mayWaive && waived ? (
          <View style={styles.evidence}>
            <Button
              label={t("hrEvNeededAgain")}
              kind="outlined"
              fullWidth={false}
              busy={busy}
              onPress={() => void needAgain()}
              testID={`hr-task-neededagain-${task.id}`}
            />
          </View>
        ) : null}
        {closing ? (
          <NotNeededSheet
            task={task}
            onClose={() => setClosing(false)}
            onDone={() => {
              setClosing(false);
              onChanged();
            }}
          />
        ) : null}
      </View>
    );
  async function reopen() {
    setBusy(true);
    const result = await hrCall<OnboardingTask>(
      hrOnboardingTaskUpdate({ path: { task_id: task.id }, body: { done: false } }),
    );
    setBusy(false);
    if (!result.ok) {
      onFail(errorText(result));
      return;
    }
    onChanged();
  }
  return (
    <View>
      <CheckRow
        label={task.title}
        help={taskSubtitle(task, withEmployee)}
        checked={Boolean(task.done_at)}
        disabled={busy}
        onChange={(done) => (done ? setMarking(true) : void reopen())}
        testID={`hr-task-${task.id}`}
      />
      {task.description ? (
        <View style={styles.description}>
          <RichText value={task.description} testID={`hr-task-description-${task.id}`} />
        </View>
      ) : null}
      {task.done_at && task.evidence?.file ? (
        <View style={styles.evidence}>
          <EvidenceFile file={task.evidence.file} testID={`hr-task-file-${task.id}`} />
        </View>
      ) : null}
      {marking ? (
        <DoneSheet
          task={task}
          onClose={() => setMarking(false)}
          onDone={() => {
            setMarking(false);
            onChanged();
          }}
        />
      ) : null}
    </View>
  );
}

const statusTone = (status: string): "success" | "neutral" | "warning" =>
  status === "complete" ? "success" : status === "cancelled" ? "neutral" : "warning";

export function EmployeeOnboarding({
  employeeId,
  canManage,
  notify,
  purpose = "onboarding",
}: {
  employeeId: string;
  canManage: boolean;
  notify: (message: string) => void;
  /** "offboarding" shows the checklist of an exit (started with the exit, never from here). */
  purpose?: "onboarding" | "offboarding";
}) {
  const offboarding = purpose === "offboarding";
  const loaded = useLoad(() => loadChecklists(employeeId), employeeId);
  const templates = useLoad(() => loadTemplates(), "templates", canManage);
  const [problem, setProblem] = useState("");
  const [choosing, setChoosing] = useState(false);
  const [cancelling, setCancelling] = useState<Checklist | null>(null);
  const [busy, setBusy] = useState(false);
  const [cancelError, setCancelError] = useState("");

  async function start(templateId: string) {
    setChoosing(false);
    setProblem("");
    const result = await hrCall<Checklist>(
      hrEmployeeOnboardingStart({
        path: { employee_id: employeeId },
        body: { template_id: templateId },
      }),
    );
    if (!result.ok) {
      setProblem(errorText(result));
      return;
    }
    notify(t("hrChecklistStarted"));
    loaded.reload();
  }

  async function cancel() {
    if (!cancelling) return;
    setBusy(true);
    setCancelError("");
    const result = await hrCall<Checklist>(
      hrOnboardingChecklistCancel({ path: { checklist_id: cancelling.id } }),
    );
    setBusy(false);
    if (!result.ok) {
      setCancelError(errorText(result));
      return;
    }
    setCancelling(null);
    notify(t("hrChecklistCancelled"));
    loaded.reload();
  }

  const usable = (templates.data ?? []).filter(
    (x) => x.is_active && (x.purpose ?? "onboarding") === "onboarding",
  );
  return (
    <View style={styles.stack} testID="hr-onboarding">
      {canManage && !offboarding ? (
        <Button
          label={t("hrStartChecklist")}
          icon={Plus}
          kind="tonal"
          disabled={usable.length === 0}
          onPress={() => setChoosing(true)}
          testID="hr-start-checklist"
        />
      ) : null}
      {problem ? <ErrorText testID="hr-onboarding-error">{problem}</ErrorText> : null}
      {!loaded.data ? (
        loaded.failed ? (
          <View style={styles.pad}>
            <ErrorText testID="hr-onboarding-load-error">{t("loadFailed")}</ErrorText>
            <Button label={t("retry")} kind="outlined" onPress={loaded.reload} />
          </View>
        ) : (
          <SkeletonRows count={3} />
        )
      ) : loaded.data.filter((c) => (c.purpose ?? "onboarding") === purpose).length === 0 ? (
        <SectionCard>
          <EmptyState
            icon={ClipboardList}
            title={offboarding ? t("exitNoChecklist") : t("hrNoChecklists")}
            testID="hr-onboarding-empty"
          />
        </SectionCard>
      ) : (
        loaded.data
          .filter((c) => (c.purpose ?? "onboarding") === purpose)
          .map((checklist) => (
            <SectionCard
              key={checklist.id}
              title={checklist.template_name}
              padded={false}
              testID={`hr-checklist-${checklist.id}`}
            >
              <View style={styles.summary}>
                <StatusPill
                  label={t(`hrChecklistStatus.${checklist.status}` as MessageKey)}
                  tone={statusTone(checklist.status)}
                />
                <Txt
                  variant="secondary"
                  tone="secondary"
                  testID={`hr-checklist-progress-${checklist.id}`}
                >
                  {t("hrProgress", {
                    done: checklist.progress.done,
                    total: checklist.progress.total,
                  })}
                </Txt>
              </View>
              <ListGroup>
                {checklist.tasks.map((task) => (
                  <TaskRow
                    key={task.id}
                    task={task}
                    employeeId={employeeId}
                    onChanged={loaded.reload}
                    onFail={setProblem}
                    offboarding={offboarding}
                  />
                ))}
              </ListGroup>
              {canManage && !offboarding && checklist.status === "in_progress" ? (
                <View style={styles.cancel}>
                  <Button
                    label={t("hrCancelChecklist")}
                    kind="danger"
                    fullWidth={false}
                    onPress={() => {
                      setCancelError("");
                      setCancelling(checklist);
                    }}
                    testID={`hr-cancel-checklist-${checklist.id}`}
                  />
                </View>
              ) : null}
            </SectionCard>
          ))
      )}
      <Picker
        visible={choosing}
        title={t("hrChooseTemplate")}
        options={usable.map((x) => ({
          key: x.id,
          label: x.name,
          detail: x.is_default ? t("hrDefault") : undefined,
        }))}
        selected={null}
        onClose={() => setChoosing(false)}
        onSelect={(key) => key && void start(key)}
        testID="hr-template-picker"
      />
      <ConfirmDialog
        visible={cancelling !== null}
        danger
        title={t("hrCancelChecklistTitle", { name: cancelling?.template_name ?? "" })}
        body={t("hrCancelChecklistBody")}
        confirmLabel={t("hrCancelChecklist")}
        busy={busy}
        error={cancelError}
        onCancel={() => setCancelling(null)}
        onConfirm={() => void cancel()}
        testID="hr-cancel-checklist"
      />
    </View>
  );
}

/** The tasks the signed-in person has to do, across employees. */
export function MyTasks({ notify }: { notify: (message: string) => void }) {
  const [showDone, setShowDone] = useState(false);
  const loaded = useLoad(() => loadMyTasks(showDone), showDone ? "all" : "open");
  const [problem, setProblem] = useState("");
  return (
    <View style={styles.stack} testID="hr-my-tasks">
      <SwitchRow
        label={t("hrShowDone")}
        value={showDone}
        onChange={setShowDone}
        testID="hr-show-done"
      />
      {problem ? <ErrorText testID="hr-my-tasks-error">{problem}</ErrorText> : null}
      <SectionCard padded={false}>
        {!loaded.data ? (
          loaded.failed ? (
            <View style={styles.pad}>
              <ErrorText testID="hr-tasks-load-error">{t("loadFailed")}</ErrorText>
              <Button label={t("retry")} kind="outlined" onPress={loaded.reload} />
            </View>
          ) : (
            <SkeletonRows count={3} />
          )
        ) : loaded.data.length === 0 ? (
          <EmptyState icon={ClipboardList} title={t("hrNoTasks")} testID="hr-tasks-empty" />
        ) : (
          <ListGroup>
            {loaded.data.map((task) => (
              <TaskRow
                key={task.id}
                task={task}
                employeeId={task.employee?.id ?? ""}
                withEmployee
                onChanged={() => {
                  notify(t("hrTaskUpdated"));
                  loaded.reload();
                }}
                onFail={setProblem}
              />
            ))}
          </ListGroup>
        )}
      </SectionCard>
    </View>
  );
}

const styles = StyleSheet.create({
  description: { paddingHorizontal: space.lg, paddingBottom: space.sm },
  stack: { gap: space.lg },
  pad: { padding: space.lg, gap: space.md },
  summary: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
  },
  cancel: { alignItems: "flex-end", padding: space.md },
  evidence: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingBottom: space.sm,
  },
  sheetActions: { flexDirection: "row", justifyContent: "flex-end", gap: space.sm },
});
