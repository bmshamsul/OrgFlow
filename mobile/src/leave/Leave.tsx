/** Leave for the signed-in user: balances and own applications, the team calendar (a list by
 * day) and the leave requests of the people in scope. */
import { useParamState } from "../paramState";
import { useOrgToday } from "../orgDate";
import {
  leaveApplicationsList,
  leaveCalendar,
  leaveMyApplicationsList,
  leaveMyBalances,
  type LeaveApplication,
} from "@orgflow/api-client";
import { CalendarDays, Plus } from "lucide-react-native";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import { call } from "../admin/api";
import { takeFlash } from "../admin/flash";
import { useFeed } from "../admin/paging";
import { leaveAccess } from "../features";
import { useSession } from "../SessionContext";
import { t } from "../strings";
import { space, useTheme } from "../theme";
import {
  Button,
  EmptyState,
  ErrorText,
  ListGroup,
  ListRow,
  Screen,
  SectionCard,
  SegmentedControl,
  Skeleton,
  SkeletonRows,
  Snackbar,
  TabsBar,
  Txt,
} from "../ui";
import { useLoad } from "../admin/api";
import {
  LeaveStatus,
  addDays,
  colorOf,
  dayHeading,
  daysText,
  num,
  rangeText,
  type Application,
  type Balance,
} from "./common";

const PAGE_SIZE = 25;
const SPAN = 14;

export function BalanceRows({ balances }: { balances: Balance[] }) {
  const theme = useTheme();
  if (balances.length === 0)
    return (
      <View style={styles.pad}>
        <Txt variant="body" tone="secondary" testID="leave-no-balances">
          {t("leaveNoBalances")}
        </Txt>
      </View>
    );
  return (
    <ListGroup>
      {balances.map((b) => {
        const total = Number(b.entitlement) + Number(b.carried) + Number(b.adjusted);
        return (
          <View
            key={b.leave_type.id}
            style={styles.balance}
            accessible
            accessibilityLabel={`${b.leave_type.name}: ${
              Number(b.available) === 1
                ? t("leaveAvailableOne")
                : t("leaveAvailable", { count: num(b.available) })
            }, ${t("leaveOf", { used: num(b.used), total: num(total) })}`}
            testID={`balance-${b.leave_type.code}`}
          >
            <View style={[styles.swatch, { backgroundColor: colorOf(b.leave_type.color) }]} />
            <View style={styles.flex}>
              <Txt variant="body">{b.leave_type.name}</Txt>
              <Txt variant="secondary" tone="secondary">
                {t("leaveOf", { used: num(b.used), total: num(total) })}
              </Txt>
            </View>
            <Txt
              variant="cardTitle"
              style={{ color: theme.text }}
              testID={`balance-available-${b.leave_type.code}`}
            >
              {Number(b.available) === 1
                ? t("leaveAvailableOne")
                : t("leaveAvailable", { count: num(b.available) })}
            </Txt>
          </View>
        );
      })}
    </ListGroup>
  );
}

export function ApplicationRow({
  a,
  showEmployee = false,
  testID,
}: {
  a: Application;
  showEmployee?: boolean;
  testID?: string;
}) {
  return (
    <ListRow
      title={showEmployee && a.employee ? a.employee.full_name : a.leave_type.name}
      subtitle={[
        showEmployee ? a.leave_type.name : "",
        rangeText(a.start_date, a.end_date),
        a.half_day ? t("leaveHalfDay") : daysText(a.days),
      ]
        .filter(Boolean)
        .join(" · ")}
      trailing={<LeaveStatus status={a.status} notice={a.is_notice} />}
      onPress={() => router.push({ pathname: "/leave/application/[id]", params: { id: a.id } })}
      testID={testID ?? `application-${a.id}`}
    />
  );
}

function Mine() {
  const balances = useLoad(() => call(leaveMyBalances()), "balances");
  const feed = useFeed<LeaveApplication, number>(async (page) => {
    const number = page ?? 1;
    const result = await call(
      leaveMyApplicationsList({ query: { page: number, page_size: PAGE_SIZE } }),
    );
    if (!result.ok) return result;
    const next = number * PAGE_SIZE < result.data.count ? number + 1 : null;
    return { ok: true, data: { rows: result.data.results, next, count: result.data.count } };
  }, "mine");
  const reloadBalances = balances.reload;
  const reloadFeed = feed.reload;
  const seen = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (seen.current) {
        reloadBalances();
        reloadFeed();
      }
      seen.current = true;
    }, [reloadBalances, reloadFeed]),
  );
  return (
    <>
      <SectionCard title={t("leaveBalances")} padded={false} testID="leave-balances">
        {balances.data ? (
          <BalanceRows balances={balances.data as unknown as Balance[]} />
        ) : balances.failed ? (
          <View style={styles.pad}>
            <ErrorText>{t("loadFailed")}</ErrorText>
          </View>
        ) : (
          <View style={styles.pad}>
            <Skeleton height={48} />
          </View>
        )}
      </SectionCard>
      <SectionCard title={t("leaveApplications")} padded={false} testID="leave-applications">
        {feed.loading ? (
          <SkeletonRows count={3} />
        ) : feed.failed ? (
          <View style={styles.pad}>
            <ErrorText>{t("loadFailed")}</ErrorText>
            <Button label={t("retry")} kind="outlined" onPress={feed.reload} />
          </View>
        ) : feed.rows.length === 0 ? (
          <EmptyState icon={CalendarDays} title={t("leaveNoApplications")} testID="leave-empty" />
        ) : (
          <ListGroup>
            {feed.rows.map((a) => (
              <ApplicationRow key={a.id} a={a as unknown as Application} />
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
              testID="leave-load-more"
            />
          </View>
        ) : null}
      </SectionCard>
    </>
  );
}

type CalendarItem = {
  application_id: string;
  employee: { id: string; full_name: string };
  leave_type: { id: string; name: string; color: number };
  start_date: string;
  end_date: string;
  half_day: boolean;
  days: string;
  status: string;
};

function Calendar() {
  const orgDay = useOrgToday();
  const [from, setFrom] = useState(orgDay);
  const to = addDays(from, SPAN - 1);
  const loaded = useLoad(() => call(leaveCalendar({ query: { from, to } })), from);
  const items = (loaded.data ?? []) as unknown as CalendarItem[];
  const days = Array.from({ length: SPAN }, (_, i) => addDays(from, i))
    .map((day) => ({
      day,
      rows: items.filter((i) => i.start_date <= day && day <= i.end_date),
    }))
    .filter((d) => d.rows.length > 0);
  return (
    <>
      <View style={styles.rangeBar}>
        <Button
          label={t("leaveCalendarPrev")}
          kind="outlined"
          fullWidth={false}
          onPress={() => setFrom(addDays(from, -SPAN))}
          testID="calendar-prev"
        />
        <Txt variant="label" tone="secondary" testID="calendar-range">
          {rangeText(from, to)}
        </Txt>
        <Button
          label={t("leaveCalendarNext")}
          kind="outlined"
          fullWidth={false}
          onPress={() => setFrom(addDays(from, SPAN))}
          testID="calendar-next"
        />
      </View>
      {loaded.loading && !loaded.data ? (
        <SkeletonRows count={3} />
      ) : loaded.failed ? (
        <ErrorText>{t("loadFailed")}</ErrorText>
      ) : days.length === 0 ? (
        <SectionCard>
          <EmptyState icon={CalendarDays} title={t("leaveNoTeam")} testID="calendar-empty" />
        </SectionCard>
      ) : (
        days.map(({ day, rows }) => (
          <SectionCard
            key={day}
            title={dayHeading(day)}
            padded={false}
            testID={`calendar-day-${day}`}
          >
            <ListGroup>
              {rows.map((r) => (
                <ListRow
                  key={`${day}-${r.application_id}`}
                  title={r.employee.full_name}
                  subtitle={[
                    r.leave_type.name,
                    r.half_day ? t("leaveHalfDay") : "",
                    r.status === "pending" ? t("leaveCalendarPending") : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  onPress={() =>
                    router.push({
                      pathname: "/leave/application/[id]",
                      params: { id: r.application_id },
                    })
                  }
                  testID={`calendar-${r.application_id}`}
                />
              ))}
            </ListGroup>
          </SectionCard>
        ))
      )}
    </>
  );
}

function Team() {
  const [status, setStatus] = useParamState("status", "pending");
  const feed = useFeed<LeaveApplication, number>(async (page) => {
    const number = page ?? 1;
    const result = await call(
      leaveApplicationsList({
        query: {
          status: status === "all" ? undefined : status,
          page: number,
          page_size: PAGE_SIZE,
        },
      }),
    );
    if (!result.ok) return result;
    const next = number * PAGE_SIZE < result.data.count ? number + 1 : null;
    return { ok: true, data: { rows: result.data.results, next, count: result.data.count } };
  }, status);
  return (
    <>
      <SegmentedControl
        value={status}
        onChange={setStatus}
        segments={[
          { key: "pending", label: t("leave.status.pending"), testID: "team-pending" },
          { key: "approved", label: t("leave.status.approved"), testID: "team-approved" },
          { key: "all", label: t("all"), testID: "team-all" },
        ]}
      />
      <SectionCard padded={false} testID="leave-team">
        {feed.loading ? (
          <SkeletonRows count={3} />
        ) : feed.failed ? (
          <View style={styles.pad}>
            <ErrorText>{t("loadFailed")}</ErrorText>
            <Button label={t("retry")} kind="outlined" onPress={feed.reload} />
          </View>
        ) : feed.rows.length === 0 ? (
          <EmptyState icon={CalendarDays} title={t("leaveNoTeamRequests")} testID="team-empty" />
        ) : (
          <ListGroup>
            {feed.rows.map((a) => (
              <ApplicationRow
                key={a.id}
                a={a as unknown as Application}
                showEmployee
                testID={`team-application-${a.id}`}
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
            />
          </View>
        ) : null}
      </SectionCard>
    </>
  );
}

export function LeaveScreen() {
  const { me } = useSession();
  const access = leaveAccess(me);
  const tabs = [
    ...(access.mine || access.balances
      ? [{ key: "mine", label: t("leaveMine"), testID: "leave-tab-mine" }]
      : []),
    ...(access.team
      ? [
          { key: "calendar", label: t("leaveCalendar"), testID: "leave-tab-calendar" },
          { key: "team", label: t("leaveTeam"), testID: "leave-tab-team" },
        ]
      : []),
  ];
  const [tab, setTab] = useState(tabs[0]?.key ?? "mine");
  const [message, setMessage] = useState("");
  useFocusEffect(
    useCallback(() => {
      const saved = takeFlash();
      if (saved) setMessage(saved);
    }, []),
  );
  return (
    <Screen
      testID="leave"
      header={tabs.length > 1 ? <TabsBar tabs={tabs} value={tab} onChange={setTab} /> : undefined}
      overlay={<Snackbar message={message} onDismiss={() => setMessage("")} testID="leave-flash" />}
    >
      {tab === "mine" && access.request ? (
        <Button
          label={t("leaveRequest")}
          icon={Plus}
          onPress={() => router.push("/leave/request")}
          testID="leave-request"
        />
      ) : null}
      {tab === "mine" ? <Mine /> : tab === "calendar" ? <Calendar /> : <Team />}
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  pad: { padding: space.lg, gap: space.md },
  balance: { flexDirection: "row", alignItems: "center", gap: space.md, padding: space.lg },
  swatch: { width: 10, height: 36, borderRadius: 5 },
  rangeBar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
});
