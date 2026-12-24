/** My attendance: my month (calendar and the records of a chosen day) and my correction requests. */
import {
  attendanceMyCorrectionsList,
  attendanceMyHistory,
  attendanceMyToday,
} from "@orgflow/api-client";
import { ClipboardList } from "lucide-react-native";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import { call, useLoad, type Outcome } from "../admin/api";
import { takeFlash } from "../admin/flash";
import { useFeed } from "../admin/paging";
import { attendanceAccess } from "../features";
import { useSession } from "../SessionContext";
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
  Snackbar,
  StatusPill,
} from "../ui";
import { MonthView } from "./MonthView";
import {
  CORRECTION_WINDOW_DAYS,
  correctionLabel,
  daysBetween,
  kindLabel,
  longDate,
  type Correction,
  type Day,
  type History,
  type Today,
} from "./model";

const PAGE_SIZE = 15;

export function correctionTone(status: string): "success" | "warning" | "neutral" {
  return status === "approved" ? "success" : status === "pending" ? "warning" : "neutral";
}

export function CorrectionRow({
  c,
  showEmployee = false,
  testID,
}: {
  c: Correction;
  showEmployee?: boolean;
  testID?: string;
}) {
  return (
    <ListRow
      title={showEmployee ? c.employee.full_name : longDate(c.work_date)}
      subtitle={showEmployee ? longDate(c.work_date) : c.reason}
      trailing={<StatusPill label={correctionLabel(c.status)} tone={correctionTone(c.status)} />}
      onPress={() => router.push({ pathname: "/attendance/correction/[id]", params: { id: c.id } })}
      testID={testID ?? `att-correction-${c.id}`}
    />
  );
}

export function MyAttendance() {
  const { me } = useSession();
  const access = attendanceAccess(me);
  const today = useLoad(() => call(attendanceMyToday()), "my-today", access.mine);
  const [message, setMessage] = useState("");
  const feed = useFeed<Correction, number>(
    async (page) => {
      const number = page ?? 1;
      const result = await call(
        attendanceMyCorrectionsList({ query: { page: number, page_size: PAGE_SIZE } }),
      );
      if (!result.ok) return result;
      const next = number * PAGE_SIZE < result.data.count ? number + 1 : null;
      return {
        ok: true,
        data: {
          rows: result.data.results as unknown as Correction[],
          next,
          count: result.data.count,
        },
      };
    },
    "mine",
    access.correct,
  );
  const reloadFeed = feed.reload;
  const seen = useRef(false);
  const [version, setVersion] = useState(0);
  useFocusEffect(
    useCallback(() => {
      const saved = takeFlash();
      if (saved) setMessage(saved);
      if (seen.current) {
        reloadFeed();
        setVersion((v) => v + 1);
      }
      seen.current = true;
    }, [reloadFeed]),
  );
  const info = (today.data as unknown as Today | null) ?? null;
  const date = info?.date ?? "";

  const actions = (day: Day) => {
    const canCorrect =
      access.correct && day.date <= date && daysBetween(day.date, date) <= CORRECTION_WINDOW_DAYS;
    const explain = access.explain ? (day.needs_explanation ?? []) : [];
    if (!canCorrect && explain.length === 0) return null;
    return (
      <>
        {explain.map((kind) => (
          <Button
            key={kind}
            label={t("attExplainKind", { kind: kindLabel(kind) })}
            kind="outlined"
            onPress={() =>
              router.push({
                pathname: "/attendance/explain",
                params: { date: day.date, kind, by: day.explain_by ?? "" },
              })
            }
            testID={`att-explain-${kind}`}
          />
        ))}
        {canCorrect ? (
          <Button
            label={t("attRequestCorrection")}
            kind="outlined"
            onPress={() =>
              router.push({ pathname: "/attendance/correction/new", params: { date: day.date } })
            }
            testID="att-request-correction"
          />
        ) : null}
      </>
    );
  };

  return (
    <Screen
      testID="attendance"
      overlay={<Snackbar message={message} onDismiss={() => setMessage("")} testID="att-flash" />}
    >
      {!info ? (
        today.failed ? (
          <View style={styles.gap}>
            <ErrorText>{t("attLoadFailed")}</ErrorText>
            <Button label={t("retry")} kind="outlined" onPress={today.reload} />
          </View>
        ) : (
          <Skeleton height={120} />
        )
      ) : (
        <MonthView
          load={async (month) =>
            (await call(attendanceMyHistory({ query: { month } }))) as unknown as Outcome<History>
          }
          scope={`mine|${version}`}
          zone={info.time_zone}
          today={info.date}
          actions={actions}
        />
      )}

      {access.correct ? (
        <SectionCard title={t("attCorrections")} padded={false} testID="att-corrections">
          {feed.loading ? (
            <SkeletonRows count={2} />
          ) : feed.failed ? (
            <View style={styles.pad}>
              <ErrorText>{t("loadFailed")}</ErrorText>
              <Button label={t("retry")} kind="outlined" onPress={feed.reload} />
            </View>
          ) : feed.rows.length === 0 ? (
            <EmptyState
              icon={ClipboardList}
              title={t("attCorrectionsNone")}
              testID="att-corrections-empty"
            />
          ) : (
            <ListGroup>
              {feed.rows.map((c) => (
                <CorrectionRow key={c.id} c={c} />
              ))}
            </ListGroup>
          )}
          {feed.hasMore ? (
            <View style={styles.pad}>
              <Button
                label={t("loadMore")}
                kind="outlined"
                busy={feed.loadingMore}
                onPress={feed.more}
                testID="att-corrections-more"
              />
            </View>
          ) : null}
        </SectionCard>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  gap: { gap: space.md },
  pad: { padding: space.lg, gap: space.md },
});
