/** Payslips: the signed-in person's own list, one payslip with its breakdown, and the PDF opened
 * through the share sheet (the same download helper as attachments). The same screens show the
 * payslip of another person when the server allows it (payroll.payslip.view). */
import { payrollPayslipDownload, payrollPayslipGet } from "@orgflow/api-client";
import { FileText, Receipt } from "lucide-react-native";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { call, useLoad } from "../admin/api";
import { useFeed } from "../admin/paging";
import { shareDownloaded } from "../files";
import { t } from "../strings";
import { space } from "../theme";
import {
  Button,
  EmptyState,
  ErrorText,
  ListGroup,
  ListRow,
  Screen,
  SectionCard,
  Skeleton,
  SkeletonRows,
  Txt,
} from "../ui";
import { PAGE_SIZE, loadEmployeePayslips, loadMyPayslips, payCall } from "./api";
import { MyPaymentMethod } from "./PaymentFiles";
import {
  amountText,
  dayText,
  monthLabel,
  moneyText,
  plain,
  type Item,
  type Payslip,
} from "./model";

/** One page of payslips as a feed ("Load more"). ``employeeId`` null means the signed-in person. */
export function usePayslipFeed(employeeId: string | null, enabled = true) {
  return useFeed<Payslip, number>(
    async (cursor) => {
      const number = cursor ?? 1;
      const result = await (employeeId
        ? loadEmployeePayslips(employeeId, number)
        : loadMyPayslips(number));
      if (!result.ok) return result;
      const next = number * PAGE_SIZE < result.data.count ? number + 1 : null;
      return { ok: true, data: { rows: result.data.results, next, count: result.data.count } };
    },
    employeeId ?? "me",
    enabled,
  );
}

export function PayslipRows({
  feed,
  testPrefix = "payslip",
}: {
  feed: ReturnType<typeof usePayslipFeed>;
  testPrefix?: string;
}) {
  if (feed.loading) return <SkeletonRows count={3} />;
  if (feed.failed)
    return (
      <View style={styles.pad}>
        <ErrorText testID={`${testPrefix}s-error`}>{t("loadFailed")}</ErrorText>
        <Button label={t("retry")} kind="outlined" onPress={feed.reload} />
      </View>
    );
  if (feed.rows.length === 0)
    return <EmptyState icon={Receipt} title={t("payNoPayslips")} testID={`${testPrefix}s-empty`} />;
  return (
    <>
      <ListGroup>
        {feed.rows.map((p) => (
          <ListRow
            key={p.id}
            icon={FileText}
            title={monthLabel(p.month)}
            subtitle={t("payPublished", { date: dayText(p.published_at) })}
            trailing={
              <Txt variant="body" style={styles.amount}>
                {moneyText(p.net, p.currency)}
              </Txt>
            }
            onPress={() => router.push({ pathname: "/payroll/payslip/[id]", params: { id: p.id } })}
            testID={`${testPrefix}-${p.month}`}
          />
        ))}
      </ListGroup>
      {feed.hasMore ? (
        <View style={styles.pad}>
          <Button
            label={t("loadMore")}
            kind="outlined"
            busy={feed.loadingMore}
            onPress={feed.more}
            testID={`${testPrefix}s-more`}
          />
        </View>
      ) : null}
    </>
  );
}

export function MyPayslips() {
  const feed = usePayslipFeed(null);
  return (
    <Screen testID="my-payslips" refreshing={false} onRefresh={feed.reload}>
      <MyPaymentMethod />
      <SectionCard padded={false}>
        <PayslipRows feed={feed} />
      </SectionCard>
    </Screen>
  );
}

function ItemRows({ items }: { items: Item[] }) {
  return (
    <ListGroup>
      {items.map((item) => (
        <ListRow
          key={`${item.kind}-${item.code}`}
          title={item.name}
          trailing={
            <Txt variant="body" style={styles.amount}>
              {amountText(item.amount)}
            </Txt>
          }
          testID={`payslip-item-${item.code}`}
        />
      ))}
    </ListGroup>
  );
}

/** The breakdown of a payslip and the button that opens its PDF. */
export function PayslipDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const loaded = useLoad(
    () => payCall<Payslip>(payrollPayslipGet({ path: { payslip_id: String(id) } })),
    String(id),
  );
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const slip = loaded.data;

  async function openPdf(p: Payslip) {
    setBusy(true);
    setProblem("");
    const result = await call(
      payrollPayslipDownload({ path: { payslip_id: p.id }, parseAs: "arrayBuffer" }),
    );
    if (!result.ok) {
      setBusy(false);
      setProblem(t("payPdfFailed"));
      return;
    }
    const opened = await shareDownloaded(
      { id: p.id, name: `Payslip-${p.month}.pdf` },
      result.data as unknown as ArrayBuffer,
    );
    setBusy(false);
    if (opened === "failed") setProblem(t("payPdfFailed"));
    if (opened === "unavailable") setProblem(t("payPdfUnavailable"));
  }

  return (
    <Screen testID="payslip-detail">
      {slip ? (
        <>
          <SectionCard>
            <Txt variant="label" tone="secondary">
              {monthLabel(slip.month)}
            </Txt>
            <Txt variant="display" testID="payslip-net">
              {moneyText(slip.net, slip.currency)}
            </Txt>
            <Txt variant="secondary" tone="secondary">
              {t("payNet")}
            </Txt>
            <Txt variant="secondary" tone="secondary">
              {t("payPayslipOf", { name: slip.employee.full_name })}
            </Txt>
          </SectionCard>
          <SectionCard title={t("payEarnings")} padded={false}>
            <ItemRows items={slip.items.filter((i) => i.kind === "earning")} />
            <ListGroup>
              <ListRow
                title={t("payGross")}
                trailing={
                  <Txt variant="body" style={styles.amount}>
                    {amountText(slip.gross)}
                  </Txt>
                }
                testID="payslip-gross"
              />
            </ListGroup>
          </SectionCard>
          <SectionCard title={t("payDeductions")} padded={false}>
            {slip.items.some((i) => i.kind === "deduction") ? (
              <ItemRows items={slip.items.filter((i) => i.kind === "deduction")} />
            ) : null}
            <ListGroup>
              <ListRow
                title={t("payDeductions")}
                trailing={
                  <Txt variant="body" style={styles.amount}>
                    {amountText(slip.deductions)}
                  </Txt>
                }
                testID="payslip-deductions"
              />
            </ListGroup>
          </SectionCard>
          {slip.info && slip.info.length > 0 ? (
            <SectionCard title={t("payStatContributions")} padded={false}>
              <ItemRows items={slip.info} />
            </SectionCard>
          ) : null}
          <SectionCard title={t("payDaysSummary")} padded={false}>
            <ListGroup>
              <ListRow title={t("payDayWorking")} value={plain(slip.days.working)} />
              <ListRow title={t("payDayPayable")} value={plain(slip.days.payable)} />
              <ListRow title={t("payDayUnpaid")} value={plain(slip.days.unpaid)} />
              <ListRow title={t("payDayAbsent")} value={plain(slip.days.absent)} />
            </ListGroup>
          </SectionCard>
          {problem ? <ErrorText testID="payslip-error">{problem}</ErrorText> : null}
          {slip.file_id ? (
            <Button
              label={t("payOpenPdf")}
              icon={FileText}
              busy={busy}
              onPress={() => void openPdf(slip)}
              testID="payslip-open-pdf"
            />
          ) : (
            <Txt variant="secondary" tone="muted">
              {t("payNoPdf")}
            </Txt>
          )}
        </>
      ) : loaded.failed ? (
        <View style={styles.pad}>
          <ErrorText>{t("loadFailed")}</ErrorText>
          <Button label={t("retry")} kind="outlined" onPress={loaded.reload} />
        </View>
      ) : (
        <Skeleton height={200} />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  pad: { padding: space.lg, gap: space.md },
  amount: { fontVariant: ["tabular-nums"] },
});
