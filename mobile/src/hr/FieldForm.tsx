/** Add or change an HR field (hr.field.manage): label, section, type, choices, limits and the
 * switches required, ask when adding an employee, private and employee can edit. A built-in field
 * keeps its key and type. A field with values is made inactive instead of deleted; a choice that
 * is in use is retired, never removed. */
import { hrFieldsCreate, hrFieldsDelete, hrFieldsGet, hrFieldsUpdate } from "@orgflow/api-client";
import { router, useLocalSearchParams } from "expo-router";
import { Plus, RotateCcw, SearchX, Trash2 } from "lucide-react-native";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { errorText, fieldErrors, useLoad, type Outcome } from "../admin/api";
import { flash } from "../admin/flash";
import { t } from "../strings";
import { space } from "../theme";
import {
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorText,
  Notice,
  Picker,
  PickerField,
  Screen,
  SectionCard,
  Skeleton,
  SwitchRow,
  TextField,
  Txt,
} from "../ui";
import { hrCall, loadDefinitions, loadFieldTypes } from "./api";
import { optionValueFor, type FieldDef, type FieldOption, type FieldType } from "./model";

type OptionDraft = FieldOption & { saved: boolean };

type Draft = {
  label: string;
  help: string;
  section: string;
  type: string;
  options: OptionDraft[];
  limits: Record<string, string>;
  required: boolean;
  onboarding: boolean;
  private: boolean;
  selfEdit: boolean;
  active: boolean;
};

const draftOf = (field: FieldDef | null, section: string): Draft => ({
  label: field?.label ?? "",
  help: field?.help_text ?? "",
  section: field?.section_id ?? section,
  type: field?.field_type ?? "text",
  options: (field?.options ?? []).map((o) => ({ ...o, retired: Boolean(o.retired), saved: true })),
  limits: Object.fromEntries(
    Object.entries(field?.validation ?? {}).map(([k, v]) => [k, String(v)]),
  ),
  required: field?.required ?? false,
  onboarding: field?.on_onboarding ?? false,
  private: field?.private ?? false,
  selfEdit: field?.employee_can_edit ?? false,
  active: field?.is_active ?? true,
});

const LIMIT_LABELS: Record<
  string,
  "hrLimitMinLength" | "hrLimitMaxLength" | "hrLimitMin" | "hrLimitMax"
> = {
  min_length: "hrLimitMinLength",
  max_length: "hrLimitMaxLength",
  min: "hrLimitMin",
  max: "hrLimitMax",
};

/** The request body for a draft. Options go only with choice types, limits only the ones the type
 * allows and that are filled in. */
export function bodyOf(draft: Draft, type: FieldType | undefined) {
  const limits: Record<string, string | number> = {};
  for (const key of type?.limits ?? []) {
    const raw = draft.limits[key]?.trim();
    if (!raw) continue;
    limits[key] = key.endsWith("length") ? Number(raw) : raw;
  }
  return {
    label: draft.label.trim(),
    help_text: draft.help.trim(),
    section_id: draft.section,
    field_type: draft.type,
    options: type?.has_options
      ? draft.options.map((o) => ({ value: o.value, label: o.label.trim(), retired: o.retired }))
      : [],
    validation: limits,
    required: draft.required,
    on_onboarding: draft.onboarding,
    private: draft.private,
    employee_can_edit: draft.type === "file" ? false : draft.selfEdit,
    is_active: draft.active,
  };
}

export function FieldForm({ creating }: { creating: boolean }) {
  const { id, section } = useLocalSearchParams<{ id?: string; section?: string }>();
  const field = useLoad(
    () => hrCall<FieldDef>(hrFieldsGet({ path: { field_id: id ?? "" } })),
    id ?? "",
    !creating,
  );
  const definitions = useLoad(() => loadDefinitions({ include_inactive: true }), "definitions");
  const types = useLoad(() => loadFieldTypes(), "types");
  const ready = (creating || field.data) && definitions.data && types.data;
  if (!ready) {
    return (
      <Screen testID="hr-field-form">
        {field.failed || definitions.failed || types.failed ? (
          <EmptyState icon={SearchX} title={t("notFound")} testID="hr-field-missing" />
        ) : (
          <>
            <Skeleton width={220} height={22} />
            <Skeleton width={300} height={52} />
          </>
        )}
      </Screen>
    );
  }
  return (
    <Form
      key={id ?? "new"}
      field={creating ? null : (field.data ?? null)}
      sections={definitions.data?.sections ?? []}
      types={types.data ?? []}
      initialSection={section ?? definitions.data?.sections[0]?.id ?? ""}
    />
  );
}

function Form({
  field,
  sections,
  types,
  initialSection,
}: {
  field: FieldDef | null;
  sections: { id: string; name: string; is_active: boolean }[];
  types: FieldType[];
  initialSection: string;
}) {
  const [draft, setDraft] = useState<Draft>(() => draftOf(field, initialSection));
  const [newOption, setNewOption] = useState("");
  const [pick, setPick] = useState<"section" | "type" | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const [problem, setProblem] = useState<Record<string, string>>({});
  const [confirm, setConfirm] = useState(false);
  const [removeError, setRemoveError] = useState("");
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));
  const fields = fieldErrors(failure);
  const msg = (name: string) => problem[name] ?? fields[name];
  const type = types.find((x) => x.type === draft.type);
  const system = Boolean(field?.is_system);

  function addOption() {
    const label = newOption.trim();
    if (!label) return;
    if (draft.options.some((o) => o.label.trim().toLowerCase() === label.toLowerCase())) {
      setProblem((p) => ({ ...p, options: t("hrOptionDuplicate") }));
      return;
    }
    const value = optionValueFor(label, new Set(draft.options.map((o) => o.value)));
    setProblem((p) => ({ ...p, options: "" }));
    set("options", [...draft.options, { value, label, retired: false, saved: false }]);
    setNewOption("");
  }

  async function save() {
    const issues: Record<string, string> = {};
    if (!draft.label.trim()) issues.label = t("hrFieldLabelRequired");
    if (!draft.section) issues.section_id = t("hrFieldSectionRequired");
    if (type?.has_options && draft.options.filter((o) => !o.retired).length === 0)
      issues.options = t("hrOptionsRequired");
    setProblem(issues);
    if (Object.keys(issues).length) return;
    setBusy(true);
    setFailure(null);
    const body = bodyOf(draft, type);
    const result = field
      ? await hrCall<unknown>(hrFieldsUpdate({ path: { field_id: field.id }, body }))
      : await hrCall<unknown>(hrFieldsCreate({ body }));
    setBusy(false);
    if (!result.ok) {
      setFailure(result);
      return;
    }
    flash(field ? t("hrFieldSaved") : t("hrFieldAdded"));
    router.back();
  }

  async function remove() {
    if (!field) return;
    setBusy(true);
    setRemoveError("");
    const result = await hrCall<unknown>(hrFieldsDelete({ path: { field_id: field.id } }));
    setBusy(false);
    if (!result.ok) {
      setRemoveError(errorText(result));
      return;
    }
    setConfirm(false);
    flash(t("hrFieldDeleted"));
    router.back();
  }

  return (
    <Screen testID="hr-field-form">
      {system ? <Notice testID="hr-field-system">{t("hrBuiltInNote")}</Notice> : null}
      <SectionCard title={t("hrFieldBasics")}>
        <View style={styles.form}>
          <TextField
            label={t("hrFieldLabel")}
            value={draft.label}
            onChangeText={(v) => set("label", v)}
            error={msg("label")}
            testID="hr-field-label"
          />
          <TextField
            label={t("hrFieldHelp")}
            value={draft.help}
            onChangeText={(v) => set("help", v)}
            helper={t("hrFieldHelpHint")}
            error={msg("help_text")}
            testID="hr-field-help"
          />
          <PickerField
            label={t("hrFieldSection")}
            value={sections.find((s) => s.id === draft.section)?.name}
            placeholder={t("choose")}
            onPress={() => setPick("section")}
            error={msg("section_id")}
            testID="hr-field-section"
          />
          <PickerField
            label={t("hrFieldType")}
            value={type?.label}
            placeholder={t("choose")}
            disabled={system}
            helper={system ? t("hrTypeLocked") : undefined}
            onPress={() => setPick("type")}
            error={msg("field_type")}
            testID="hr-field-type"
          />
        </View>
      </SectionCard>

      {type?.has_options ? (
        <SectionCard title={t("hrOptions")} testID="hr-options">
          <View style={styles.form}>
            <Txt variant="secondary" tone="secondary">
              {t("hrOptionsHelp")}
            </Txt>
            {draft.options.map((o, index) => (
              <View key={o.value} style={styles.option}>
                <View style={styles.flex}>
                  <TextField
                    label={
                      o.retired
                        ? `${t("hrOption", { n: index + 1 })} ${t("hrRetiredMark")}`
                        : t("hrOption", { n: index + 1 })
                    }
                    value={o.label}
                    onChangeText={(v) =>
                      set(
                        "options",
                        draft.options.map((x) => (x.value === o.value ? { ...x, label: v } : x)),
                      )
                    }
                    testID={`hr-option-${o.value}`}
                  />
                </View>
                {o.saved ? (
                  <Button
                    label={o.retired ? t("hrRestore") : t("hrRetire")}
                    kind="outlined"
                    icon={o.retired ? RotateCcw : Trash2}
                    fullWidth={false}
                    onPress={() =>
                      set(
                        "options",
                        draft.options.map((x) =>
                          x.value === o.value ? { ...x, retired: !x.retired } : x,
                        ),
                      )
                    }
                    testID={`hr-option-retire-${o.value}`}
                  />
                ) : (
                  <Button
                    label={t("hrRemove")}
                    kind="outlined"
                    icon={Trash2}
                    fullWidth={false}
                    onPress={() =>
                      set(
                        "options",
                        draft.options.filter((x) => x.value !== o.value),
                      )
                    }
                    testID={`hr-option-remove-${o.value}`}
                  />
                )}
              </View>
            ))}
            <TextField
              label={t("hrNewOption")}
              value={newOption}
              onChangeText={setNewOption}
              onSubmitEditing={addOption}
              returnKeyType="done"
              error={msg("options")}
              testID="hr-new-option"
            />
            <Button
              label={t("hrAddOption")}
              kind="tonal"
              icon={Plus}
              missing={!newOption.trim() ? t("missingOption") : null}
              onPress={addOption}
              testID="hr-add-option"
            />
          </View>
        </SectionCard>
      ) : null}

      {type && type.limits.length ? (
        <SectionCard title={t("hrLimits")}>
          <View style={styles.form}>
            {type.limits.map((key) => (
              <TextField
                key={key}
                label={t(LIMIT_LABELS[key] ?? "hrLimitMax")}
                value={draft.limits[key] ?? ""}
                onChangeText={(v) => set("limits", { ...draft.limits, [key]: v })}
                keyboardType="numbers-and-punctuation"
                error={msg("validation")}
                testID={`hr-limit-${key}`}
              />
            ))}
          </View>
        </SectionCard>
      ) : null}

      <SectionCard title={t("hrFieldRules")}>
        <View style={styles.form}>
          <SwitchRow
            label={t("hrRequired")}
            help={t("hrRequiredHelp")}
            value={draft.required}
            onChange={(v) => set("required", v)}
            testID="hr-field-required"
          />
          <SwitchRow
            label={t("hrOnOnboarding")}
            help={t("hrOnOnboardingHelp")}
            value={draft.onboarding}
            onChange={(v) => set("onboarding", v)}
            testID="hr-field-onboarding"
          />
          <SwitchRow
            label={t("hrPrivateField")}
            help={t("hrPrivateFieldHelp")}
            value={draft.private}
            onChange={(v) => set("private", v)}
            testID="hr-field-private"
          />
          {draft.type === "file" ? null : (
            <SwitchRow
              label={t("hrSelfEdit")}
              help={t("hrSelfEditHelp")}
              value={draft.selfEdit}
              onChange={(v) => set("selfEdit", v)}
              testID="hr-field-selfedit"
            />
          )}
          {field ? (
            <SwitchRow
              label={t("hrFieldActive")}
              help={t("hrFieldActiveHelp")}
              value={draft.active}
              onChange={(v) => set("active", v)}
              testID="hr-field-active"
            />
          ) : null}
        </View>
      </SectionCard>

      {failure && !failure.ok && Object.keys(fields).length === 0 ? (
        <ErrorText testID="hr-field-error">{errorText(failure)}</ErrorText>
      ) : null}
      <Button label={t("save")} busy={busy} onPress={() => void save()} testID="hr-field-save" />
      {field && !system ? (
        <Button
          label={t("delete")}
          kind="danger"
          icon={Trash2}
          onPress={() => {
            setRemoveError("");
            setConfirm(true);
          }}
          testID="hr-field-delete"
        />
      ) : null}

      <Picker
        visible={pick === "section"}
        title={t("hrFieldSection")}
        options={sections
          .filter((s) => s.is_active || s.id === draft.section)
          .map((s) => ({ key: s.id, label: s.name }))}
        selected={draft.section || null}
        onClose={() => setPick(null)}
        onSelect={(key) => {
          setPick(null);
          if (key) set("section", key);
        }}
        testID="hr-field-section-picker"
      />
      <Picker
        visible={pick === "type"}
        title={t("hrFieldType")}
        options={types.map((x) => ({ key: x.type, label: x.label }))}
        selected={draft.type}
        onClose={() => setPick(null)}
        onSelect={(key) => {
          setPick(null);
          if (key)
            setDraft((d) => ({
              ...d,
              type: key,
              limits: {},
              selfEdit: key === "file" ? false : d.selfEdit,
            }));
        }}
        testID="hr-field-type-picker"
      />
      <ConfirmDialog
        visible={confirm}
        danger
        title={t("hrDeleteFieldTitle", { name: field?.label ?? "" })}
        body={t("hrDeleteFieldBody")}
        confirmLabel={t("delete")}
        busy={busy}
        error={removeError}
        onCancel={() => setConfirm(false)}
        onConfirm={() => void remove()}
        testID="hr-delete-field"
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  form: { gap: space.md },
  flex: { flex: 1 },
  option: { flexDirection: "row", alignItems: "flex-end", gap: space.sm },
});
