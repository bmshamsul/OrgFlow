import {
  branchesList,
  departmentsList,
  employeesGet,
  employeesList,
  type Employee,
} from "@orgflow/api-client";
import {
  Banknote,
  CalendarDays,
  Clock,
  Lock,
  Network,
  Search,
  Settings2,
} from "lucide-react-native";
import { router } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { capitalize, dateLine, firstNameOf, fullNameOf, greetingFor } from "../../../src/format";
import { accessFor } from "../../../src/navigation";
import { useSession } from "../../../src/SessionContext";
import { t } from "../../../src/strings";
import { space, useTheme } from "../../../src/theme";
import {
  Avatar,
  AvatarStack,
  Chip,
  ListGroup,
  ListRow,
  Notice,
  PersonRow,
  Screen,
  SectionCard,
  Txt,
} from "../../../src/ui";

function openEmployee(id: string) {
  router.push({ pathname: "/employee/[id]", params: { id } });
}

/** Home: who you are, your reporting line and team, and the organization at a glance. */
export default function Home() {
  const { me } = useSession();
  const theme = useTheme();
  const access = accessFor(me);
  const employeeId = me?.employee?.id;
  const [self, setSelf] = useState<Employee | null>(null);
  const [team, setTeam] = useState<{ people: Employee[]; count: number }>({ people: [], count: 0 });
  const [refreshing, setRefreshing] = useState(false);
  const [facts, setFacts] = useState<{ people?: number; departments?: number; branches?: number }>(
    {},
  );
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    if (!employeeId || !access.directory) return undefined;
    // Both calls are best effort: the page still works from /me when they fail.
    const detail = employeesGet({ path: { employee_id: employeeId } })
      .then((r) => active && setSelf(r.data ?? null))
      .catch(() => undefined);
    const reports = employeesList({ query: { manager: employeeId, page_size: 12 } })
      .then((r) => active && setTeam({ people: r.data?.results ?? [], count: r.data?.count ?? 0 }))
      .catch(() => undefined);
    void Promise.all([detail, reports]).then(() => active && setRefreshing(false));
    return () => {
      active = false;
    };
  }, [employeeId, access.directory, attempt]);

  // The organization at a glance: counts only (page_size 1), each shown when the server allows it.
  useEffect(() => {
    let active = true;
    const count = (promise: Promise<{ data?: { count: number } }>) =>
      promise.then((r) => r.data?.count).catch(() => undefined);
    void Promise.all([
      access.directory
        ? count(employeesList({ query: { page_size: 1 } }))
        : Promise.resolve(undefined),
      count(departmentsList({ query: { page_size: 1 } })),
      count(branchesList({ query: { page_size: 1 } })),
    ]).then(([people, departments, branches]) => {
      if (active) setFacts({ people, departments, branches });
    });
    return () => {
      active = false;
    };
  }, [access.directory, attempt]);

  const refresh = useCallback(() => {
    setRefreshing(true);
    setAttempt((n) => n + 1);
  }, []);

  const name = fullNameOf(me);
  const subtitle = [self?.job_title || me?.employee?.job_title, self?.department?.name]
    .filter(Boolean)
    .join(" · ");
  const organization = me?.organization;
  const youId = me?.employee?.id ?? me?.user.id ?? "";
  const body = (
    <View style={styles.youRow}>
      <Avatar name={name} id={youId} size={56} />
      <View style={styles.flex}>
        <Txt variant="sectionTitle" numberOfLines={2}>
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
      subtitle={dateLine()}
      refreshing={refreshing}
      onRefresh={access.directory ? refresh : undefined}
      testID="home"
    >
      <SectionCard padded={false}>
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
          body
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

      {organization ? (
        <SectionCard title={organization.name} padded={false}>
          {facts.people !== undefined || facts.departments !== undefined ? (
            <View style={[styles.facts, { borderColor: theme.border }]} testID="home-facts">
              {(
                [
                  ["people", facts.people, t("factPeople")],
                  ["departments", facts.departments, t("departments")],
                  ["branches", facts.branches, t("branches")],
                ] as const
              )
                .filter(([, value]) => value !== undefined)
                .map(([key, value, label]) => (
                  <View
                    key={key}
                    style={styles.fact}
                    accessible
                    accessibilityLabel={`${value} ${label}`}
                  >
                    <Txt variant="sectionTitle">{String(value)}</Txt>
                    <Txt variant="caption" tone="secondary">
                      {label}
                    </Txt>
                  </View>
                ))}
            </View>
          ) : null}
          <ListGroup>
            <ListRow icon={Clock} title={t("timezone")} value={organization.timezone} />
            {organization.base_currency ? (
              <ListRow
                icon={Banknote}
                title={t("baseCurrency")}
                value={organization.base_currency}
              />
            ) : null}
            {organization.weekly_off_days.length ? (
              <ListRow
                icon={CalendarDays}
                title={t("weeklyOffDays")}
                value={organization.weekly_off_days.map(capitalize).join(", ")}
              />
            ) : null}
          </ListGroup>
        </SectionCard>
      ) : null}

      {!access.directory && !access.organizationProfile ? (
        <Notice testID="no-sections" icon={Lock}>
          {t("noSections")}
        </Notice>
      ) : null}

      <SectionCard title={t("shortcuts")} padded={false}>
        <ListGroup>
          {access.directory ? (
            <ListRow
              icon={Search}
              title={t("findPeople")}
              subtitle={t("findPeopleHint")}
              onPress={() => router.navigate("/directory")}
              testID="shortcut-directory"
            />
          ) : null}
          {access.structure ? (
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
      <View style={styles.spacer} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  facts: {
    flexDirection: "row",
    marginHorizontal: space.xl,
    marginBottom: space.sm,
    paddingBottom: space.lg,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  fact: { flex: 1, gap: 2 },
  youRow: { flexDirection: "row", alignItems: "center", gap: space.lg, padding: space.xl },
  chips: { flexDirection: "row", marginTop: space.sm },
  team: {
    gap: space.md,
    paddingHorizontal: space.xl,
    paddingBottom: space.xl,
    paddingTop: space.xs,
  },
  spacer: { height: space.xs },
});
