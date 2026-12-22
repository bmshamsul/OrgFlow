/** The Pay tab of an employee profile: the salary in force and its history (payroll.salary.view),
 * setting a new salary from a date (payroll.salary.manage) and the person's published payslips
 * (payroll.payslip.view). Pay data is sensitive; the server answers 404 for people out of scope. */
import { payrollEmployeeSalaryAssign } from "@orgflow/api-client";
import { Plus, Wallet } from "lucide-react-native";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { errorText, fieldErrors, useLoad, type Outcome } from "../admin/api";
import { canFor } from "../admin/permissions";
import { FormSheet } from "../admin/QuickCreate";
import { useSession } from "../SessionContext";
import { t } from "../strings";
import { space } from "../theme";
import {
  Button,
  DateField,
  EmptyState,
  ErrorText,
  ListGroup,
  ListRow,
  Notice,
  Picker,
  PickerField,
  SectionCard,
  SkeletonRows,
  StatusPill,
  SwitchRow,
  TextField,
} from "../ui";
import { payrollAccess } from "./access";
import { loadSalaryChanges, loadSalaryHistory, loadStructures, payCall } from "./api";
import { changeLines } from "./SalaryChanges";
import { PayslipRows, usePayslipFeed } from "./Payslips";
import { amountText, dayText, moneyText, plain, type Salary } from "./model";

const overrideText = (o: Salary["overrides"][number]): string =>
  o.percent !== null ? `${plain(o.percent)}%` : amountText(o.amount);

export function EmployeePay({
  employeeId,
  notify,
}: {
  employeeId: string;
  notify: (message: string) => void;
}) {
  const { me } = useSession();
  const access = payrollAccess(me);
  const currency = me?.organization?.base_currency ?? "";
  const history = useLoad(() => loadSalaryHistory(employeeId), employeeId, access.viewSalary);
  const [editing, setEditing] = useState(false);
  const pending = useLoad(
    () => loadSalaryChanges("pending", 1, employeeId),
    `pending-${employeeId}`,
    access.viewSalary,
  );
  const waiting = pending.data?.results[0] ?? null;
  const current = history.data?.find((s) => s.effective_to === null) ?? null;
  const payslips = usePayslipFeed(employeeId, access.viewPayslips);
  return (
    <View style={styles.stack} testID="employee-pay">
      {access.viewSalary ? (
        <>
          <SectionCard title={t("paySalaryCurrent")} padded={false}>
            {!history.data ? (
              history.failed ? (
                <View style={styles.pad}>
                  <ErrorText testID="salary-error">{t("loadFailed")}</ErrorText>
                  <Button label={t("retry")} kind="outlined" onPress={history.reload} />
                </View>
              ) : (
                <SkeletonRows count={2} />
              )
            ) : current ? (
              <ListGroup>
                <ListRow
                  title={t("paySalaryBasic")}
                  value={moneyText(current.basic, currency)}
                  testID="salary-basic"
                />
                <ListRow title={t("paySalaryStructure")} value={current.structure.name} />
                <ListRow title={t("paySalaryFrom", { date: dayText(current.effective_from) })} />
                {current.overrides.map((o) => (
                  <ListRow
                    key={o.component.id}
                    title={t("paySalaryOverrideRow", {
                      name: o.component.name,
                      value: overrideText(o),
                    })}
                  />
                ))}
              </ListGroup>
            ) : (
              <EmptyState icon={Wallet} title={t("paySalaryNone")} testID="salary-none" />
            )}
          </SectionCard>
          {waiting ? (
            <Notice testID="salary-pending">
              {`${t("paySalaryPendingTitle")}. ${t("paySalaryPendingBody", {
                name: waiting.requested_by.name,
              })}\n${changeLines(waiting, currency).filter(Boolean).join("\n")}`}
            </Notice>
          ) : null}
          {access.manageSalary &&
          canFor(me, "payroll.salary.manage", employeeId) &&
          me?.employee?.id !== employeeId && // OWN_SALARY: nobody asks for their own salary
          history.data &&
          !waiting ? (
            <Button
              label={current ? t("paySalaryChange") : t("paySalaryAssign")}
              icon={Plus}
              kind="tonal"
              onPress={() => setEditing(true)}
              testID="salary-change"
            />
          ) : null}
          {history.data && history.data.length > 1 ? (
            <SectionCard title={t("paySalaryHistory")} padded={false}>
              <ListGroup>
                {history.data.map((s) => (
                  <ListRow
                    key={s.id}
                    title={moneyText(s.basic, currency)}
                    subtitle={`${s.structure.name} · ${
                      s.effective_to
                        ? t("paySalaryRange", {
                            from: dayText(s.effective_from),
                            to: dayText(s.effective_to),
                          })
                        : t("paySalaryFrom", { date: dayText(s.effective_from) })
                    }`}
                    trailing={
                      s.effective_to === null ? (
                        <StatusPill label={t("paySalaryCurrent")} tone="success" />
                      ) : undefined
                    }
                    testID={`salary-${s.effective_from}`}
                  />
                ))}
              </ListGroup>
            </SectionCard>
          ) : null}
        </>
      ) : null}
      {access.viewPayslips ? (
        <SectionCard title={t("payPayslipsOfPerson")} padded={false}>
          <PayslipRows feed={payslips} testPrefix="person-payslip" />
        </SectionCard>
      ) : null}
      <SalaryForm
        visible={editing}
        employeeId={employeeId}
        current={current}
        currency={currency}
        onClose={() => setEditing(false)}
        onSaved={() => {
          setEditing(false);
          notify(t("paySalarySaved"));
          history.reload();
          pending.reload();
        }}
      />
    </View>
  );
}

function SalaryForm({
  visible,
  employeeId,
  current,
  currency,
  onClose,
  onSaved,
}: {
  visible: boolean;
  employeeId: string;
  current: Salary | null;
  currency: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  return (
    <FormSheet
      visible={visible}
      title={t("paySalaryChangeTitle")}
      onClose={onClose}
      testID="salary-form"
    >
      {visible ? (
        <FormBody employeeId={employeeId} current={current} currency={currency} onSaved={onSaved} />
      ) : null}
    </FormSheet>
  );
}

function FormBody({
  employeeId,
  current,
  currency,
  onSaved,
}: {
  employeeId: string;
  current: Salary | null;
  currency: string;
  onSaved: () => void;
}) {
  const structures = useLoad(() => loadStructures(false), "structures");
  const [structureId, setStructureId] = useState<string | null>(current?.structure.id ?? null);
  const [basic, setBasic] = useState(current ? plain(current.basic) : "");
  const [from, setFrom] = useState("");
  const [reason, setReason] = useState("");
  const [keep, setKeep] = useState(true);
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const fields = fieldErrors(failure);
  const picked = structures.data?.find((s) => s.id === structureId) ?? null;
  const kept = keep && current ? current.overrides : [];

  async function save() {
    setBusy(true);
    setFailure(null);
    const result = await payCall<Salary>(
      payrollEmployeeSalaryAssign({
        path: { employee_id: employeeId },
        body: {
          structure_id: structureId ?? "",
          basic: basic.trim(),
          effective_from: from,
          reason: reason.trim(),
          overrides: kept.map((o) => ({
            component_id: o.component.id,
            amount: o.amount,
            percent: o.percent,
          })),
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
    <>
      <Notice>{t("paySalaryOrder")}</Notice>
      <PickerField
        label={t("paySalaryStructure")}
        value={picked?.name ?? ""}
        placeholder={t("paySalaryPick")}
        onPress={() => setChoosing(true)}
        error={fields.structure_id}
        helper={
          structures.data && structures.data.length === 0 ? t("paySalaryNoStructures") : undefined
        }
        testID="salary-structure"
      />
      <TextField
        label={`${t("paySalaryBasic")}${currency ? ` (${currency})` : ""}`}
        value={basic}
        onChangeText={setBasic}
        keyboardType="decimal-pad"
        error={fields.basic}
        testID="salary-basic-input"
      />
      <DateField
        label={t("paySalaryEffective")}
        value={from}
        onChange={setFrom}
        error={fields.effective_from}
        testID="salary-effective"
      />
      <TextField
        label={t("paySalaryReason")}
        value={reason}
        onChangeText={setReason}
        error={fields.reason}
        testID="salary-reason"
      />
      {current && current.overrides.length > 0 ? (
        <SwitchRow
          label={t("paySalaryKeepOverrides")}
          help={t("paySalaryKeepHint")}
          value={keep}
          onChange={setKeep}
          testID="salary-keep"
        />
      ) : null}
      {failure && !failure.ok && Object.keys(fields).length === 0 ? (
        <ErrorText testID="salary-save-error">{errorText(failure)}</ErrorText>
      ) : null}
      <Button label={t("save")} busy={busy} onPress={() => void save()} testID="salary-save" />
      <Picker
        visible={choosing}
        title={t("paySalaryStructure")}
        options={(structures.data ?? []).map((s) => ({ key: s.id, label: s.name }))}
        selected={structureId}
        onSelect={(key) => {
          if (key) setStructureId(key);
          setChoosing(false);
        }}
        onClose={() => setChoosing(false)}
        testID="salary-structure-picker"
      />
    </>
  );
}

const styles = StyleSheet.create({
  stack: { gap: space.lg },
  pad: { padding: space.lg, gap: space.md },
});
