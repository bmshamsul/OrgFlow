/** Finance reports (RPT-05): expenses grouped by category, department, branch, employee or month;
 * approved claims not yet paid; budgets against actual; advances outstanding. Each can be shared
 * as CSV through the system share sheet. */
import { financeReportExport } from "@orgflow/api-client";
import { FileBarChart } from "lucide-react-native";
import { useState } from "react";
import { Share, StyleSheet, View } from "react-native";

import { call, errorText, useLoad } from "../admin/api";
import { longDay } from "../format";
import { useSession } from "../SessionContext";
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
  Screen,
  SectionCard,
  SegmentedControl,
  SkeletonRows,
  Txt,
} from "../ui";
import {
  PAGE_SIZE,
  loadAdvanceReport,
  loadBudgetReport,
  loadExpenseReport,
  loadUnpaidReport,
} from "./api";
import { FeedList, UsageBar, statusLabel, usageWords, usePageFeed } from "./Bits";
import {
  EXPENSE_GROUPS,
  REPORT_KINDS,
  money,
  type OutstandingRow,
  type ReportKind,
  type UnpaidRow,
} from "./model";

function Expenses({ group, from, to, basis, currency }: Params & { currency: string }) {
  const report = useLoad(
    () => loadExpenseReport(group, from, to, basis),
    `${group}|${from}|${to}|${basis}`,
  );
  const data = report.data;
  if (report.loading) return <SkeletonRows count={3} />;
  if (report.failed || !data) return <ErrorText>{t("loadFailed")}</ErrorText>;
  if (data.rows.length === 0)
    return <EmptyState icon={FileBarChart} title={t("finReportNothing")} testID="report-empty" />;
  return (
    <SectionCard padded={false} testID="report-expenses">
      <ListGroup>
        {data.rows.map((row) => (
          <ListRow
            key={row.key || row.label}
            title={row.label}
            subtitle={[
              money(row.amount, currency),
              t("finClaimsCount", { count: row.claims }),
              row.over_budget_claims > 0
                ? t("finOverBudgetCount", { count: row.over_budget_claims })
                : null,
            ]
              .filter(Boolean)
              .join(" · ")}
            chevron={false}
            testID={`report-row-${row.key || row.label}`}
          />
        ))}
        <ListRow
          title={t("finReportTotal", { count: data.total_claims })}
          value={money(data.total_amount, currency)}
          chevron={false}
          testID="report-total"
        />
      </ListGroup>
    </SectionCard>
  );
}

function Unpaid() {
  const feed = usePageFeed<UnpaidRow>((page) => loadUnpaidReport(page), "unpaid", PAGE_SIZE);
  return (
    <SectionCard padded={false} testID="report-unpaid">
      <FeedList feed={feed} empty={t("finNothingToPay")} testID="report-unpaid-list">
        {(rows) => (
          <ListGroup>
            {rows.map((r) => (
              <ListRow
                key={r.id}
                title={`${r.number} · ${r.title}`}
                subtitle={[
                  money(r.due, r.currency),
                  r.employee_name,
                  t("finDaysWaiting", { count: r.days_waiting }),
                  r.over_budget ? t("finOverBudgetShort") : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
                chevron={false}
                testID={`report-unpaid-${r.id}`}
              />
            ))}
          </ListGroup>
        )}
      </FeedList>
    </SectionCard>
  );
}

function Budgets() {
  const report = useLoad(() => loadBudgetReport(), "budget-report");
  const data = report.data;
  if (report.loading) return <SkeletonRows count={3} />;
  if (report.failed || !data) return <ErrorText>{t("loadFailed")}</ErrorText>;
  if (data.budgets.length === 0)
    return <EmptyState icon={FileBarChart} title={t("finNoBudgets")} testID="report-empty" />;
  return (
    <>
      <SectionCard title={t("finByDepartment")} padded={false} testID="report-budget-departments">
        <ListGroup>
          {data.departments.map((d) => (
            <View key={d.department_id}>
              <ListRow
                title={d.department_name}
                subtitle={`${money(d.spent, "")} / ${money(d.allocated, "")} · ${usageWords(d.percent, d.state)}`}
                chevron={false}
              />
              <View style={styles.bar}>
                <UsageBar
                  percent={d.percent}
                  allocated={d.allocated}
                  spent={d.spent}
                  state={d.state}
                />
              </View>
            </View>
          ))}
        </ListGroup>
      </SectionCard>
      <SectionCard title={t("finBudgetsTitle")} padded={false} testID="report-budgets">
        <ListGroup>
          {data.budgets.map((b) => (
            <View key={b.id}>
              <ListRow
                title={`${b.name} · ${b.department_name}`}
                subtitle={[
                  statusLabel(b.status),
                  `${money(b.spent, b.currency)} / ${money(b.allocated, b.currency)}`,
                  usageWords(b.percent, b.state),
                ].join(" · ")}
                chevron={false}
                testID={`report-budget-${b.id}`}
              />
              <View style={styles.bar}>
                <UsageBar
                  percent={b.percent}
                  allocated={b.allocated}
                  spent={b.spent}
                  state={b.state}
                />
              </View>
            </View>
          ))}
        </ListGroup>
      </SectionCard>
    </>
  );
}

function Advances() {
  const feed = usePageFeed<OutstandingRow>(
    (page) => loadAdvanceReport(page),
    "advances",
    PAGE_SIZE,
  );
  return (
    <SectionCard padded={false} testID="report-advances">
      <FeedList feed={feed} empty={t("finNoAdvances")} testID="report-advances-list">
        {(rows) => (
          <ListGroup>
            {rows.map((r) => (
              <ListRow
                key={r.id}
                title={`${r.number} · ${r.employee_name}`}
                subtitle={[
                  t("finOutstandingIs", { amount: money(r.outstanding, r.currency) }),
                  r.purpose,
                  t("finSettleByShort", { date: longDay(r.expected_settlement_on) ?? "" }),
                  r.days_overdue > 0 ? t("finDaysOverdue", { count: r.days_overdue }) : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
                chevron={false}
                testID={`report-advance-${r.id}`}
              />
            ))}
          </ListGroup>
        )}
      </FeedList>
    </SectionCard>
  );
}

type Params = { group: string; from: string; to: string; basis: string };

export function Reports() {
  const { me } = useSession();
  const currency = me?.organization?.base_currency ?? "";
  const year = new Date().getFullYear();
  const [kind, setKind] = useState<ReportKind>("expenses");
  const [group, setGroup] = useState<string>("category");
  const [basis, setBasis] = useState("approved");
  const [from, setFrom] = useState(`${year}-01-01`);
  const [to, setTo] = useState(`${year}-12-31`);
  const [pickKind, setPickKind] = useState(false);
  const [pickGroup, setPickGroup] = useState(false);
  const [error, setError] = useState("");
  const [sharing, setSharing] = useState(false);

  async function share() {
    setError("");
    setSharing(true);
    const query: Record<string, string> = { report: kind };
    if (kind === "expenses") Object.assign(query, { group, from, to, basis });
    const result = await call(financeReportExport({ query: query as never }));
    setSharing(false);
    if (!result.ok) {
      setError(errorText(result));
      return;
    }
    await Share.share({
      message: result.data as unknown as string,
      title: `finance-${kind}-${new Date().toISOString().slice(0, 10)}.csv`,
    });
  }

  return (
    <Screen testID="finance-reports">
      <PickerField
        label={t("finReportKind")}
        value={t(`finReport.${kind}` as MessageKey)}
        onPress={() => setPickKind(true)}
        testID="report-kind"
      />
      <Picker
        visible={pickKind}
        title={t("finReportKind")}
        options={REPORT_KINDS.map((key) => ({ key, label: t(`finReport.${key}` as MessageKey) }))}
        selected={kind}
        onClose={() => setPickKind(false)}
        onSelect={(key) => {
          setPickKind(false);
          if (key) setKind(key as ReportKind);
        }}
        testID="report-kind-picker"
      />
      {kind === "expenses" ? (
        <>
          <PickerField
            label={t("finReportGroup")}
            value={t(`finGroup.${group}` as MessageKey)}
            onPress={() => setPickGroup(true)}
            testID="report-group"
          />
          <Picker
            visible={pickGroup}
            title={t("finReportGroup")}
            options={EXPENSE_GROUPS.map((key) => ({
              key,
              label: t(`finGroup.${key}` as MessageKey),
            }))}
            selected={group}
            onClose={() => setPickGroup(false)}
            onSelect={(key) => {
              setPickGroup(false);
              if (key) setGroup(key);
            }}
            testID="report-group-picker"
          />
          <SegmentedControl
            segments={[
              { key: "approved", label: t("finBasisApproved"), testID: "report-basis-approved" },
              { key: "all", label: t("finBasisAll"), testID: "report-basis-all" },
            ]}
            value={basis}
            onChange={setBasis}
          />
          <DateField label={t("finFrom")} value={from} onChange={setFrom} testID="report-from" />
          <DateField label={t("finTo")} value={to} onChange={setTo} testID="report-to" />
          <Expenses group={group} from={from} to={to} basis={basis} currency={currency} />
        </>
      ) : null}
      {kind === "unpaid" ? <Unpaid /> : null}
      {kind === "budgets" ? <Budgets /> : null}
      {kind === "advances" ? <Advances /> : null}
      {error ? <ErrorText testID="report-error">{error}</ErrorText> : null}
      <Button
        label={t("finShareCsv")}
        kind="outlined"
        busy={sharing}
        onPress={() => void share()}
        testID="report-share"
      />
      <Txt variant="secondary" tone="muted">
        {t("finReportScope")}
      </Txt>
    </Screen>
  );
}

const styles = StyleSheet.create({
  bar: { paddingHorizontal: space.lg, paddingBottom: space.md },
});
