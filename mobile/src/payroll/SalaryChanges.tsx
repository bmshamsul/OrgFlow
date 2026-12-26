/** Salary changes: the ones waiting for a second person, with approve, reject (a note is required)
 * and withdraw. A change counts in payroll only after it is approved. */
import {
  payrollSalaryChangesApprove,
  payrollSalaryChangesCancel,
  payrollSalaryChangesReject,
} from "@orgflow/api-client";
import { Wallet } from "lucide-react-native";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { errorText } from "../admin/api";
import { useFeed } from "../admin/paging";
import { useSession } from "../SessionContext";
import { t } from "../strings";
import { space } from "../theme";
import {
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorText,
  ListGroup,
  ListRow,
  Screen,
  SectionCard,
  SegmentedControl,
  SkeletonRows,
  Snackbar,
  StatusPill,
  TextField,
} from "../ui";
import { PAGE_SIZE, loadSalaryChanges, payCall } from "./api";
import { dayText, moneyText, type SalaryChange } from "./model";

const tone = (status: SalaryChange["status"]) =>
  status === "approved" ? "success" : status === "rejected" ? "danger" : "neutral";

/** What changes, in two lines: now and proposed. */
export function changeLines(change: SalaryChange, currency: string): string[] {
  if (change.amounts_visible === false)
    return [
      `${t("payAmounts")}: ${t("payAmountsHidden")}`,
      t("payScFrom", { date: dayText(change.effective_from) }),
      change.reason,
    ];
  const now = change.current.basic
    ? `${change.current.structure?.name ?? ""} · ${moneyText(change.current.basic, currency)}`
    : t("payScNoCurrent");
  const next = `${change.proposed.structure?.name ?? ""} · ${moneyText(change.proposed.basic, currency)}`;
  return [
    `${t("paySalaryNow")}: ${now}`,
    `${t("paySalaryProposed")}: ${next}`,
    t("payScFrom", { date: dayText(change.effective_from) }),
    change.reason,
  ];
}

export function SalaryChanges() {
  const { me } = useSession();
  const currency = me?.organization?.base_currency ?? "";
  const [status, setStatus] = useState("pending");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<SalaryChange | null>(null);
  const [note, setNote] = useState("");
  const feed = useFeed<SalaryChange, number>(async (cursor) => {
    const number = cursor ?? 1;
    const result = await loadSalaryChanges(status, number);
    if (!result.ok) return result;
    const next = number * PAGE_SIZE < result.data.count ? number + 1 : null;
    return { ok: true, data: { rows: result.data.results, next, count: result.data.count } };
  }, `salary-changes-${status}`);

  async function act(id: string, request: Promise<unknown>, done: string): Promise<boolean> {
    setBusyId(id);
    setError("");
    const result = await payCall<SalaryChange>(request);
    setBusyId(null);
    if (!result.ok) {
      setError(errorText(result));
      return false;
    }
    setMessage(done);
    feed.reload();
    return true;
  }

  return (
    <Screen
      testID="salary-changes"
      refreshing={false}
      onRefresh={feed.reload}
      overlay={<Snackbar message={message} onDismiss={() => setMessage("")} />}
      header={
        <View style={styles.segment}>
          <SegmentedControl
            segments={[
              { key: "pending", label: t("payScWaiting"), testID: "sc-tab-pending" },
              { key: "approved", label: t("payScApproved"), testID: "sc-tab-approved" },
              { key: "rejected", label: t("payScRejected"), testID: "sc-tab-rejected" },
            ]}
            value={status}
            onChange={setStatus}
          />
        </View>
      }
    >
      {error ? <ErrorText testID="sc-error">{error}</ErrorText> : null}
      {feed.loading ? (
        <SkeletonRows count={3} />
      ) : feed.failed ? (
        <View style={styles.pad}>
          <ErrorText>{t("loadFailed")}</ErrorText>
          <Button label={t("retry")} kind="outlined" onPress={feed.reload} />
        </View>
      ) : feed.rows.length === 0 ? (
        <EmptyState icon={Wallet} title={t("payScNone")} testID="sc-empty" />
      ) : (
        <>
          {feed.rows.map((change) => (
            <SectionCard
              key={change.id}
              title={`${change.employee.full_name} (${change.employee.employee_code})`}
              testID={`sc-${change.id}`}
            >
              <ListGroup>
                <ListRow
                  title={t("payScAskedBy", { name: change.requested_by.name })}
                  subtitle={changeLines(change, currency).filter(Boolean).join("\n")}
                  trailing={<StatusPill label={change.status} tone={tone(change.status)} />}
                />
              </ListGroup>
              {change.can.approve || change.can.reject || change.can.cancel ? (
                <View style={styles.actions}>
                  {change.can.cancel ? (
                    <Button
                      label={t("payScWithdraw")}
                      kind="outlined"
                      busy={busyId === change.id}
                      onPress={() =>
                        void act(
                          change.id,
                          payrollSalaryChangesCancel({ path: { change_id: change.id } }),
                          t("payScWithdrawnDone"),
                        )
                      }
                      testID={`sc-withdraw-${change.id}`}
                    />
                  ) : null}
                  {change.can.reject ? (
                    <Button
                      label={t("payScReject")}
                      kind="outlined"
                      onPress={() => {
                        setNote("");
                        setRejecting(change);
                      }}
                      testID={`sc-reject-${change.id}`}
                    />
                  ) : null}
                  {change.can.approve ? (
                    <Button
                      label={t("payScApprove")}
                      busy={busyId === change.id}
                      onPress={() =>
                        void act(
                          change.id,
                          payrollSalaryChangesApprove({
                            path: { change_id: change.id },
                            body: {},
                          }),
                          t("payScApprovedDone"),
                        )
                      }
                      testID={`sc-approve-${change.id}`}
                    />
                  ) : null}
                </View>
              ) : null}
            </SectionCard>
          ))}
          {feed.hasMore ? (
            <Button
              label={t("loadMore")}
              kind="outlined"
              busy={feed.loadingMore}
              onPress={feed.more}
            />
          ) : null}
        </>
      )}
      <ConfirmDialog
        visible={rejecting !== null}
        title={t("payScRejectTitle")}
        confirmLabel={t("payScReject")}
        danger
        confirmDisabled={note.trim() === ""}
        onCancel={() => setRejecting(null)}
        onConfirm={() => {
          const target = rejecting;
          if (!target) return;
          setRejecting(null);
          void act(
            target.id,
            payrollSalaryChangesReject({
              path: { change_id: target.id },
              body: { note: note.trim() },
            }),
            t("payScRejectedDone"),
          );
        }}
        testID="sc-reject-dialog"
      >
        <TextField
          label={t("payScNote")}
          value={note}
          onChangeText={setNote}
          testID="sc-reject-note"
        />
      </ConfirmDialog>
    </Screen>
  );
}

const styles = StyleSheet.create({
  pad: { padding: space.lg, gap: space.md },
  segment: { paddingHorizontal: space.lg, paddingVertical: space.sm },
  actions: { flexDirection: "row", gap: space.sm, justifyContent: "flex-end", padding: space.md },
});
