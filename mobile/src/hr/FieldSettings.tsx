/** HR field settings (hr.field.manage): sections and the fields in them. Each field has a type,
 * required, "ask when adding an employee", private and "employee can edit" switches. Order is
 * changed with up and down buttons. Built-in fields keep their key and type and carry a lock. */
import {
  hrFieldsReorder,
  hrSectionsCreate,
  hrSectionsDelete,
  hrSectionsReorder,
  hrSectionsUpdate,
} from "@orgflow/api-client";
import { router, useFocusEffect } from "expo-router";
import { ArrowDown, ArrowUp, LayoutList, Lock, Pencil, Plus } from "lucide-react-native";
import { useCallback, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { errorText, fieldErrors, useLoad, type Outcome } from "../admin/api";
import { flash, takeFlash } from "../admin/flash";
import { FormSheet } from "../admin/QuickCreate";
import { t } from "../strings";
import { space, touch, useTheme } from "../theme";
import {
  Button,
  Chip,
  ConfirmDialog,
  EmptyState,
  ErrorText,
  ListGroup,
  ListRow,
  Screen,
  SectionCard,
  SkeletonRows,
  Snackbar,
  StatusPill,
  SwitchRow,
  TextField,
  Txt,
} from "../ui";
import { hrCall, loadDefinitions, loadFieldTypes } from "./api";
import type { FieldDef, SectionDef } from "./model";

/** Moves ``id`` by ``by`` places in ``ids`` (the list is returned unchanged at the ends). */
export function moved(ids: string[], id: string, by: -1 | 1): string[] {
  const index = ids.indexOf(id);
  const target = index + by;
  if (index < 0 || target < 0 || target >= ids.length) return ids;
  const next = [...ids];
  next.splice(index, 1);
  next.splice(target, 0, id);
  return next;
}

function MoveButtons({
  label,
  first,
  last,
  onUp,
  onDown,
  id,
}: {
  label: string;
  first: boolean;
  last: boolean;
  onUp: () => void;
  onDown: () => void;
  id: string;
}) {
  const theme = useTheme();
  const button = (
    kind: "up" | "down",
    disabled: boolean,
    onPress: () => void,
    Icon: typeof ArrowUp,
  ) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t(kind === "up" ? "hrMoveUp" : "hrMoveDown", { name: label })}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      android_ripple={{ color: theme.ripple, borderless: true }}
      style={styles.move}
      testID={`hr-${kind}-${id}`}
    >
      <Icon size={20} strokeWidth={1.75} color={disabled ? theme.border : theme.textSecondary} />
    </Pressable>
  );
  return (
    <View style={styles.moves}>
      {button("up", first, onUp, ArrowUp)}
      {button("down", last, onDown, ArrowDown)}
    </View>
  );
}

export function FieldSettings() {
  const loaded = useLoad(() => loadDefinitions({ include_inactive: true }), "definitions");
  const types = useLoad(() => loadFieldTypes(), "types");
  const [message, setMessage] = useState("");
  const [problem, setProblem] = useState("");
  const [section, setSection] = useState<SectionDef | "new" | null>(null);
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

  const typeLabel = useMemo(
    () => new Map((types.data ?? []).map((x) => [x.type, x.label])),
    [types.data],
  );
  const sections = useMemo(
    () => [...(loaded.data?.sections ?? [])].sort((a, b) => a.order - b.order),
    [loaded.data],
  );
  const fieldsOf = (sectionId: string): FieldDef[] =>
    (loaded.data?.fields ?? [])
      .filter((f) => f.section_id === sectionId)
      .sort((a, b) => a.order - b.order);

  async function reorderFields(sectionId: string, ids: string[]) {
    setProblem("");
    const result = await hrCall<unknown>(hrFieldsReorder({ body: { section_id: sectionId, ids } }));
    if (!result.ok) setProblem(errorText(result));
    reload();
  }

  async function reorderSections(ids: string[]) {
    setProblem("");
    const result = await hrCall<unknown>(hrSectionsReorder({ body: { ids } }));
    if (!result.ok) setProblem(errorText(result));
    reload();
  }

  const sectionIds = sections.map((x) => x.id);
  return (
    <Screen
      testID="hr-fields"
      overlay={<Snackbar message={message} onDismiss={() => setMessage("")} />}
    >
      <Txt variant="secondary" tone="secondary">
        {t("hrFieldsIntro")}
      </Txt>
      <Button
        label={t("hrAddSection")}
        icon={Plus}
        kind="tonal"
        onPress={() => setSection("new")}
        testID="hr-add-section"
      />
      {problem ? <ErrorText testID="hr-fields-error">{problem}</ErrorText> : null}
      {!loaded.data ? (
        loaded.failed ? (
          <View style={styles.pad}>
            <ErrorText testID="hr-fields-load-error">{t("loadFailed")}</ErrorText>
            <Button label={t("retry")} kind="outlined" onPress={reload} />
          </View>
        ) : (
          <SkeletonRows count={4} />
        )
      ) : sections.length === 0 ? (
        <SectionCard>
          <EmptyState icon={LayoutList} title={t("hrNoSections")} testID="hr-fields-empty" />
        </SectionCard>
      ) : (
        sections.map((s, index) => {
          const fields = fieldsOf(s.id);
          const ids = fields.map((f) => f.id);
          return (
            <SectionCard
              key={s.id}
              title={s.is_active ? s.name : `${s.name} ${t("hrInactiveMark")}`}
              padded={false}
              testID={`hr-settings-section-${s.key}`}
            >
              <View style={styles.sectionTools}>
                <MoveButtons
                  id={`section-${s.key}`}
                  label={s.name}
                  first={index === 0}
                  last={index === sections.length - 1}
                  onUp={() => void reorderSections(moved(sectionIds, s.id, -1))}
                  onDown={() => void reorderSections(moved(sectionIds, s.id, 1))}
                />
                <Button
                  label={t("hrEditSection")}
                  kind="text"
                  icon={Pencil}
                  fullWidth={false}
                  onPress={() => setSection(s)}
                  testID={`hr-edit-section-${s.key}`}
                />
                <Button
                  label={t("hrAddField")}
                  kind="text"
                  icon={Plus}
                  fullWidth={false}
                  onPress={() =>
                    router.push({ pathname: "/hr/field/new", params: { section: s.id } })
                  }
                  testID={`hr-add-field-${s.key}`}
                />
              </View>
              {fields.length === 0 ? (
                <Txt variant="secondary" tone="muted" style={styles.empty}>
                  {t("hrSectionEmpty")}
                </Txt>
              ) : (
                <ListGroup>
                  {fields.map((f, i) => (
                    <ListRow
                      key={f.id}
                      title={f.label}
                      subtitle={[
                        typeLabel.get(f.field_type) ?? f.field_type,
                        f.required ? t("hrFlagRequired") : "",
                        f.on_onboarding ? t("hrFlagOnboarding") : "",
                        f.private ? t("hrPrivate") : "",
                        f.employee_can_edit ? t("hrFlagSelfEdit") : "",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                      trailing={
                        <View style={styles.trailing}>
                          {f.is_system ? <Chip icon={Lock} label={t("hrBuiltIn")} /> : null}
                          {f.is_active ? null : <StatusPill label={t("inactive")} tone="neutral" />}
                          <MoveButtons
                            id={`field-${f.key}`}
                            label={f.label}
                            first={i === 0}
                            last={i === fields.length - 1}
                            onUp={() => void reorderFields(s.id, moved(ids, f.id, -1))}
                            onDown={() => void reorderFields(s.id, moved(ids, f.id, 1))}
                          />
                        </View>
                      }
                      chevron={false}
                      onPress={() =>
                        router.push({ pathname: "/hr/field/[id]", params: { id: f.id } })
                      }
                      testID={`hr-field-row-${f.key}`}
                    />
                  ))}
                </ListGroup>
              )}
            </SectionCard>
          );
        })
      )}
      <SectionSheet
        key={section === "new" ? "new" : (section?.id ?? "closed")}
        visible={section !== null}
        section={section === "new" ? null : section}
        onClose={() => setSection(null)}
        onSaved={(text) => {
          setSection(null);
          flash(text);
          setMessage(text);
          reload();
        }}
      />
    </Screen>
  );
}

function SectionSheet({
  visible,
  section,
  onClose,
  onSaved,
}: {
  visible: boolean;
  section: SectionDef | null;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [name, setName] = useState(section?.name ?? "");
  const [active, setActive] = useState(section?.is_active ?? true);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const [problem, setProblem] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [removeError, setRemoveError] = useState("");
  const fields = fieldErrors(failure);

  async function save() {
    if (!name.trim()) {
      setProblem(t("hrSectionNameRequired"));
      return;
    }
    setProblem("");
    setBusy(true);
    setFailure(null);
    const result = section
      ? await hrCall<unknown>(
          hrSectionsUpdate({
            path: { section_id: section.id },
            body: { name: name.trim(), is_active: active },
          }),
        )
      : await hrCall<unknown>(hrSectionsCreate({ body: { name: name.trim() } }));
    setBusy(false);
    if (!result.ok) {
      setFailure(result);
      return;
    }
    onSaved(section ? t("hrSectionSaved") : t("hrSectionAdded"));
  }

  async function remove() {
    if (!section) return;
    setBusy(true);
    setRemoveError("");
    const result = await hrCall<unknown>(hrSectionsDelete({ path: { section_id: section.id } }));
    setBusy(false);
    if (!result.ok) {
      setRemoveError(errorText(result));
      return;
    }
    setConfirm(false);
    onSaved(t("hrSectionDeleted"));
  }

  return (
    <FormSheet
      visible={visible}
      title={section ? t("hrEditSection") : t("hrAddSection")}
      onClose={onClose}
      testID="hr-section-sheet"
    >
      <TextField
        label={t("hrSectionName")}
        value={name}
        onChangeText={setName}
        error={problem || fields.name}
        testID="hr-section-name"
      />
      {section ? (
        <SwitchRow
          label={t("hrSectionActive")}
          help={t("hrSectionActiveHelp")}
          value={active}
          onChange={setActive}
          testID="hr-section-active"
        />
      ) : null}
      {failure && !failure.ok && Object.keys(fields).length === 0 ? (
        <ErrorText testID="hr-section-error">{errorText(failure)}</ErrorText>
      ) : null}
      <View style={styles.sheetActions}>
        {section ? (
          <Button
            label={t("delete")}
            kind="danger"
            fullWidth={false}
            onPress={() => {
              setRemoveError("");
              setConfirm(true);
            }}
            testID="hr-section-delete"
          />
        ) : null}
        <Button
          label={t("cancel")}
          kind="text"
          fullWidth={false}
          onPress={onClose}
          testID="hr-section-cancel"
        />
        <Button
          label={t("save")}
          fullWidth={false}
          busy={busy}
          onPress={() => void save()}
          testID="hr-section-save"
        />
      </View>
      <ConfirmDialog
        visible={confirm}
        danger
        title={t("hrDeleteSectionTitle", { name: section?.name ?? "" })}
        body={t("hrDeleteSectionBody")}
        confirmLabel={t("delete")}
        busy={busy}
        error={removeError}
        onCancel={() => setConfirm(false)}
        onConfirm={() => void remove()}
        testID="hr-delete-section"
      />
    </FormSheet>
  );
}

const styles = StyleSheet.create({
  pad: { padding: space.lg, gap: space.md },
  empty: { padding: space.lg },
  sectionTools: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: space.xs,
    paddingHorizontal: space.sm,
  },
  trailing: { flexDirection: "row", alignItems: "center", gap: space.xs },
  moves: { flexDirection: "row" },
  move: { width: touch - 8, height: touch - 8, alignItems: "center", justifyContent: "center" },
  sheetActions: { flexDirection: "row", justifyContent: "flex-end", gap: space.sm },
});
