/** Final settlements on the phone: the list for the people who prepare or approve, one settlement
 * with how each line was found (approve, or send back with a reason), and the employee's own
 * approved statement. Preparing and paying happen on the web. */
import {
  payrollMySettlementPdf,
  payrollSettlementsApprove,
  payrollSettlementsPdf,
  payrollSettlementsReject,
} from "@orgflow/api-client";
import { Receipt } from "lucide-react-native";
import { useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { errorText, useLoad } from "../admin/api";
import { longDay } from "../format";
import { amountText, moneyText } from "../payroll/model";
import { PrintPdfButton } from "../print/PrintPdf";
import { t, type MessageKey } from "../strings";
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
  Txt,
} from "../ui";
import { router } from "expo-router";
import { exitCall, loadMySettlement, loadSettlement, loadSettlements } from "./api";
import type { Settlement } from "./model";

const tone = (status: string): "success" | "warning" | "neutral" =>
  status === "approved" || status === "paid"
    ? "success"
    : status === "submitted"
      ? "warning"
      : "neutral";

const statusText = (status: string): string => t(`stlStatus_${status}` as MessageKey);

export function SettlementList() {
  const [filter, setFilter] = useState("");
  const loaded = useLoad(() => loadSettlements(), "settlements");
  const all = Array.isArray(loaded.data) ? loaded.data : [];
  const rows = all.filter((s) => !filter || s.status === filter);
  return (
    <Screen
      testID="settlements"
      refreshing={false}
      onRefresh={loaded.reload}
      header={
        <View style={styles.segment}>
          <SegmentedControl
            segments={[
              { key: "", label: t("stlAll"), testID: "stl-tab-all" },
              { key: "submitted", label: statusText("submitted"), testID: "stl-tab-submitted" },
              { key: "approved", label: statusText("approved"), testID: "stl-tab-approved" },
              { key: "paid", label: statusText("paid"), testID: "stl-tab-paid" },
            ]}
            value={filter}
            onChange={setFilter}
          />
        </View>
      }
    >
      {loaded.loading ? (
        <SkeletonRows count={3} />
      ) : loaded.failed ? (
        <View style={styles.pad}>
          <ErrorText>{t("loadFailed")}</ErrorText>
          <Button label={t("retry")} kind="outlined" onPress={loaded.reload} />
        </View>
      ) : rows.length === 0 ? (
        <EmptyState icon={Receipt} title={t("stlEmpty")} testID="stl-empty" />
      ) : (
        <ListGroup>
          {rows.map((row) => (
            <ListRow
              key={row.id}
              icon={Receipt}
              title={`${row.employee.full_name} (${row.employee.employee_code})`}
              subtitle={t("stlRowSub", {
                exit: row.exit_type.name,
                date: longDay(row.last_working_day) ?? "",
              })}
              trailing={<StatusPill label={statusText(row.status)} tone={tone(row.status)} />}
              onPress={() => router.push(`/payroll/settlement/${row.id}`)}
              testID={`stl-${row.id}`}
            />
          ))}
        </ListGroup>
      )}
    </Screen>
  );
}

function Statement({
  data,
  own,
  onChanged,
}: {
  data: Settlement;
  own: boolean;
  onChanged: () => void;
}) {
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState("");
  const lines = data.lines ?? [];
  const pay = lines.filter((l) => l.kind !== "info");
  const info = lines.filter((l) => l.kind === "info");
  const warnings = (data.warnings ?? []).filter((w) => `stlWarn_${w}` in WARN);

  async function act(request: Promise<unknown>, done: string) {
    setBusy(true);
    setError("");
    const result = await exitCall<Settlement>(request);
    setBusy(false);
    if (!result.ok) {
      setError(errorText(result));
      return;
    }
    setMessage(done);
    onChanged();
  }

  return (
    <Screen
      testID="settlement-detail"
      overlay={<Snackbar message={message} onDismiss={() => setMessage("")} />}
    >
      <SectionCard>
        <Txt variant="label" tone="secondary">
          {data.employee.full_name}
        </Txt>
        <Txt variant="display" testID="settlement-net">
          {moneyText(data.net, data.currency)}
        </Txt>
        <View style={styles.row}>
          <StatusPill label={statusText(data.status)} tone={tone(data.status)} />
          <Txt variant="secondary" tone="secondary">
            {t("stlRowSub", {
              exit: data.exit_type.name,
              date: longDay(data.last_working_day) ?? "",
            })}
          </Txt>
        </View>
        {data.parties ? (
          <Txt variant="secondary" tone="secondary">
            {t("stlParties", {
              prepared: data.parties.prepared_by || "—",
              submitted: data.parties.submitted_by || "—",
              approved: data.parties.approved_by || "—",
            })}
          </Txt>
        ) : null}
        {data.frozen ? (
          <Txt variant="secondary" tone="secondary">
            {t("stlFrozen")}
          </Txt>
        ) : null}
        {data.decision_note ? (
          <Txt variant="secondary" tone="secondary">
            {t("stlDecisionNote", { note: data.decision_note })}
          </Txt>
        ) : null}
        {data.status === "paid" ? (
          <Txt variant="secondary">
            {t("stlPaidLine", {
              date: longDay(data.paid_on) ?? "",
              method: t(`stlMethod_${data.paid_method}` as MessageKey),
              reference: data.paid_reference ? `, ${data.paid_reference}` : "",
            })}
          </Txt>
        ) : null}
      </SectionCard>
      {warnings.length > 0 ? (
        <SectionCard title={t("stlWarnings")} testID="settlement-warnings">
          {warnings.map((w) => (
            <Txt key={w} variant="secondary">
              {t(`stlWarn_${w}` as MessageKey)}
            </Txt>
          ))}
        </SectionCard>
      ) : null}
      {error ? <ErrorText testID="settlement-error">{error}</ErrorText> : null}
      <SectionCard title={t("stlLines")} padded={false}>
        <ListGroup>
          {pay.map((line, index) => (
            <ListRow
              key={`${line.code}-${index}`}
              title={line.name}
              subtitle={line.basis}
              trailing={
                <Txt variant="body" style={styles.amount}>
                  {line.kind === "deduction" ? "−" : ""}
                  {amountText(line.amount)}
                </Txt>
              }
              chevron={false}
            />
          ))}
          <ListRow
            title={t("stlGross")}
            trailing={<Txt variant="body">{amountText(data.gross)}</Txt>}
            chevron={false}
          />
          <ListRow
            title={t("stlDeductions")}
            trailing={<Txt variant="body">−{amountText(data.deductions)}</Txt>}
            chevron={false}
          />
          <ListRow
            title={t("stlNet")}
            trailing={
              <Txt variant="body" style={styles.amount}>
                {moneyText(data.net, data.currency)}
              </Txt>
            }
            chevron={false}
          />
        </ListGroup>
      </SectionCard>
      {info.length > 0 ? (
        <SectionCard title={t("stlInfo")} padded={false}>
          <ListGroup>
            {info.map((line, index) => (
              <ListRow
                key={`${line.code}-${index}`}
                title={line.name}
                subtitle={line.basis}
                trailing={
                  line.amount !== "0.00" ? (
                    <Txt variant="body">{amountText(line.amount)}</Txt>
                  ) : undefined
                }
                chevron={false}
              />
            ))}
          </ListGroup>
        </SectionCard>
      ) : null}
      {data.can_approve ? (
        <View style={styles.actions}>
          <Button
            label={t("stlReject")}
            kind="outlined"
            onPress={() => {
              setNote("");
              setRejecting(true);
            }}
            testID="stl-reject"
          />
          <Button
            label={t("stlApprove")}
            busy={busy}
            onPress={() =>
              void act(
                payrollSettlementsApprove({ path: { settlement_id: data.id }, body: {} }),
                t("stlApproved"),
              )
            }
            testID="stl-approve"
          />
        </View>
      ) : null}
      <PrintPdfButton
        id={data.id}
        name={`final-settlement-${data.employee.employee_code}.pdf`}
        load={() =>
          exitCall<unknown>(
            own
              ? payrollMySettlementPdf({ parseAs: "arrayBuffer" })
              : payrollSettlementsPdf({
                  path: { settlement_id: data.id },
                  parseAs: "arrayBuffer",
                }),
          )
        }
        testID="settlement-print"
      />
      <ConfirmDialog
        visible={rejecting}
        title={t("stlRejectTitle")}
        confirmLabel={t("stlReject")}
        danger
        confirmDisabled={note.trim() === ""}
        onCancel={() => setRejecting(false)}
        onConfirm={() => {
          setRejecting(false);
          void act(
            payrollSettlementsReject({
              path: { settlement_id: data.id },
              body: { note: note.trim() },
            }),
            t("stlRejected"),
          );
        }}
        testID="stl-reject-dialog"
      >
        <TextField
          label={t("stlRejectNote")}
          value={note}
          onChangeText={setNote}
          testID="stl-reject-note"
        />
      </ConfirmDialog>
    </Screen>
  );
}

const WARN: Record<string, true> = {
  stlWarn_no_salary: true,
  stlWarn_negative_net: true,
  stlWarn_leave_unavailable: true,
  stlWarn_advances_unavailable: true,
  stlWarn_no_tax_year: true,
};

export function SettlementDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const loaded = useLoad(() => loadSettlement(String(id)), String(id));
  if (!loaded.data)
    return (
      <Screen testID="settlement-detail">
        {loaded.failed ? <ErrorText>{t("loadFailed")}</ErrorText> : <SkeletonRows count={4} />}
      </Screen>
    );
  return <Statement data={loaded.data} own={false} onChanged={loaded.reload} />;
}

/** The signed-in employee's own approved statement. */
export function MySettlement() {
  const loaded = useLoad(() => loadMySettlement(), "mine");
  if (loaded.loading)
    return (
      <Screen testID="my-settlement">
        <SkeletonRows count={4} />
      </Screen>
    );
  if (loaded.failed)
    return (
      <Screen testID="my-settlement">
        <ErrorText>{t("loadFailed")}</ErrorText>
      </Screen>
    );
  if (!loaded.data)
    return (
      <Screen centered testID="my-settlement">
        <EmptyState icon={Receipt} title={t("stlOwnNone")} testID="my-settlement-empty" />
      </Screen>
    );
  return <Statement data={loaded.data} own onChanged={loaded.reload} />;
}

const styles = StyleSheet.create({
  pad: { padding: space.lg, gap: space.md },
  segment: { paddingHorizontal: space.lg, paddingVertical: space.sm },
  row: { flexDirection: "row", gap: space.sm, alignItems: "center", flexWrap: "wrap" },
  actions: { flexDirection: "row", gap: space.sm, justifyContent: "flex-end" },
  amount: { fontVariant: ["tabular-nums"] },
});
