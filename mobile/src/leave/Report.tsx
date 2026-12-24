/** The leave report (leave.report.view): days per department and leave type in a period, with the
 * same CSV the web downloads, handed to the system share sheet. */
import { useOrgToday } from "../orgDate";
import { leaveReportExport, leaveReportSummary } from "@orgflow/api-client";
import { Share2 } from "lucide-react-native";
import { useState } from "react";
import { Share, StyleSheet, View } from "react-native";

import { call, errorText, useLoad } from "../admin/api";
import { t, type MessageKey } from "../strings";
import { space } from "../theme";
import {
  Button,
  DateField,
  EmptyState,
  ErrorText,
  ListGroup,
  ListRow,
  Screen,
  SectionCard,
  SegmentedControl,
  SkeletonRows,
  StatStrip,
} from "../ui";
import { daysText, num } from "./common";

type Row = {
  department: { id: string; name: string } | null;
  leave_type: { id: string; name: string };
  days: string;
  applications: number;
};

export function LeaveReport() {
  const orgDay = useOrgToday();
  const [from, setFrom] = useState(() => `${orgDay.slice(0, 4)}-01-01`);
  const [to, setTo] = useState(orgDay);
  const [status, setStatus] = useState("approved");
  const valid = Boolean(from && to && to >= from);
  const loaded = useLoad(
    () => call(leaveReportSummary({ query: { from, to, status } })),
    `${from}|${to}|${status}`,
    valid,
  );
  const [sharing, setSharing] = useState(false);
  const [error, setError] = useState("");
  const rows = (loaded.data?.rows ?? []) as unknown as Row[];

  async function share() {
    setSharing(true);
    setError("");
    const result = await call(leaveReportExport({ query: { from, to, status } }));
    setSharing(false);
    if (!result.ok || typeof result.data !== "string") {
      setError(result.ok ? t("leaveReportShareFailed") : errorText(result));
      return;
    }
    try {
      await Share.share({ message: result.data, title: `leave-report-${from}-${to}.csv` });
    } catch {
      setError(t("leaveReportShareFailed"));
    }
  }

  return (
    <Screen testID="leave-report">
      <DateField
        label={t("leaveReportFrom")}
        value={from}
        onChange={setFrom}
        testID="report-from"
      />
      <DateField label={t("leaveReportTo")} value={to} onChange={setTo} testID="report-to" />
      <SegmentedControl
        value={status}
        onChange={setStatus}
        segments={(["approved", "pending", "all"] as const).map((key) => ({
          key,
          label: t(`leave.report.${key}` as MessageKey),
          testID: `report-status-${key}`,
        }))}
      />
      {!valid ? (
        <ErrorText>{t("leaveReportEmpty")}</ErrorText>
      ) : loaded.loading && !loaded.data ? (
        <SkeletonRows count={3} />
      ) : loaded.failed ? (
        <View style={styles.gap}>
          <ErrorText>{t("loadFailed")}</ErrorText>
          <Button label={t("retry")} kind="outlined" onPress={loaded.reload} />
        </View>
      ) : (
        <>
          <StatStrip
            testID="report-total"
            stats={[
              {
                key: "total",
                label: t("leaveReportTotal"),
                value: num(loaded.data?.total_days ?? 0),
              },
            ]}
          />
          <SectionCard padded={false} testID="report-rows">
            {rows.length === 0 ? (
              <EmptyState icon={Share2} title={t("leaveReportEmpty")} testID="report-empty" />
            ) : (
              <ListGroup>
                {rows.map((r) => (
                  <ListRow
                    key={`${r.department?.id ?? "none"}-${r.leave_type.id}`}
                    title={`${r.department?.name ?? t("leaveReportNoDepartment")} · ${r.leave_type.name}`}
                    subtitle={`${daysText(r.days)} · ${t("leaveReportApplications", { count: r.applications })}`}
                    chevron={false}
                    testID={`report-row-${r.leave_type.id}`}
                  />
                ))}
              </ListGroup>
            )}
          </SectionCard>
        </>
      )}
      <ErrorText>{error}</ErrorText>
      <Button
        label={t("leaveReportShare")}
        kind="tonal"
        icon={Share2}
        busy={sharing}
        disabled={!valid}
        onPress={() => void share()}
        testID="report-share"
      />
    </Screen>
  );
}

const styles = StyleSheet.create({ gap: { gap: space.md, padding: space.lg } });
