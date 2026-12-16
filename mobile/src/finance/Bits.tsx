/** Small pieces shared by the Finance screens: status pills, a utilization bar, a status filter
 * and the list that pages itself. */
import { Wallet } from "lucide-react-native";
import { useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { t, type MessageKey } from "../strings";
import { radius, space } from "../theme";
import {
  Button,
  EmptyState,
  ErrorText,
  FilterChip,
  Picker,
  SkeletonRows,
  StatusPill,
  Txt,
  useTheme,
} from "../ui";
import { usePageFeed } from "../work/Bits";
import { barFill, money, num } from "./model";

export { usePageFeed };

type Tone = "success" | "neutral" | "warning" | "danger" | "info";

const TONE: Record<string, Tone> = {
  draft: "neutral",
  submitted: "warning",
  requested: "warning",
  approved: "info",
  rejected: "danger",
  cancelled: "neutral",
  reimbursed: "success",
  paid: "info",
  partly_repaid: "warning",
  settled: "success",
  active: "success",
  closed: "neutral",
};

export const statusLabel = (status: string): string => t(`finStatus.${status}` as MessageKey);

export function FinStatus({ status }: { status: string }) {
  return <StatusPill label={statusLabel(status)} tone={TONE[status] ?? "neutral"} />;
}

/** A filled bar for spent against allocated; the text beside it says the same in words. */
export function UsageBar({
  percent,
  allocated,
  spent,
  state,
  testID,
}: {
  percent: string | null;
  allocated: string;
  spent: string;
  state: string;
  testID?: string;
}) {
  const theme = useTheme();
  const fill = barFill(percent, allocated, spent);
  const color =
    state === "over" ? theme.danger : state === "warning" ? theme.warning : theme.primary;
  return (
    <View
      style={[styles.track, { backgroundColor: theme.surfaceMuted }]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      testID={testID}
    >
      <View style={[styles.fill, { width: `${fill}%`, backgroundColor: color }]} />
    </View>
  );
}

/** "70% used" style words for a line or a budget, so colour is never the only signal. */
export function usageWords(percent: string | null, state: string): string {
  const base =
    percent === null
      ? t("finNoAllocation")
      : t("finPercentUsed", { percent: num(percent).toFixed(0) });
  if (state === "over") return `${base} · ${t("finStateOver")}`;
  if (state === "warning") return `${base} · ${t("finStateWarning")}`;
  return base;
}

export function Amount({ value, currency }: { value: string; currency: string }) {
  return <>{money(value, currency)}</>;
}

export function StatusFilter({
  value,
  onChange,
  statuses,
  testID = "filter-status",
}: {
  value: string;
  onChange: (value: string) => void;
  statuses: readonly string[];
  testID?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <FilterChip
        label={t("finStatusFilter")}
        value={value ? statusLabel(value) : null}
        onPress={() => setOpen(true)}
        testID={testID}
      />
      <Picker
        visible={open}
        title={t("finStatusFilter")}
        options={statuses.map((key) => ({ key, label: statusLabel(key) }))}
        selected={value || null}
        clearLabel={t("finAllStatuses")}
        onClose={() => setOpen(false)}
        onSelect={(key) => {
          setOpen(false);
          onChange(key ?? "");
        }}
        testID={`${testID}-picker`}
      />
    </>
  );
}

type Feed<T> = ReturnType<typeof usePageFeed<T>>;

/** Loading, failure, empty and "Load more" around a list of rows. */
export function FeedList<T>({
  feed,
  empty,
  children,
  testID,
}: {
  feed: Feed<T>;
  empty: string;
  children: (rows: T[]) => ReactNode;
  testID: string;
}) {
  if (feed.loading) return <SkeletonRows count={3} />;
  if (feed.failed && feed.rows.length === 0)
    return (
      <View style={styles.pad}>
        <ErrorText testID={`${testID}-error`}>{t("loadFailed")}</ErrorText>
        <Button label={t("retry")} kind="outlined" onPress={feed.reload} />
      </View>
    );
  if (feed.rows.length === 0)
    return <EmptyState icon={Wallet} title={empty} testID={`${testID}-empty`} />;
  return (
    <>
      {children(feed.rows)}
      {feed.hasMore ? (
        <View style={styles.pad}>
          <Button
            label={t("loadMore")}
            kind="outlined"
            busy={feed.loadingMore}
            onPress={feed.more}
            testID={`${testID}-more`}
          />
        </View>
      ) : null}
    </>
  );
}

export function Notes({ children }: { children: string }) {
  return (
    <Txt variant="secondary" tone="secondary">
      {children}
    </Txt>
  );
}

const styles = StyleSheet.create({
  track: { height: 8, borderRadius: radius.round, overflow: "hidden" },
  fill: { height: 8, borderRadius: radius.round },
  pad: { padding: space.lg, gap: space.md },
});
