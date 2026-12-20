import {
  employeesGet,
  employeesList,
  employeesSummary,
  type Employee,
  type WorkforceSummary,
} from "@orgflow/api-client";
import { ListTree, Lock, Network, Search, Settings2 } from "lucide-react-native";
import { router } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import {
  dateLine,
  firstNameOf,
  fullNameOf,
  greetingFor,
  monthParts,
  shortDay,
} from "../../../src/format";
import { CheckCard } from "../../../src/attendance/CheckCard";
import {
  AnnouncementsCard,
  TodaysEventsCard,
  UnreadMessagesCard,
} from "../../../src/comm/HomeCards";
import { MyOpenClaimsCard } from "../../../src/finance/HomeCard";
import { OverdueInvoicesCard } from "../../../src/sales/HomeCard";
import { MyTasksTodayCard } from "../../../src/work/HomeCard";
import { AwayTodayCard, MyLeaveCard, PendingApprovalsCard } from "../../../src/leave/HomeCards";
import { accessFor } from "../../../src/navigation";
import { TabActions } from "../../../src/comm/TopShortcuts";
import { useSession } from "../../../src/SessionContext";
import { t } from "../../../src/strings";
import { space, useTheme } from "../../../src/theme";
import {
  Avatar,
  AvatarStack,
  BarList,
  Chip,
  ColumnChart,
  ListGroup,
  ListRow,
  Notice,
  PersonRow,
  Screen,
  SectionCard,
  Skeleton,
  StatStrip,
  Txt,
  type BarRow,
} from "../../../src/ui";

const TOP_DEPARTMENTS = 5;
const ANNIVERSARIES_SHOWN = 5;

function openEmployee(id: string) {
  router.push({ pathname: "/employee/[id]", params: { id } });
}

/** Home: for people who may see the directory, the workforce at a glance (headline numbers,
 * headcount by department, new hires, upcoming anniversaries); then who you are, your reporting
 * line and team, and shortcuts. */
export default function Home() {
  const { me } = useSession();
  const theme = useTheme();
  const access = accessFor(me);
  const employeeId = me?.employee?.id;
  const [self, setSelf] = useState<Employee | null>(null);
  const [team, setTeam] = useState<{ people: Employee[]; count: number }>({ people: [], count: 0 });
  const [summary, setSummary] = useState<WorkforceSummary | null>(null);
  const [summaryFailed, setSummaryFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    if (!access.directory) return undefined;
    // Every call is best effort: the page still works from /me when one fails.
    const jobs: Promise<unknown>[] = [];
    // The workforce numbers are for people whose rights reach beyond their own record.
    if (access.reach) {
      jobs.push(
        employeesSummary()
          .then((r) => {
            if (!active) return;
            setSummary(r.data ?? null);
            setSummaryFailed(!r.data);
          })
          .catch(() => active && setSummaryFailed(true)),
      );
    }
    if (employeeId) {
      jobs.push(
        employeesGet({ path: { employee_id: employeeId } })
          .then((r) => active && setSelf(r.data ?? null))
          .catch(() => undefined),
        employeesList({ query: { manager: employeeId, page_size: 12 } })
          .then(
            (r) => active && setTeam({ people: r.data?.results ?? [], count: r.data?.count ?? 0 }),
          )
          .catch(() => undefined),
      );
    }
    void Promise.all(jobs).then(() => active && setRefreshing(false));
    return () => {
      active = false;
    };
  }, [employeeId, access.directory, access.reach, attempt]);

  const refresh = useCallback(() => {
    setRefreshing(true);
    setAttempt((n) => n + 1);
  }, []);

  const name = fullNameOf(me);
  const subtitle = [self?.job_title || me?.employee?.job_title, self?.department?.name]
    .filter(Boolean)
    .join(" · ");
  const youId = me?.employee?.id ?? me?.user.id ?? "";
  const body = (
    <View style={styles.youRow}>
      <Avatar name={name} id={youId} size={56} />
      <View style={styles.flex}>
        <Txt variant="cardTitle" numberOfLines={2}>
          {name}
        </Txt>
        {subtitle ? (
          <Txt variant="secondary" tone="secondary" numberOfLines={2}>
            {subtitle}
          </Txt>
        ) : null}
        {!me?.employee ? (
          <Txt variant="secondary" tone="muted">
            {t("noEmployeeLinked")}
          </Txt>
        ) : null}
        {self?.branch ? (
          <View style={styles.chips}>
            <Chip label={self.branch.name} />
          </View>
        ) : null}
      </View>
    </View>
  );

  return (
    <Screen
      title={greetingFor(firstNameOf(me))}
      trailing={<TabActions />}
      subtitle={dateLine()}
      refreshing={refreshing}
      onRefresh={access.directory ? refresh : undefined}
      testID="home"
    >
      <CheckCard />
      <UnreadMessagesCard />
      <AnnouncementsCard />
      <TodaysEventsCard />
      <PendingApprovalsCard />
      <MyLeaveCard />
      <AwayTodayCard />
      <MyTasksTodayCard />
      <MyOpenClaimsCard />
      <OverdueInvoicesCard />

      {access.directory && access.reach ? (
        <Dashboard summary={summary} failed={summaryFailed} />
      ) : null}

      <SectionCard title={t("you")} padded={false}>
        {employeeId && access.directory ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${t("you")}: ${name}`}
            onPress={() => openEmployee(employeeId)}
            android_ripple={{ color: theme.ripple }}
            testID="home-you"
          >
            {body}
          </Pressable>
        ) : (
          <View testID="home-you">{body}</View>
        )}
      </SectionCard>

      {self?.manager ? (
        <SectionCard title={t("reportsTo")} padded={false}>
          <PersonRow
            id={self.manager.id}
            name={self.manager.full_name}
            detail={self.manager.employee_code}
            onPress={() => openEmployee(self.manager?.id ?? "")}
            testID={`home-manager-${self.manager.employee_code}`}
          />
        </SectionCard>
      ) : null}

      {team.count > 0 ? (
        <SectionCard title={t("yourTeam")} padded={false}>
          <View style={styles.team} testID="home-team">
            <AvatarStack people={team.people.map((p) => ({ id: p.id, name: p.full_name }))} />
            <Txt variant="secondary" tone="secondary">
              {team.people
                .slice(0, 3)
                .map((p) => p.first_name || p.full_name)
                .join(", ") + (team.count > 3 ? ` +${team.count - 3}` : "")}
            </Txt>
          </View>
        </SectionCard>
      ) : null}

      {!access.directory && !access.organizationProfile ? (
        <Notice testID="no-sections" icon={Lock}>
          {t("noSections")}
        </Notice>
      ) : null}

      <SectionCard title={t("shortcuts")} padded={false}>
        <ListGroup>
          {access.directory && access.reach ? (
            <ListRow
              icon={ListTree}
              title={t("orgChart")}
              subtitle={t("orgChartHint")}
              onPress={() => router.push("/org-chart")}
              testID="shortcut-org-chart"
            />
          ) : null}
          {access.directory && access.reach ? (
            <ListRow
              icon={Search}
              title={t("findPeople")}
              subtitle={t("findPeopleHint")}
              onPress={() => router.navigate("/directory")}
              testID="shortcut-directory"
            />
          ) : null}
          {access.structure && access.reach ? (
            <ListRow
              icon={Network}
              title={t("viewStructure")}
              subtitle={t("viewStructureHint")}
              onPress={() => router.navigate("/organization")}
              testID="shortcut-structure"
            />
          ) : null}
          <ListRow
            icon={Settings2}
            title={t("openMyAccount")}
            subtitle={t("openMyAccountHint")}
            onPress={() => router.navigate("/profile")}
            testID="shortcut-profile"
          />
        </ListGroup>
      </SectionCard>
    </Screen>
  );
}

/** Headline numbers and charts for the people the viewer may see. */
function Dashboard({ summary, failed }: { summary: WorkforceSummary | null; failed: boolean }) {
  if (!summary) {
    return failed ? (
      <Notice testID="summary-failed">{t("summaryFailed")}</Notice>
    ) : (
      <View style={styles.gap} testID="summary-loading">
        <Skeleton height={76} />
        <Skeleton height={140} />
      </View>
    );
  }

  const departments = summary.by_department;
  const top = departments.slice(0, TOP_DEPARTMENTS);
  const rest = departments.slice(TOP_DEPARTMENTS).reduce((sum, d) => sum + d.count, 0);
  const bars: BarRow[] = top.map((d, index) => ({
    key: d.id ?? `none-${index}`,
    label: d.name || t("noDepartment"),
    value: d.count,
    onPress: d.id
      ? () => router.push({ pathname: "/department/[id]", params: { id: d.id ?? "" } })
      : undefined,
    testID: d.id ? `bar-department-${d.id}` : undefined,
  }));
  if (rest > 0) bars.push({ key: "others", label: t("others"), value: rest, muted: true });

  const months = summary.hires_by_month.map((m) => ({ ...m, ...monthParts(m.month) }));
  const hiresTotal = months.reduce((sum, m) => sum + m.count, 0);

  return (
    <>
      <StatStrip
        testID="home-facts"
        stats={[
          { key: "headcount", label: t("headcount"), value: summary.active },
          { key: "new", label: t("newThisMonth"), value: summary.joined_this_month },
          { key: "left", label: t("leftLast90"), value: summary.left_last_90_days },
        ]}
      />

      {bars.length ? (
        <SectionCard title={t("headcountByDepartment")} testID="chart-departments">
          <BarList rows={bars} />
        </SectionCard>
      ) : null}

      <SectionCard title={t("newHires")} testID="chart-hires">
        <View style={styles.gap}>
          <Txt variant="secondary" tone="secondary">
            {t("newHiresTotal", { count: hiresTotal })}
          </Txt>
          <ColumnChart
            testID="hires-chart"
            label={t("newHiresBy", {
              values: months.map((m) => `${m.name} ${m.count}`).join(", "),
            })}
            columns={months.map((m) => ({
              key: m.month,
              initial: m.initial,
              value: m.count,
              spoken: `${m.name} ${m.count}`,
            }))}
          />
        </View>
      </SectionCard>

      <SectionCard title={t("upcomingAnniversaries")} padded={false} testID="anniversaries">
        {summary.anniversaries.length ? (
          <ListGroup>
            {summary.anniversaries.slice(0, ANNIVERSARIES_SHOWN).map((a) => (
              <PersonRow
                key={a.employee.id}
                id={a.employee.id}
                name={a.employee.full_name}
                detail={`${a.years === 1 ? t("yearsOne") : t("years", { count: a.years })} · ${shortDay(a.date)}`}
                onPress={() => openEmployee(a.employee.id)}
                testID={`anniversary-${a.employee.employee_code}`}
              />
            ))}
          </ListGroup>
        ) : (
          <View style={styles.pad}>
            <Txt variant="body" tone="secondary" testID="no-anniversaries">
              {t("noAnniversaries")}
            </Txt>
          </View>
        )}
      </SectionCard>
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  gap: { gap: space.md },
  pad: { padding: space.lg },
  youRow: { flexDirection: "row", alignItems: "center", gap: space.lg, padding: space.lg },
  chips: { flexDirection: "row", marginTop: space.sm },
  team: {
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingBottom: space.lg,
    paddingTop: space.md,
  },
});
