/** Onboarding templates (hr.field.manage to change, hr.onboarding.view to read): a named list of
 * tasks, each done by HR, the line manager, the employee or a chosen person, due some days after
 * the start. The default template starts by itself for every new employee. */
import {
  hrOnboardingTemplatesCreate,
  hrOnboardingTemplatesDelete,
  hrOnboardingTemplatesGet,
  hrOnboardingTemplatesUpdate,
} from "@orgflow/api-client";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { ArrowDown, ArrowUp, ClipboardList, Plus, Trash2, SearchX } from "lucide-react-native";
import { useCallback, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import { errorText, fieldErrors, useLoad, type Outcome } from "../admin/api";
import { flash, takeFlash } from "../admin/flash";
import { UserChoice } from "../approvals/Workflows";
import { RichTextEditor } from "../work/RichTextEditor";
import { t, type MessageKey } from "../strings";
import { space } from "../theme";
import {
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorText,
  Fab,
  ListGroup,
  ListRow,
  Picker,
  PickerField,
  Screen,
  SectionCard,
  Skeleton,
  SkeletonRows,
  Snackbar,
  StatusPill,
  SwitchRow,
  TextField,
} from "../ui";
import { moved } from "./FieldSettings";
import { kindName } from "./Equipment";
import { hrCall, loadDocumentTypes, loadTemplates } from "./api";
import {
  ASSIGNEE_RULES,
  EQUIPMENT_KINDS,
  TASK_KINDS,
  type AssigneeRule,
  type TaskKind,
  type Template,
} from "./model";

export function TemplateList({ canManage }: { canManage: boolean }) {
  const loaded = useLoad(() => loadTemplates(), "templates");
  const [message, setMessage] = useState("");
  const seen = useRef(false);
  const { reload } = loaded;
  useFocusEffect(
    useCallback(() => {
      const saved = takeFlash();
      if (saved) setMessage(saved);
      if (seen.current) reload();
      seen.current = true;
    }, [reload]),
  );
  return (
    <Screen
      testID="hr-templates"
      overlay={
        <>
          {canManage ? (
            <Fab
              label={t("hrAddTemplate")}
              icon={Plus}
              onPress={() => router.push("/hr/template/new")}
              testID="hr-add-template"
            />
          ) : null}
          <Snackbar message={message} onDismiss={() => setMessage("")} />
        </>
      }
    >
      <SectionCard padded={false}>
        {!loaded.data ? (
          loaded.failed ? (
            <View style={styles.pad}>
              <ErrorText testID="hr-templates-error">{t("loadFailed")}</ErrorText>
              <Button label={t("retry")} kind="outlined" onPress={reload} />
            </View>
          ) : (
            <SkeletonRows count={3} />
          )
        ) : loaded.data.length === 0 ? (
          <EmptyState icon={ClipboardList} title={t("hrNoTemplates")} testID="hr-templates-empty" />
        ) : (
          <ListGroup>
            {loaded.data.map((x) => (
              <ListRow
                key={x.id}
                icon={ClipboardList}
                title={x.name}
                subtitle={t("hrTemplateTasks", { count: x.tasks.length })}
                trailing={
                  <View style={styles.chips}>
                    {x.is_default ? <StatusPill label={t("hrDefault")} tone="success" /> : null}
                    {x.is_active ? null : <StatusPill label={t("inactive")} tone="neutral" />}
                  </View>
                }
                onPress={
                  canManage
                    ? () => router.push({ pathname: "/hr/template/[id]", params: { id: x.id } })
                    : undefined
                }
                chevron={canManage}
                testID={`hr-template-${x.id}`}
              />
            ))}
          </ListGroup>
        )}
      </SectionCard>
    </Screen>
  );
}

type TaskDraft = {
  title: string;
  description: string;
  rule: AssigneeRule;
  user: { id: string; name: string } | null;
  due: string;
  /** What finishes the task; every kind but "manual" finishes by itself from evidence. */
  kind: TaskKind;
  documentType: { id: string; name: string } | null;
  equipmentKind: string;
};

const EMPTY_TASK: TaskDraft = {
  title: "",
  description: "",
  rule: "hr",
  user: null,
  due: "0",
  kind: "manual",
  documentType: null,
  equipmentKind: "",
};

export function templateBody(
  name: string,
  active: boolean,
  isDefault: boolean,
  tasks: TaskDraft[],
) {
  return {
    name: name.trim(),
    is_active: active,
    is_default: isDefault,
    tasks: tasks.map((x) => ({
      title: x.title.trim(),
      description: x.description.trim(),
      assignee_rule: x.rule,
      assignee_user_id: x.rule === "specific_user" ? (x.user?.id ?? null) : null,
      due_offset_days: Number(x.due.trim() || "0"),
      // Always sent: a task written without a kind would become an ordinary task again.
      kind: x.kind,
      ...(x.kind === "document" ? { document_type_id: x.documentType?.id ?? null } : {}),
      ...(x.kind === "equipment" ? { equipment_kind: x.equipmentKind } : {}),
    })),
  };
}

export function TemplateForm({ creating }: { creating: boolean }) {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const loaded = useLoad(
    () => hrCall<Template>(hrOnboardingTemplatesGet({ path: { template_id: id ?? "" } })),
    id ?? "",
    !creating,
  );
  if (!creating && !loaded.data)
    return (
      <Screen testID="hr-template-form">
        {loaded.failed ? (
          <EmptyState icon={SearchX} title={t("notFound")} testID="hr-template-missing" />
        ) : (
          <>
            <Skeleton width={220} height={22} />
            <Skeleton width={300} height={52} />
          </>
        )}
      </Screen>
    );
  return <Form key={id ?? "new"} template={creating ? null : (loaded.data ?? null)} />;
}

function Form({ template }: { template: Template | null }) {
  const [name, setName] = useState(template?.name ?? "");
  const [active, setActive] = useState(template?.is_active ?? true);
  const [isDefault, setDefault] = useState(template?.is_default ?? false);
  const [tasks, setTasks] = useState<TaskDraft[]>(
    template?.tasks.length
      ? template.tasks.map((x) => ({
          title: x.title,
          description: x.description,
          rule: x.assignee_rule,
          user: x.assignee_user
            ? { id: x.assignee_user.id, name: x.assignee_user.display_name }
            : null,
          due: String(x.due_offset_days),
          kind: x.kind ?? "manual",
          documentType: x.document_type ?? null,
          equipmentKind: x.equipment_kind ?? "",
        }))
      : [{ ...EMPTY_TASK }],
  );
  const [pickRule, setPickRule] = useState<number | null>(null);
  const [pickKind, setPickKind] = useState<number | null>(null);
  const [pickEquipment, setPickEquipment] = useState<number | null>(null);
  const [pickType, setPickType] = useState<number | null>(null);
  const docTypes = useLoad(() => loadDocumentTypes(), "document-types");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const [problem, setProblem] = useState<Record<string, string>>({});
  const [confirm, setConfirm] = useState(false);
  const [removeError, setRemoveError] = useState("");
  const fields = fieldErrors(failure);
  const msg = (key: string) => problem[key] ?? fields[key];
  const update = (index: number, patch: Partial<TaskDraft>) =>
    setTasks((all) => all.map((x, i) => (i === index ? { ...x, ...patch } : x)));

  async function save() {
    const issues: Record<string, string> = {};
    if (!name.trim()) issues.name = t("hrTemplateNameRequired");
    tasks.forEach((x, i) => {
      if (!x.title.trim()) issues[`tasks.${i}.title`] = t("hrTaskTitleRequired");
      if (x.rule === "specific_user" && !x.user)
        issues[`tasks.${i}.assignee_user_id`] = t("hrTaskPersonRequired");
      if (x.kind === "document" && !x.documentType)
        issues[`tasks.${i}.document_type_id`] = t("hrEvTaskDocumentTypeRequired");
      if (x.kind === "profile" && x.rule !== "employee")
        issues[`tasks.${i}.kind`] = t("hrReqTaskAutoHelp");
      if (!/^\d{1,3}$/.test(x.due.trim() || "0") || Number(x.due.trim() || "0") > 365)
        issues[`tasks.${i}.due_offset_days`] = t("hrTaskDueInvalid");
    });
    setProblem(issues);
    if (Object.keys(issues).length) return;
    setBusy(true);
    setFailure(null);
    const body = templateBody(name, active, isDefault, tasks);
    const result = template
      ? await hrCall<unknown>(
          hrOnboardingTemplatesUpdate({ path: { template_id: template.id }, body }),
        )
      : await hrCall<unknown>(hrOnboardingTemplatesCreate({ body }));
    setBusy(false);
    if (!result.ok) {
      setFailure(result);
      return;
    }
    flash(template ? t("hrTemplateSaved") : t("hrTemplateAdded"));
    router.back();
  }

  async function remove() {
    if (!template) return;
    setBusy(true);
    setRemoveError("");
    const result = await hrCall<unknown>(
      hrOnboardingTemplatesDelete({ path: { template_id: template.id } }),
    );
    setBusy(false);
    if (!result.ok) {
      setRemoveError(errorText(result));
      return;
    }
    setConfirm(false);
    flash(t("hrTemplateDeleted"));
    router.back();
  }

  const indexes = tasks.map((_, i) => String(i));
  const reorder = (index: number, by: -1 | 1) => {
    const order = moved(indexes, String(index), by).map(Number);
    setTasks((all) => order.map((i) => all[i] as TaskDraft));
  };

  return (
    <Screen testID="hr-template-form">
      <SectionCard>
        <View style={styles.form}>
          <TextField
            label={t("hrTemplateName")}
            value={name}
            onChangeText={setName}
            error={msg("name")}
            testID="hr-template-name"
          />
          <SwitchRow
            label={t("hrTemplateDefault")}
            help={t("hrTemplateDefaultHelp")}
            value={isDefault}
            onChange={setDefault}
            testID="hr-template-default"
          />
          <SwitchRow
            label={t("hrTemplateActive")}
            help={t("hrTemplateActiveHelp")}
            value={active}
            onChange={setActive}
            testID="hr-template-active"
          />
        </View>
      </SectionCard>

      {tasks.map((x, index) => (
        <SectionCard
          key={index}
          title={t("hrTaskN", { n: index + 1 })}
          testID={`hr-template-task-${index + 1}`}
        >
          <View style={styles.form}>
            <TextField
              label={t("hrTaskTitle")}
              value={x.title}
              onChangeText={(v) => update(index, { title: v })}
              error={msg(`tasks.${index}.title`)}
              testID={`hr-task-title-${index + 1}`}
            />
            <RichTextEditor
              label={t("hrTaskDescription")}
              value={x.description}
              maxLength={500}
              onChange={(v) => update(index, { description: v })}
              testID={`hr-task-description-${index + 1}`}
            />
            <PickerField
              label={t("hrTaskWho")}
              value={t(`hrAssignee.${x.rule}` as MessageKey)}
              onPress={() => setPickRule(index)}
              testID={`hr-task-rule-${index + 1}`}
            />
            {x.rule === "specific_user" ? (
              <UserChoice
                label={t("hrTaskPerson")}
                value={x.user}
                error={msg(`tasks.${index}.assignee_user_id`)}
                onChange={(user) => update(index, { user })}
                testID={`hr-task-person-${index + 1}`}
              />
            ) : null}
            <PickerField
              label={t("hrEvTaskKind")}
              value={t(`hrEvTaskKind.${x.kind}` as MessageKey)}
              onPress={() => setPickKind(index)}
              error={msg(`tasks.${index}.kind`)}
              testID={`hr-task-kind-${index + 1}`}
            />
            {x.kind === "document" ? (
              <PickerField
                label={t("hrEvTaskDocumentType")}
                value={x.documentType?.name}
                placeholder={t("choose")}
                onPress={() => setPickType(index)}
                error={msg(`tasks.${index}.document_type_id`)}
                testID={`hr-task-doctype-${index + 1}`}
              />
            ) : null}
            {x.kind === "equipment" ? (
              <PickerField
                label={t("hrEvTaskEquipmentKind")}
                value={x.equipmentKind ? kindName(x.equipmentKind) : t("hrEvTaskEquipmentAny")}
                onPress={() => setPickEquipment(index)}
                testID={`hr-task-equipkind-${index + 1}`}
              />
            ) : null}
            <TextField
              label={t("hrTaskDueDays")}
              value={x.due}
              onChangeText={(v) => update(index, { due: v })}
              keyboardType="number-pad"
              helper={t("hrTaskDueHelp")}
              error={msg(`tasks.${index}.due_offset_days`)}
              testID={`hr-task-due-${index + 1}`}
            />
            <View style={styles.moves}>
              <Button
                label={t("hrMoveTaskUp", { n: index + 1 })}
                kind="outlined"
                icon={ArrowUp}
                disabled={index === 0}
                onPress={() => reorder(index, -1)}
                testID={`hr-task-up-${index + 1}`}
              />
              <Button
                label={t("hrMoveTaskDown", { n: index + 1 })}
                kind="outlined"
                icon={ArrowDown}
                disabled={index === tasks.length - 1}
                onPress={() => reorder(index, 1)}
                testID={`hr-task-down-${index + 1}`}
              />
            </View>
            {tasks.length > 1 ? (
              <Button
                label={t("hrRemoveTask", { n: index + 1 })}
                kind="danger"
                icon={Trash2}
                onPress={() => setTasks((all) => all.filter((_, i) => i !== index))}
                testID={`hr-task-remove-${index + 1}`}
              />
            ) : null}
          </View>
        </SectionCard>
      ))}
      {fields.tasks ? <ErrorText>{fields.tasks}</ErrorText> : null}
      <Button
        label={t("hrAddTask")}
        kind="outlined"
        icon={Plus}
        onPress={() => setTasks((all) => [...all, { ...EMPTY_TASK }])}
        testID="hr-add-task"
      />
      {failure && !failure.ok && Object.keys(fields).length === 0 ? (
        <ErrorText testID="hr-template-error">{errorText(failure)}</ErrorText>
      ) : null}
      <Button label={t("save")} busy={busy} onPress={() => void save()} testID="hr-template-save" />
      {template ? (
        <Button
          label={t("delete")}
          kind="danger"
          icon={Trash2}
          onPress={() => {
            setRemoveError("");
            setConfirm(true);
          }}
          testID="hr-template-delete"
        />
      ) : null}
      <Picker
        visible={pickRule !== null}
        title={t("hrTaskWho")}
        options={ASSIGNEE_RULES.map((r) => ({
          key: r,
          label: t(`hrAssignee.${r}` as MessageKey),
          detail: t(`hrAssigneeHelp.${r}` as MessageKey),
        }))}
        selected={pickRule !== null ? (tasks[pickRule]?.rule ?? null) : null}
        onClose={() => setPickRule(null)}
        onSelect={(key) => {
          const index = pickRule;
          setPickRule(null);
          if (key && index !== null) update(index, { rule: key as AssigneeRule });
        }}
        testID="hr-task-rule-picker"
      />
      <Picker
        visible={pickKind !== null}
        title={t("hrEvTaskKind")}
        options={TASK_KINDS.map((k) => ({ key: k, label: t(`hrEvTaskKind.${k}` as MessageKey) }))}
        selected={pickKind !== null ? (tasks[pickKind]?.kind ?? null) : null}
        onClose={() => setPickKind(null)}
        onSelect={(key) => {
          const index = pickKind;
          setPickKind(null);
          if (key && index !== null) update(index, { kind: key as TaskKind });
        }}
        testID="hr-task-kind-picker"
      />
      <Picker
        visible={pickType !== null}
        title={t("hrEvTaskDocumentType")}
        options={(docTypes.data ?? [])
          .filter((x) => x.is_active)
          .map((x) => ({ key: x.id, label: x.name }))}
        selected={pickType !== null ? (tasks[pickType]?.documentType?.id ?? null) : null}
        onClose={() => setPickType(null)}
        onSelect={(key) => {
          const index = pickType;
          setPickType(null);
          const found = (docTypes.data ?? []).find((x) => x.id === key);
          if (found && index !== null)
            update(index, { documentType: { id: found.id, name: found.name } });
        }}
        testID="hr-task-doctype-picker"
      />
      <Picker
        visible={pickEquipment !== null}
        title={t("hrEvTaskEquipmentKind")}
        options={[
          { key: "any", label: t("hrEvTaskEquipmentAny") },
          ...EQUIPMENT_KINDS.map((k) => ({ key: k, label: kindName(k) })),
        ]}
        selected={pickEquipment !== null ? tasks[pickEquipment]?.equipmentKind || "any" : null}
        onClose={() => setPickEquipment(null)}
        onSelect={(key) => {
          const index = pickEquipment;
          setPickEquipment(null);
          if (key && index !== null) update(index, { equipmentKind: key === "any" ? "" : key });
        }}
        testID="hr-task-equipkind-picker"
      />
      <ConfirmDialog
        visible={confirm}
        danger
        title={t("hrDeleteTemplateTitle", { name: template?.name ?? "" })}
        body={t("hrDeleteTemplateBody")}
        confirmLabel={t("delete")}
        busy={busy}
        error={removeError}
        onCancel={() => setConfirm(false)}
        onConfirm={() => void remove()}
        testID="hr-delete-template"
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  pad: { padding: space.lg, gap: space.md },
  form: { gap: space.md },
  chips: { flexDirection: "row", gap: space.xs, alignItems: "center" },
  moves: { flexDirection: "row", gap: space.sm },
});
