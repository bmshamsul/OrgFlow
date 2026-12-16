/** Salary components and structures (payroll.component.manage, payroll.structure.manage): the lists
 * are readable by the people who assign salaries and run payroll; creating, editing and deleting
 * need the manage permission. */
import {
  payrollComponentsCreate,
  payrollComponentsDelete,
  payrollComponentsGet,
  payrollComponentsUpdate,
  payrollStructuresCreate,
  payrollStructuresDelete,
  payrollStructuresGet,
  payrollStructuresUpdate,
} from "@orgflow/api-client";
import { Layers, Plus, Trash2, X } from "lucide-react-native";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { errorText, fieldErrors, useLoad, type Outcome } from "../admin/api";
import { flash, takeFlash } from "../admin/flash";
import { useSession } from "../SessionContext";
import { t } from "../strings";
import { space, touch, useTheme } from "../theme";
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
  Txt,
} from "../ui";
import { payrollAccess } from "./access";
import { loadComponents, loadStructures, payCall } from "./api";
import {
  CALCULATIONS,
  calculationLabel,
  plain,
  type Calculation,
  type Component,
  type ComponentKind,
  type Structure,
} from "./model";

const kindLabel = (kind: string): string =>
  kind === "earning" ? t("payKindEarning") : t("payKindDeduction");

/** Flash messages and reload after coming back from a form. */
function useReturn(reload: () => void) {
  const [message, setMessage] = useState("");
  const seen = useRef(false);
  useFocusEffect(
    useCallback(() => {
      const saved = takeFlash();
      if (saved) setMessage(saved);
      if (seen.current) reload();
      seen.current = true;
    }, [reload]),
  );
  return [message, setMessage] as const;
}

// --- components ---------------------------------------------------------------------------------

export function ComponentList() {
  const { me } = useSession();
  const access = payrollAccess(me);
  const loaded = useLoad(() => loadComponents(true), "components");
  const [message, setMessage] = useReturn(loaded.reload);
  return (
    <Screen
      testID="payroll-components"
      overlay={
        <>
          {access.manageComponents ? (
            <Fab
              label={t("payComponentNew")}
              icon={Plus}
              onPress={() => router.push("/payroll/component/new")}
              testID="add-component"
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
              <ErrorText>{t("loadFailed")}</ErrorText>
              <Button label={t("retry")} kind="outlined" onPress={loaded.reload} />
            </View>
          ) : (
            <SkeletonRows count={4} />
          )
        ) : loaded.data.length === 0 ? (
          <EmptyState icon={Layers} title={t("payNoComponents")} testID="components-empty" />
        ) : (
          <ListGroup>
            {loaded.data.map((c) => (
              <ListRow
                key={c.id}
                title={`${c.name} (${c.code})`}
                subtitle={t("payComponentSummary", {
                  kind: kindLabel(c.kind),
                  calculation: calculationLabel(c.calculation),
                })}
                trailing={
                  c.is_active ? undefined : (
                    <StatusPill label={t("payComponentInactive")} tone="neutral" />
                  )
                }
                onPress={
                  access.manageComponents
                    ? () =>
                        router.push({ pathname: "/payroll/component/[id]", params: { id: c.id } })
                    : undefined
                }
                testID={`component-${c.code}`}
              />
            ))}
          </ListGroup>
        )}
      </SectionCard>
    </Screen>
  );
}

type ComponentDraft = {
  code: string;
  name: string;
  kind: ComponentKind;
  calculation: Calculation;
  default_amount: string;
  default_percent: string;
  taxable: boolean;
  is_active: boolean;
  order: string;
};

const EMPTY_COMPONENT: ComponentDraft = {
  code: "",
  name: "",
  kind: "earning",
  calculation: "fixed",
  default_amount: "",
  default_percent: "",
  taxable: false,
  is_active: true,
  order: "0",
};

const draftOfComponent = (c: Component): ComponentDraft => ({
  code: c.code,
  name: c.name,
  kind: c.kind,
  calculation: c.calculation,
  default_amount: c.default_amount === null ? "" : plain(c.default_amount),
  default_percent: c.default_percent === null ? "" : plain(c.default_percent),
  taxable: c.taxable,
  is_active: c.is_active,
  order: String(c.order),
});

export function ComponentForm({ creating }: { creating: boolean }) {
  const { id } = useLocalSearchParams<{ id: string }>();
  const loaded = useLoad(
    () => payCall<Component>(payrollComponentsGet({ path: { component_id: String(id) } })),
    String(id ?? ""),
    !creating,
  );
  return (
    <Screen testID="component-form">
      {creating ? (
        <ComponentBody initial={EMPTY_COMPONENT} creating />
      ) : loaded.data ? (
        <ComponentBody initial={draftOfComponent(loaded.data)} creating={false} id={String(id)} />
      ) : loaded.failed ? (
        <ErrorText>{t("loadFailed")}</ErrorText>
      ) : (
        <Skeleton height={160} />
      )}
    </Screen>
  );
}

function ComponentBody({
  initial,
  creating,
  id,
}: {
  initial: ComponentDraft;
  creating: boolean;
  id?: string;
}) {
  const [d, setD] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [kindOpen, setKindOpen] = useState(false);
  const [calcOpen, setCalcOpen] = useState(false);
  const fields = fieldErrors(failure);
  const set = <K extends keyof ComponentDraft>(key: K, value: ComponentDraft[K]) =>
    setD((s) => ({ ...s, [key]: value }));
  const percent = d.calculation === "percent_of_basic";

  async function save() {
    setBusy(true);
    setFailure(null);
    const body = {
      code: d.code.trim(),
      name: d.name.trim(),
      kind: d.kind,
      calculation: d.calculation,
      default_amount: percent || d.default_amount.trim() === "" ? null : d.default_amount.trim(),
      default_percent:
        !percent || d.default_percent.trim() === "" ? null : d.default_percent.trim(),
      taxable: d.taxable,
      is_active: d.is_active,
      order: Number.parseInt(d.order, 10) || 0,
    };
    const result = await payCall<Component>(
      creating
        ? payrollComponentsCreate({ body })
        : payrollComponentsUpdate({ path: { component_id: id ?? "" }, body }),
    );
    setBusy(false);
    if (!result.ok) {
      setFailure(result);
      return;
    }
    flash(t("payComponentSaved"));
    router.back();
  }

  async function remove() {
    setBusy(true);
    setDeleteError("");
    const result = await payCall<unknown>(
      payrollComponentsDelete({ path: { component_id: id ?? "" } }),
    );
    setBusy(false);
    if (!result.ok) {
      setDeleteError(errorText(result));
      return;
    }
    setConfirm(false);
    flash(t("payComponentDeleted"));
    router.back();
  }

  return (
    <>
      <TextField
        label={t("payComponentName")}
        value={d.name}
        onChangeText={(v) => set("name", v)}
        error={fields.name}
        testID="component-name"
      />
      <TextField
        label={t("payComponentCode")}
        value={d.code}
        onChangeText={(v) => set("code", v)}
        autoCapitalize="characters"
        error={fields.code}
        testID="component-code"
      />
      <PickerField
        label={t("payComponentKind")}
        value={kindLabel(d.kind)}
        onPress={() => setKindOpen(true)}
        error={fields.kind}
        testID="component-kind"
      />
      <PickerField
        label={t("payComponentCalc")}
        value={calculationLabel(d.calculation)}
        onPress={() => setCalcOpen(true)}
        error={fields.calculation}
        testID="component-calculation"
      />
      {percent ? (
        <TextField
          label={t("payComponentPercent")}
          value={d.default_percent}
          onChangeText={(v) => set("default_percent", v)}
          keyboardType="decimal-pad"
          error={fields.default_percent}
          testID="component-percent"
        />
      ) : (
        <TextField
          label={t("payComponentAmount")}
          value={d.default_amount}
          onChangeText={(v) => set("default_amount", v)}
          keyboardType="decimal-pad"
          error={fields.default_amount}
          testID="component-amount"
        />
      )}
      <TextField
        label={t("payComponentOrder")}
        value={d.order}
        onChangeText={(v) => set("order", v)}
        keyboardType="number-pad"
        error={fields.order}
        testID="component-order"
      />
      <SwitchRow
        label={t("payComponentTaxable")}
        value={d.taxable}
        onChange={(v) => set("taxable", v)}
        testID="component-taxable"
      />
      {!creating ? (
        <SwitchRow
          label={t("payComponentActive")}
          value={d.is_active}
          onChange={(v) => set("is_active", v)}
          testID="component-active"
        />
      ) : null}
      {failure && !failure.ok && Object.keys(fields).length === 0 ? (
        <ErrorText testID="component-error">{errorText(failure)}</ErrorText>
      ) : null}
      <Button label={t("save")} busy={busy} onPress={() => void save()} testID="component-save" />
      {!creating ? (
        <Button
          label={t("payComponentDelete")}
          kind="danger"
          icon={Trash2}
          onPress={() => {
            setDeleteError("");
            setConfirm(true);
          }}
          testID="component-delete"
        />
      ) : null}
      <Picker
        visible={kindOpen}
        title={t("payComponentKind")}
        options={[
          { key: "earning", label: t("payKindEarning") },
          { key: "deduction", label: t("payKindDeduction") },
        ]}
        selected={d.kind}
        onSelect={(key) => {
          if (key) set("kind", key as ComponentKind);
          setKindOpen(false);
        }}
        onClose={() => setKindOpen(false)}
        testID="component-kind-picker"
      />
      <Picker
        visible={calcOpen}
        title={t("payComponentCalc")}
        options={CALCULATIONS.map((c) => ({ key: c, label: calculationLabel(c) }))}
        selected={d.calculation}
        onSelect={(key) => {
          if (key) set("calculation", key as Calculation);
          setCalcOpen(false);
        }}
        onClose={() => setCalcOpen(false)}
        testID="component-calc-picker"
      />
      <ConfirmDialog
        visible={confirm}
        title={t("payComponentDeleteTitle", { name: d.name })}
        body={t("payComponentDeleteBody")}
        confirmLabel={t("delete")}
        danger
        busy={busy}
        error={deleteError}
        onConfirm={() => void remove()}
        onCancel={() => setConfirm(false)}
        testID="component-confirm"
      />
    </>
  );
}

// --- structures ---------------------------------------------------------------------------------

export function StructureList() {
  const { me } = useSession();
  const access = payrollAccess(me);
  const loaded = useLoad(() => loadStructures(true), "structures");
  const [message, setMessage] = useReturn(loaded.reload);
  return (
    <Screen
      testID="payroll-structures"
      overlay={
        <>
          {access.manageStructures ? (
            <Fab
              label={t("payStructureNew")}
              icon={Plus}
              onPress={() => router.push("/payroll/structure/new")}
              testID="add-structure"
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
              <ErrorText>{t("loadFailed")}</ErrorText>
              <Button label={t("retry")} kind="outlined" onPress={loaded.reload} />
            </View>
          ) : (
            <SkeletonRows count={3} />
          )
        ) : loaded.data.length === 0 ? (
          <EmptyState icon={Layers} title={t("payNoStructures")} testID="structures-empty" />
        ) : (
          <ListGroup>
            {loaded.data.map((s) => (
              <ListRow
                key={s.id}
                title={s.name}
                subtitle={
                  s.lines.length === 1
                    ? t("payStructureLineOne")
                    : t("payStructureLineCount", { count: s.lines.length })
                }
                trailing={
                  s.is_active ? undefined : (
                    <StatusPill label={t("payStructureInactive")} tone="neutral" />
                  )
                }
                onPress={
                  access.manageStructures
                    ? () =>
                        router.push({ pathname: "/payroll/structure/[id]", params: { id: s.id } })
                    : undefined
                }
                testID={`structure-${s.id}`}
              />
            ))}
          </ListGroup>
        )}
      </SectionCard>
    </Screen>
  );
}

type LineDraft = { componentId: string; amount: string; percent: string };
type StructureDraft = {
  name: string;
  description: string;
  is_active: boolean;
  lines: LineDraft[];
};

const draftOfStructure = (s: Structure): StructureDraft => ({
  name: s.name,
  description: s.description,
  is_active: s.is_active,
  lines: s.lines.map((l) => ({
    componentId: l.component.id,
    amount: l.amount === null ? "" : plain(l.amount),
    percent: l.percent === null ? "" : plain(l.percent),
  })),
});

export function StructureForm({ creating }: { creating: boolean }) {
  const { id } = useLocalSearchParams<{ id: string }>();
  const loaded = useLoad(
    () => payCall<Structure>(payrollStructuresGet({ path: { structure_id: String(id) } })),
    String(id ?? ""),
    !creating,
  );
  const components = useLoad(() => loadComponents(false), "structure-components");
  return (
    <Screen testID="structure-form">
      {!components.data ? (
        components.failed ? (
          <ErrorText>{t("loadFailed")}</ErrorText>
        ) : (
          <Skeleton height={160} />
        )
      ) : creating ? (
        <StructureBody
          initial={{ name: "", description: "", is_active: true, lines: [] }}
          creating
          components={components.data}
        />
      ) : loaded.data ? (
        <StructureBody
          initial={draftOfStructure(loaded.data)}
          creating={false}
          id={String(id)}
          components={components.data}
        />
      ) : loaded.failed ? (
        <ErrorText>{t("loadFailed")}</ErrorText>
      ) : (
        <Skeleton height={160} />
      )}
    </Screen>
  );
}

function StructureBody({
  initial,
  creating,
  id,
  components,
}: {
  initial: StructureDraft;
  creating: boolean;
  id?: string;
  components: Component[];
}) {
  const theme = useTheme();
  const [d, setD] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const [adding, setAdding] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const fields = fieldErrors(failure);
  const byId = new Map(components.map((c) => [c.id, c]));
  const free = components.filter((c) => !d.lines.some((l) => l.componentId === c.id));
  const setLine = (index: number, patch: Partial<LineDraft>) =>
    setD((s) => ({
      ...s,
      lines: s.lines.map((l, i) => (i === index ? { ...l, ...patch } : l)),
    }));

  async function save() {
    setBusy(true);
    setFailure(null);
    const body = {
      name: d.name.trim(),
      description: d.description.trim(),
      is_active: d.is_active,
      lines: d.lines.map((l) => {
        const component = byId.get(l.componentId);
        const percent = component?.calculation === "percent_of_basic";
        return {
          component_id: l.componentId,
          amount: percent || l.amount.trim() === "" ? null : l.amount.trim(),
          percent: !percent || l.percent.trim() === "" ? null : l.percent.trim(),
        };
      }),
    };
    const result = await payCall<Structure>(
      creating
        ? payrollStructuresCreate({ body })
        : payrollStructuresUpdate({ path: { structure_id: id ?? "" }, body }),
    );
    setBusy(false);
    if (!result.ok) {
      setFailure(result);
      return;
    }
    flash(t("payStructureSaved"));
    router.back();
  }

  async function remove() {
    setBusy(true);
    setDeleteError("");
    const result = await payCall<unknown>(
      payrollStructuresDelete({ path: { structure_id: id ?? "" } }),
    );
    setBusy(false);
    if (!result.ok) {
      setDeleteError(errorText(result));
      return;
    }
    setConfirm(false);
    flash(t("payStructureDeleted"));
    router.back();
  }

  return (
    <>
      <TextField
        label={t("payStructureName")}
        value={d.name}
        onChangeText={(v) => setD((s) => ({ ...s, name: v }))}
        error={fields.name}
        testID="structure-name"
      />
      <TextField
        label={t("payStructureDescription")}
        value={d.description}
        onChangeText={(v) => setD((s) => ({ ...s, description: v }))}
        error={fields.description}
        testID="structure-description"
      />
      {!creating ? (
        <SwitchRow
          label={t("payStructureActive")}
          value={d.is_active}
          onChange={(v) => setD((s) => ({ ...s, is_active: v }))}
          testID="structure-active"
        />
      ) : null}
      <Txt variant="label" tone="secondary">
        {t("payStructureLines")}
      </Txt>
      {d.lines.length === 0 ? (
        <Txt variant="secondary" tone="muted" testID="structure-no-lines">
          {t("payStructureNoLines")}
        </Txt>
      ) : null}
      {d.lines.map((line, index) => {
        const component = byId.get(line.componentId);
        const percent = component?.calculation === "percent_of_basic";
        const name = component?.name ?? line.componentId;
        return (
          <View
            key={line.componentId}
            style={[styles.line, { borderColor: theme.border, backgroundColor: theme.surface }]}
            testID={`structure-line-${component?.code ?? index}`}
          >
            <View style={styles.lineHead}>
              <View style={styles.flex}>
                <Txt variant="cardTitle">{name}</Txt>
                <Txt variant="secondary" tone="secondary">
                  {component
                    ? `${kindLabel(component.kind)}, ${calculationLabel(component.calculation)}`
                    : ""}
                </Txt>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("payStructureRemoveLine", { name })}
                onPress={() =>
                  setD((s) => ({ ...s, lines: s.lines.filter((_, i) => i !== index) }))
                }
                style={styles.remove}
                testID={`structure-remove-${component?.code ?? index}`}
              >
                <X size={20} strokeWidth={1.75} color={theme.textSecondary} />
              </Pressable>
            </View>
            <TextField
              label={percent ? t("payStructurePercent") : t("payStructureAmount")}
              value={percent ? line.percent : line.amount}
              onChangeText={(v) => setLine(index, percent ? { percent: v } : { amount: v })}
              keyboardType="decimal-pad"
              helper={t("payStructureDefault")}
              error={fields[`lines.${index}.${percent ? "percent" : "amount"}`]}
              testID={`structure-value-${component?.code ?? index}`}
            />
          </View>
        );
      })}
      {fields.lines ? <ErrorText>{fields.lines}</ErrorText> : null}
      <Button
        label={t("payStructureAddLine")}
        icon={Plus}
        kind="tonal"
        onPress={() => setAdding(true)}
        testID="structure-add-line"
      />
      {failure && !failure.ok && Object.keys(fields).length === 0 ? (
        <ErrorText testID="structure-error">{errorText(failure)}</ErrorText>
      ) : null}
      <Button label={t("save")} busy={busy} onPress={() => void save()} testID="structure-save" />
      {!creating ? (
        <Button
          label={t("payStructureDelete")}
          kind="danger"
          icon={Trash2}
          onPress={() => {
            setDeleteError("");
            setConfirm(true);
          }}
          testID="structure-delete"
        />
      ) : null}
      <Picker
        visible={adding}
        title={t("payStructureAddTitle")}
        options={free.map((c) => ({
          key: c.id,
          label: c.name,
          detail: `${kindLabel(c.kind)}, ${calculationLabel(c.calculation)}`,
        }))}
        selected={null}
        onSelect={(key) => {
          if (key)
            setD((s) => ({
              ...s,
              lines: [...s.lines, { componentId: key, amount: "", percent: "" }],
            }));
          setAdding(false);
        }}
        onClose={() => setAdding(false)}
        testID="structure-component-picker"
      />
      <ConfirmDialog
        visible={confirm}
        title={t("payStructureDeleteTitle", { name: d.name })}
        body={t("payStructureDeleteBody")}
        confirmLabel={t("delete")}
        danger
        busy={busy}
        error={deleteError}
        onConfirm={() => void remove()}
        onCancel={() => setConfirm(false)}
        testID="structure-confirm"
      />
    </>
  );
}

const styles = StyleSheet.create({
  pad: { padding: space.lg, gap: space.md },
  flex: { flex: 1 },
  line: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 8,
    padding: space.md,
    gap: space.sm,
  },
  lineHead: { flexDirection: "row", alignItems: "center", gap: space.sm },
  remove: { width: touch, height: touch, alignItems: "center", justifyContent: "center" },
});
