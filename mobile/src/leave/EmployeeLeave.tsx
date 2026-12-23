/** The Leave tab of an employee profile: balances for a year, the balance history, and (with
 * leave.balance.adjust) an adjustment with a written reason. */
import {
  leaveEmployeeAdjust,
  leaveEmployeeBalances,
  leaveEmployeeLedger,
  leaveTypesList,
} from "@orgflow/api-client";
import { SlidersHorizontal } from "lucide-react-native";
import { useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";

import { call, errorText, fieldErrors, useLoad, type Outcome } from "../admin/api";
import { canFor } from "../admin/permissions";
import { leaveAccess } from "../features";
import { relativeTime } from "../format";
import { useSession } from "../SessionContext";
import { t, type MessageKey } from "../strings";
import { space } from "../theme";
import {
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorText,
  ListGroup,
  ListRow,
  Picker,
  PickerField,
  SectionCard,
  Skeleton,
  Snackbar,
  TextField,
  type PickerOption,
} from "../ui";
import { BalanceRows } from "./Leave";
import { num, type Balance } from "./common";

type Entry = {
  id: string;
  leave_type: { name: string };
  delta: string;
  reason: string;
  note: string;
  created_at: string;
};

const reasonLabel = (reason: string): string => {
  const key = `leave.reason.${reason}` as MessageKey;
  const text = t(key);
  return text === key ? reason : text;
};

export function EmployeeLeave({ employeeId }: { employeeId: string }) {
  const { me } = useSession();
  const access = leaveAccess(me);
  const year = new Date().getFullYear();
  const balances = useLoad(
    () => call(leaveEmployeeBalances({ path: { employee_id: employeeId }, query: { year } })),
    `${employeeId}|b`,
  );
  const ledger = useLoad(
    () =>
      call(
        leaveEmployeeLedger({ path: { employee_id: employeeId }, query: { year, page_size: 10 } }),
      ),
    `${employeeId}|l`,
  );
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState("");
  const entries = (ledger.data?.results ?? []) as unknown as Entry[];
  const reload = () => {
    balances.reload();
    ledger.reload();
  };

  return (
    <>
      <SectionCard title={t("leaveBalanceOf")} padded={false} testID="employee-leave">
        {balances.data ? (
          <BalanceRows balances={balances.data as unknown as Balance[]} />
        ) : balances.failed ? (
          <View style={styles.pad}>
            <ErrorText>{t("loadFailed")}</ErrorText>
            <Button label={t("retry")} kind="outlined" onPress={reload} />
          </View>
        ) : (
          <View style={styles.pad}>
            <Skeleton height={48} />
          </View>
        )}
        {access.adjust && canFor(me, "leave.balance.adjust", employeeId) ? (
          <View style={styles.pad}>
            <Button
              label={t("leaveAdjust")}
              kind="tonal"
              icon={SlidersHorizontal}
              onPress={() => setOpen(true)}
              testID="leave-adjust"
            />
          </View>
        ) : null}
      </SectionCard>

      <SectionCard title={t("leaveLedger")} padded={false} testID="employee-ledger">
        {ledger.data ? (
          entries.length === 0 ? (
            <EmptyState icon={SlidersHorizontal} title={t("leaveLedgerEmpty")} />
          ) : (
            <ListGroup>
              {entries.map((e) => (
                <ListRow
                  key={e.id}
                  title={`${e.leave_type.name}: ${Number(e.delta) > 0 ? "+" : ""}${num(e.delta)}`}
                  subtitle={[reasonLabel(e.reason), e.note, relativeTime(e.created_at)]
                    .filter(Boolean)
                    .join(" · ")}
                  chevron={false}
                />
              ))}
            </ListGroup>
          )
        ) : (
          <View style={styles.pad}>
            <Skeleton height={48} />
          </View>
        )}
      </SectionCard>

      {open ? (
        <AdjustDialog
          employeeId={employeeId}
          year={year}
          onClose={() => setOpen(false)}
          onSaved={() => {
            setOpen(false);
            setMessage(t("leaveAdjustSaved"));
            reload();
          }}
        />
      ) : null}
      <Snackbar message={message} onDismiss={() => setMessage("")} testID="adjust-flash" />
    </>
  );
}

function AdjustDialog({
  employeeId,
  year,
  onClose,
  onSaved,
}: {
  employeeId: string;
  year: number;
  onClose: () => void;
  onSaved: () => void;
}) {
  const types = useLoad(() => call(leaveTypesList()), "adjust-types");
  const [typeId, setTypeId] = useState("");
  const [picking, setPicking] = useState(false);
  const [days, setDays] = useState("");
  const [note, setNote] = useState("");
  const [local, setLocal] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const options = useMemo<PickerOption[]>(
    () => (types.data ?? []).filter((x) => x.is_active).map((x) => ({ key: x.id, label: x.name })),
    [types.data],
  );
  const fields = { ...fieldErrors(failure), ...local };

  async function save() {
    const problems: Record<string, string> = {};
    if (!typeId) problems.leave_type_id = t("leaveTypeChoose");
    if (!/^-?\d+(\.\d{1,2})?$/.test(days.trim()) || Number(days) === 0)
      problems.days = t("leaveAdjustDaysInvalid");
    if (!note.trim()) problems.note = t("leaveAdjustNoteRequired");
    setLocal(problems);
    if (Object.keys(problems).length) return;
    setBusy(true);
    setFailure(null);
    const result = await call(
      leaveEmployeeAdjust({
        path: { employee_id: employeeId },
        body: { leave_type_id: typeId, year, days: days.trim(), note: note.trim() },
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
      <ConfirmDialog
        visible={!picking}
        title={t("leaveAdjustTitle")}
        confirmLabel={t("save")}
        busy={busy}
        error={
          failure && !failure.ok && !Object.keys(fieldErrors(failure)).length
            ? errorText(failure)
            : undefined
        }
        onConfirm={() => void save()}
        onCancel={onClose}
        testID="adjust-dialog"
      >
        <PickerField
          label={t("leaveType")}
          value={options.find((o) => o.key === typeId)?.label}
          placeholder={t("leaveTypeChoose")}
          onPress={() => setPicking(true)}
          error={fields.leave_type_id}
          testID="adjust-type"
        />
        <TextField
          label={t("leaveAdjustDays")}
          value={days}
          onChangeText={setDays}
          keyboardType="numbers-and-punctuation"
          error={fields.days}
          testID="adjust-days"
        />
        <TextField
          label={t("leaveAdjustNote")}
          value={note}
          onChangeText={setNote}
          multiline
          error={fields.note}
          testID="adjust-note"
        />
      </ConfirmDialog>
      <Picker
        visible={picking}
        title={t("leaveType")}
        options={options}
        selected={typeId || null}
        onClose={() => setPicking(false)}
        onSelect={(key) => {
          setPicking(false);
          if (key) setTypeId(key);
        }}
        testID="adjust-type-picker"
      />
    </>
  );
}

const styles = StyleSheet.create({ pad: { padding: space.lg, gap: space.md } });
