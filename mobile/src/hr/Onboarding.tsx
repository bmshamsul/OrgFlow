/** Onboarding checklists: the ones of one employee (profile tab) and the tasks the signed-in person
 * has to do (Me tab). A task is ticked done and unticked again; the server decides who may. */
import {
  hrEmployeeOnboardingStart,
  hrOnboardingChecklistCancel,
  hrOnboardingTaskUpdate,
} from "@orgflow/api-client";
import { ClipboardList, Plus } from "lucide-react-native";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { errorText, useLoad } from "../admin/api";
import { longDay } from "../format";
import { t, type MessageKey } from "../strings";
import { space } from "../theme";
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
  Txt,
} from "../ui";
import { hrCall, loadChecklists, loadMyTasks, loadTemplates } from "./api";
import type { Checklist, OnboardingTask } from "./model";

/** "Line manager", "HR", the person's name... for the one who does a task. */
export function assigneeText(task: OnboardingTask): string {
  if (task.assignee) return task.assignee.display_name;
  return t(`hrAssignee.${task.assignee_rule}` as MessageKey);
}

export function taskSubtitle(task: OnboardingTask, withEmployee = false): string {
  const parts = [
    withEmployee ? (task.employee?.full_name ?? "") : "",
    task.description,
    t("hrTaskBy", { who: assigneeText(task) }),
    task.due_on ? t("hrTaskDue", { date: longDay(task.due_on) ?? "" }) : "",
    task.overdue ? t("hrTaskOverdue") : "",
    task.done_at && task.done_by ? t("hrTaskDoneBy", { name: task.done_by.display_name }) : "",
    task.note,
  ];
  return parts.filter(Boolean).join(" · ");
}

/** A task as a checkbox row. Ticking it calls the server and reports the result. */
function TaskRow({
  task,
  withEmployee,
  onChanged,
  onFail,
}: {
  task: OnboardingTask;
  withEmployee?: boolean;
  onChanged: () => void;
  onFail: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  if (task.kind === "profile")
    return (
      <ListRow
        title={task.title}
        subtitle={[taskSubtitle(task, withEmployee), t("hrReqTaskAutoNote")]
          .filter(Boolean)
          .join(" · ")}
        trailing={
          task.done_at ? <StatusPill label={t("hrReqItemDone")} tone="success" /> : undefined
        }
        testID={`hr-task-${task.id}`}
      />
    );
  async function toggle(done: boolean) {
    setBusy(true);
    const result = await hrCall<OnboardingTask>(
      hrOnboardingTaskUpdate({ path: { task_id: task.id }, body: { done } }),
    );
    setBusy(false);
    if (!result.ok) {
      onFail(errorText(result));
      return;
    }
    onChanged();
  }
  return (
    <CheckRow
      label={task.title}
      help={taskSubtitle(task, withEmployee)}
      checked={Boolean(task.done_at)}
      disabled={busy}
      onChange={(done) => void toggle(done)}
      testID={`hr-task-${task.id}`}
    />
  );
}

const statusTone = (status: string): "success" | "neutral" | "warning" =>
  status === "complete" ? "success" : status === "cancelled" ? "neutral" : "warning";

export function EmployeeOnboarding({
  employeeId,
  canManage,
  notify,
}: {
  employeeId: string;
  canManage: boolean;
  notify: (message: string) => void;
}) {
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

  const usable = (templates.data ?? []).filter((x) => x.is_active);
  return (
    <View style={styles.stack} testID="hr-onboarding">
      {canManage ? (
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
      ) : loaded.data.length === 0 ? (
        <SectionCard>
          <EmptyState
            icon={ClipboardList}
            title={t("hrNoChecklists")}
            testID="hr-onboarding-empty"
          />
        </SectionCard>
      ) : (
        loaded.data.map((checklist) => (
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
                <TaskRow key={task.id} task={task} onChanged={loaded.reload} onFail={setProblem} />
              ))}
            </ListGroup>
            {canManage && checklist.status === "in_progress" ? (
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
});
