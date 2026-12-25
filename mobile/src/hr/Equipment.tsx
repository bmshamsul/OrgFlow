/** Equipment issued to an employee: the Equipment tab of a profile, the sheets to add an item and
 * to mark it returned, and your own list on Me > My HR record (PO decision 2026-12-21). */
import { hrEmployeeEquipmentCreate, hrEmployeeEquipmentUpdate } from "@orgflow/api-client";
import { Laptop, Plus } from "lucide-react-native";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { errorText, fieldErrors, useLoad, type Outcome } from "../admin/api";
import { FormSheet } from "../admin/QuickCreate";
import { longDay } from "../format";
import { t, type MessageKey } from "../strings";
import { space } from "../theme";
import {
  Button,
  DateField,
  EmptyState,
  ErrorText,
  ListGroup,
  ListRow,
  Picker,
  PickerField,
  SectionCard,
  SkeletonRows,
  StatusPill,
  TextField,
} from "../ui";
import { hrCall, loadEquipment } from "./api";
import { EQUIPMENT_CONDITIONS, EQUIPMENT_KINDS, type Equipment } from "./model";

const todayInZone = (now: Date = new Date()): string =>
  `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;

export const kindName = (kind: string): string => t(`hrEvKind.${kind}` as MessageKey);

/** Add equipment; ``kind`` preselects the kind (from an onboarding task). */
export function EquipmentSheet({
  employeeId,
  visible,
  kind,
  onClose,
  onSaved,
}: {
  employeeId: string;
  visible: boolean;
  kind?: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [chosen, setChosen] = useState(kind && kind.length > 0 ? kind : "laptop");
  const [model, setModel] = useState("");
  const [serial, setSerial] = useState("");
  const [issued, setIssued] = useState(todayInZone());
  const [condition, setCondition] = useState("new");
  const [note, setNote] = useState("");
  const [pick, setPick] = useState<"kind" | "condition" | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const [problem, setProblem] = useState<Record<string, string>>({});
  const fields = fieldErrors(failure);
  const msg = (name: string) => problem[name] ?? fields[name];

  async function save() {
    const issues: Record<string, string> = {};
    if (!model.trim()) issues.make_model = t("hrEvMakeRequired");
    if (!serial.trim()) issues.serial_or_tag = t("hrEvSerialRequired");
    if (!issued) issues.issued_on = t("hrEvDateRequired");
    setProblem(issues);
    if (Object.keys(issues).length) return;
    setBusy(true);
    setFailure(null);
    const result = await hrCall<Equipment>(
      hrEmployeeEquipmentCreate({
        path: { employee_id: employeeId },
        body: {
          kind: chosen,
          make_model: model.trim(),
          serial_or_tag: serial.trim(),
          issued_on: issued,
          condition,
          ...(note.trim() ? { note: note.trim() } : {}),
        },
      }),
    );
    setBusy(false);
    if (!result.ok) {
      setFailure(result);
      return;
    }
    onSaved();
  }

  return (
    <FormSheet
      visible={visible}
      title={t("hrEvAddEquipment")}
      onClose={onClose}
      testID="hr-equipment-sheet"
    >
      <PickerField
        label={t("hrEvEquipmentKind")}
        value={kindName(chosen)}
        onPress={() => setPick("kind")}
        error={msg("kind")}
        testID="hr-equipment-kind"
      />
      <TextField
        label={t("hrEvMakeModel")}
        value={model}
        onChangeText={setModel}
        error={msg("make_model")}
        testID="hr-equipment-model"
      />
      <TextField
        label={t("hrEvSerial")}
        value={serial}
        onChangeText={setSerial}
        autoCapitalize="characters"
        error={msg("serial_or_tag")}
        testID="hr-equipment-serial"
      />
      <DateField
        label={t("hrEvIssuedOnField")}
        value={issued}
        onChange={setIssued}
        error={msg("issued_on")}
        testID="hr-equipment-issued"
      />
      <PickerField
        label={t("hrEvCondition")}
        value={t(`hrEvCondition.${condition}` as MessageKey)}
        onPress={() => setPick("condition")}
        error={msg("condition")}
        testID="hr-equipment-condition"
      />
      <TextField
        label={t("hrEvNote")}
        value={note}
        onChangeText={setNote}
        error={msg("note")}
        testID="hr-equipment-note"
      />
      {failure && !failure.ok && Object.keys(fields).length === 0 ? (
        <ErrorText testID="hr-equipment-error">{errorText(failure)}</ErrorText>
      ) : null}
      <View style={styles.actions}>
        <Button
          label={t("cancel")}
          kind="text"
          fullWidth={false}
          onPress={onClose}
          testID="hr-equipment-cancel"
        />
        <Button
          label={t("save")}
          fullWidth={false}
          busy={busy}
          onPress={() => void save()}
          testID="hr-equipment-save"
        />
      </View>
      <Picker
        visible={pick === "kind"}
        title={t("hrEvEquipmentKind")}
        options={EQUIPMENT_KINDS.map((k) => ({ key: k, label: kindName(k) }))}
        selected={chosen}
        onClose={() => setPick(null)}
        onSelect={(key) => {
          setPick(null);
          if (key) setChosen(key);
        }}
        testID="hr-equipment-kind-picker"
      />
      <Picker
        visible={pick === "condition"}
        title={t("hrEvCondition")}
        options={EQUIPMENT_CONDITIONS.map((c) => ({
          key: c,
          label: t(`hrEvCondition.${c}` as MessageKey),
        }))}
        selected={condition}
        onClose={() => setPick(null)}
        onSelect={(key) => {
          setPick(null);
          if (key) setCondition(key);
        }}
        testID="hr-equipment-condition-picker"
      />
    </FormSheet>
  );
}

function ReturnSheet({
  item,
  employeeId,
  onClose,
  onSaved,
}: {
  item: Equipment;
  employeeId: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [returned, setReturned] = useState(todayInZone());
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const fields = fieldErrors(failure);

  async function save() {
    setBusy(true);
    setFailure(null);
    const result = await hrCall<Equipment>(
      hrEmployeeEquipmentUpdate({
        path: { employee_id: employeeId, equipment_id: item.id },
        body: { returned_on: returned, return_note: note.trim() },
      }),
    );
    setBusy(false);
    if (!result.ok) {
      setFailure(result);
      return;
    }
    onSaved();
  }

  return (
    <FormSheet
      visible
      title={t("hrEvReturnTitle", { name: item.make_model })}
      onClose={onClose}
      testID="hr-return-sheet"
    >
      <DateField
        label={t("hrEvReturnedOn")}
        value={returned}
        onChange={setReturned}
        error={fields.returned_on}
        testID="hr-return-date"
      />
      <TextField
        label={t("hrEvReturnNote")}
        value={note}
        onChangeText={setNote}
        error={fields.return_note}
        testID="hr-return-note"
      />
      {failure && !failure.ok && Object.keys(fields).length === 0 ? (
        <ErrorText testID="hr-return-error">{errorText(failure)}</ErrorText>
      ) : null}
      <View style={styles.actions}>
        <Button label={t("cancel")} kind="text" fullWidth={false} onPress={onClose} />
        <Button
          label={t("hrEvMarkReturned")}
          fullWidth={false}
          busy={busy}
          onPress={() => void save()}
          testID="hr-return-save"
        />
      </View>
    </FormSheet>
  );
}

/** Equipment of one employee, or your own (``employeeId`` null, read only). */
export function EmployeeEquipment({
  employeeId,
  canManage,
  canAdd = canManage,
  notify,
}: {
  employeeId: string | null;
  canManage: boolean;
  /** Recording new equipment (a person who has left can still hand equipment back). */
  canAdd?: boolean;
  notify: (message: string) => void;
}) {
  const loaded = useLoad(() => loadEquipment(employeeId), employeeId ?? "me");
  const [adding, setAdding] = useState(false);
  const [returning, setReturning] = useState<Equipment | null>(null);
  const manage = canManage && employeeId !== null;
  return (
    <View style={styles.stack} testID="hr-equipment">
      {manage && canAdd ? (
        <Button
          label={t("hrEvAddEquipment")}
          icon={Plus}
          kind="tonal"
          onPress={() => setAdding(true)}
          testID="hr-add-equipment"
        />
      ) : null}
      <SectionCard padded={false}>
        {!loaded.data ? (
          loaded.failed ? (
            <View style={styles.pad}>
              <ErrorText testID="hr-equipment-load-error">{t("loadFailed")}</ErrorText>
              <Button label={t("retry")} kind="outlined" onPress={loaded.reload} />
            </View>
          ) : (
            <SkeletonRows count={3} />
          )
        ) : loaded.data.length === 0 ? (
          <EmptyState icon={Laptop} title={t("hrEvEquipmentEmpty")} testID="hr-equipment-empty" />
        ) : (
          <ListGroup>
            {loaded.data.map((item) => (
              <View key={item.id} testID={`hr-equipment-${item.id}`}>
                <ListRow
                  icon={Laptop}
                  title={item.make_model}
                  subtitle={[
                    `${kindName(item.kind)} · ${item.serial_or_tag}`,
                    t("hrEvIssuedOn", { date: longDay(item.issued_on) ?? "" }),
                    t(`hrEvCondition.${item.condition}` as MessageKey),
                    item.note,
                    item.return_note,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  trailing={
                    item.status === "returned" && item.returned_on ? (
                      <StatusPill
                        label={t("hrEvEquipmentReturned", {
                          date: longDay(item.returned_on) ?? "",
                        })}
                        tone="neutral"
                      />
                    ) : (
                      <StatusPill label={t("hrEvEquipmentIssued")} tone="success" />
                    )
                  }
                  chevron={false}
                />
                {manage && item.status === "issued" ? (
                  <View style={styles.rowActions}>
                    <Button
                      label={t("hrEvMarkReturned")}
                      kind="text"
                      fullWidth={false}
                      onPress={() => setReturning(item)}
                      testID={`hr-equipment-return-${item.id}`}
                    />
                  </View>
                ) : null}
              </View>
            ))}
          </ListGroup>
        )}
      </SectionCard>
      {employeeId && adding ? (
        <EquipmentSheet
          employeeId={employeeId}
          visible
          onClose={() => setAdding(false)}
          onSaved={() => {
            setAdding(false);
            notify(t("hrEvEquipmentAdded"));
            loaded.reload();
          }}
        />
      ) : null}
      {employeeId && returning ? (
        <ReturnSheet
          item={returning}
          employeeId={employeeId}
          onClose={() => setReturning(null)}
          onSaved={() => {
            setReturning(null);
            notify(t("hrEvReturnedDone"));
            loaded.reload();
          }}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: space.lg },
  pad: { padding: space.lg, gap: space.md },
  actions: { flexDirection: "row", justifyContent: "flex-end", gap: space.sm },
  rowActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    paddingHorizontal: space.lg,
    paddingBottom: space.sm,
  },
});
