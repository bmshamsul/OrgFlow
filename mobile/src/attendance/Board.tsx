/** Team attendance: who is in, late, absent or on leave on a day (for the people the person may
 * see), with the correction requests of those people on a second tab. */
import { attendanceBoard, attendanceCorrectionsList, attendanceMyToday } from "@orgflow/api-client";
import { ClipboardList, Users } from "lucide-react-native";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import { call, useLoad } from "../admin/api";
import { useBranches, useDepartments } from "../admin/data";
import { useFeed } from "../admin/paging";
import { attendanceAccess } from "../features";
import { useSession } from "../SessionContext";
import { t } from "../strings";
import { space } from "../theme";
import {
  Button,
  DateField,
  EmptyState,
  ErrorText,
  FilterChip,
  ListGroup,
  ListRow,
  Picker,
  Screen,
  SearchField,
  SectionCard,
  SegmentedControl,
  SkeletonRows,
  StatStrip,
  StatusPill,
} from "../ui";
import { CorrectionRow } from "./MyAttendance";
import {
  clock,
  statusLabel,
  statusTone,
  type Correction,
  type EmployeeRef,
  type Today,
} from "./model";

const PAGE_SIZE = 25;
const STATUSES = [
  "present",
  "late",
  "incomplete",
  "absent",
  "on_leave",
  "holiday",
  "weekly_off",
  "not_yet",
] as const;

type Row = {
  employee: EmployeeRef;
  status: string;
  late: boolean;
  flagged: boolean;
  check_in_at: string | null;
  check_out_at: string | null;
  worked_minutes: number;
};

export function TeamAttendance() {
  const { me } = useSession();
  const access = attendanceAccess(me);
  const [mode, setMode] = useState("board");
  const segments = [
    ...(access.team
      ? [{ key: "board", label: t("attBoardSegmentBoard"), testID: "att-segment-board" }]
      : []),
    ...(access.teamCorrections
      ? [
          {
            key: "corrections",
            label: t("attBoardSegmentCorrections"),
            testID: "att-segment-corrections",
          },
        ]
      : []),
  ];
  const active = segments.some((s) => s.key === mode) ? mode : (segments[0]?.key ?? "board");
  return (
    <Screen
      testID="att-team"
      header={
        segments.length > 1 ? (
          <View style={styles.pinned}>
            <SegmentedControl value={active} onChange={setMode} segments={segments} />
          </View>
        ) : undefined
      }
    >
      {active === "board" ? <Board /> : <TeamCorrections />}
    </Screen>
  );
}

function Board() {
  const today = useLoad(() => call(attendanceMyToday()), "board-today");
  const info = (today.data as unknown as Today | null) ?? null;
  const zone = info?.time_zone ?? "";
  const [date, setDate] = useState("");
  const shown = date || info?.date || "";
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [department, setDepartment] = useState("");
  const [branch, setBranch] = useState("");
  const [pick, setPick] = useState<"status" | "department" | "branch" | null>(null);
  const departments = useDepartments();
  const branches = useBranches();

  useEffect(() => {
    const timer = setTimeout(() => setQ(text.trim()), text ? 300 : 0);
    return () => clearTimeout(timer);
  }, [text]);

  const [counts, setCounts] = useState<Record<string, number>>({});
  const feed = useFeed<Row, number>(
    async (page) => {
      const number = page ?? 1;
      const result = await call(
        attendanceBoard({
          query: {
            date: shown,
            status: status || undefined,
            department: department || undefined,
            branch: branch || undefined,
            q: q || undefined,
            page: number,
            page_size: PAGE_SIZE,
          },
        }),
      );
      if (!result.ok) return result;
      setCounts(result.data.summary as Record<string, number>);
      const next = number * PAGE_SIZE < result.data.count ? number + 1 : null;
      return {
        ok: true,
        data: {
          rows: result.data.results as unknown as Row[],
          next,
          count: result.data.count,
        },
      };
    },
    `${shown}|${status}|${department}|${branch}|${q}`,
    Boolean(shown),
  );
  const reload = feed.reload;
  const seen = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (seen.current) reload();
      seen.current = true;
    }, [reload]),
  );

  return (
    <>
      <DateField
        label={t("attBoardDate")}
        value={shown}
        onChange={setDate}
        testID="att-board-date"
      />
      <StatStrip
        testID="att-board-summary"
        stats={[
          {
            key: "in",
            label: t("attBoardIn"),
            value: (counts.present ?? 0) + (counts.late ?? 0) + (counts.incomplete ?? 0),
          },
          { key: "late", label: t("attSummaryLate"), value: counts.late ?? 0 },
          { key: "absent", label: t("attSummaryAbsent"), value: counts.absent ?? 0 },
          { key: "leave", label: t("attSummaryLeave"), value: counts.on_leave ?? 0 },
        ]}
      />
      <SearchField
        value={text}
        onChangeText={setText}
        placeholder={t("attBoardSearch")}
        testID="att-board-search"
      />
      <View style={styles.filters} accessibilityRole="search">
        <FilterChip
          label={t("attBoardStatus")}
          value={status ? statusLabel(status) : null}
          onPress={() => setPick("status")}
          testID="att-filter-status"
        />
        <FilterChip
          label={t("attBoardDepartment")}
          value={departments.data?.find((d) => d.id === department)?.name ?? null}
          onPress={() => setPick("department")}
          testID="att-filter-department"
        />
        <FilterChip
          label={t("attBoardBranch")}
          value={branches.data?.find((b) => b.id === branch)?.name ?? null}
          onPress={() => setPick("branch")}
          testID="att-filter-branch"
        />
      </View>

      <SectionCard padded={false} testID="att-board">
        {feed.loading ? (
          <SkeletonRows count={4} />
        ) : feed.failed ? (
          <View style={styles.pad}>
            <ErrorText>{t("loadFailed")}</ErrorText>
            <Button label={t("retry")} kind="outlined" onPress={feed.reload} />
          </View>
        ) : feed.rows.length === 0 ? (
          <EmptyState icon={Users} title={t("attBoardEmpty")} testID="att-board-empty" />
        ) : (
          <ListGroup>
            {feed.rows.map((r) => (
              <ListRow
                key={r.employee.id}
                title={r.employee.full_name}
                subtitle={[
                  r.employee.employee_code,
                  r.check_in_at
                    ? r.check_out_at
                      ? t("attBoardTimes", {
                          in: clock(r.check_in_at, zone),
                          out: clock(r.check_out_at, zone),
                        })
                      : t("attBoardTimeIn", { in: clock(r.check_in_at, zone) })
                    : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
                trailing={<StatusPill label={statusLabel(r.status)} tone={statusTone(r.status)} />}
                onPress={() =>
                  router.push({
                    pathname: "/employee/[id]",
                    params: { id: r.employee.id, tab: "attendance" },
                  })
                }
                testID={`att-board-${r.employee.employee_code ?? r.employee.id}`}
              />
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
              testID="att-board-more"
            />
          </View>
        ) : null}
      </SectionCard>

      <Picker
        visible={pick === "status"}
        title={t("attBoardStatus")}
        options={STATUSES.map((s) => ({ key: s, label: statusLabel(s) }))}
        selected={status || null}
        clearLabel={t("attBoardAllStatuses")}
        onClose={() => setPick(null)}
        onSelect={(key) => {
          setStatus(key ?? "");
          setPick(null);
        }}
        testID="picker-att-status"
      />
      <Picker
        visible={pick === "department"}
        title={t("attBoardDepartment")}
        options={(departments.data ?? []).map((d) => ({ key: d.id, label: d.name }))}
        selected={department || null}
        clearLabel={t("attBoardAllDepartments")}
        onClose={() => setPick(null)}
        onSelect={(key) => {
          setDepartment(key ?? "");
          setPick(null);
        }}
        testID="picker-att-department"
      />
      <Picker
        visible={pick === "branch"}
        title={t("attBoardBranch")}
        options={(branches.data ?? []).map((b) => ({ key: b.id, label: b.name }))}
        selected={branch || null}
        clearLabel={t("attBoardAllBranches")}
        onClose={() => setPick(null)}
        onSelect={(key) => {
          setBranch(key ?? "");
          setPick(null);
        }}
        testID="picker-att-branch"
      />
    </>
  );
}

function TeamCorrections() {
  const [mode, setMode] = useState("pending");
  const feed = useFeed<Correction, number>(async (page) => {
    const number = page ?? 1;
    const result = await call(
      attendanceCorrectionsList({
        query: {
          status: mode === "all" ? undefined : mode,
          page: number,
          page_size: PAGE_SIZE,
        },
      }),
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
  }, mode);
  return (
    <>
      <SegmentedControl
        value={mode}
        onChange={setMode}
        segments={[
          { key: "pending", label: t("attBoardCorrectionsFilter"), testID: "att-corr-pending" },
          { key: "all", label: t("attBoardCorrectionsAll"), testID: "att-corr-all" },
        ]}
      />
      <SectionCard padded={false} testID="att-team-corrections">
        {feed.loading ? (
          <SkeletonRows count={3} />
        ) : feed.failed ? (
          <View style={styles.pad}>
            <ErrorText>{t("loadFailed")}</ErrorText>
            <Button label={t("retry")} kind="outlined" onPress={feed.reload} />
          </View>
        ) : feed.rows.length === 0 ? (
          <EmptyState
            icon={ClipboardList}
            title={t("attCorrectionsNone")}
            testID="att-team-corrections-empty"
          />
        ) : (
          <ListGroup>
            {feed.rows.map((c) => (
              <CorrectionRow key={c.id} c={c} showEmployee testID={`att-team-correction-${c.id}`} />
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
            />
          </View>
        ) : null}
      </SectionCard>
    </>
  );
}

const styles = StyleSheet.create({
  pinned: { padding: space.lg, paddingBottom: 0 },
  filters: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  pad: { padding: space.lg, gap: space.md },
});
