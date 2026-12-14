import {
  branchesList,
  departmentsList,
  organizationGet,
  type Branch,
  type Department,
  type Organization,
} from "@orgflow/api-client";
import {
  Banknote,
  Building2,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  Clock,
  Flag,
  Globe,
  ListTree,
  Plus,
  Mail,
  MapPin,
  Network,
  Phone,
  Scale,
  Store,
} from "lucide-react-native";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { router, useFocusEffect } from "expo-router";
import { Pressable, StyleSheet, View } from "react-native";

import { adminAccess } from "../../../src/admin/permissions";
import { departmentTree } from "../../../src/departmentTree";
import { capitalize } from "../../../src/format";
import { accessFor } from "../../../src/navigation";
import { NotificationBell } from "../../../src/notifications/NotificationBell";
import { useSession } from "../../../src/SessionContext";
import { t } from "../../../src/strings";
import { countryName, currencyName, useReferenceData } from "../../../src/referenceData";
import { radius, space, touch, useTheme } from "../../../src/theme";
import {
  Button,
  EmptyState,
  ErrorText,
  Fab,
  ListGroup,
  ListRow,
  Screen,
  SectionCard,
  SegmentedControl,
  Skeleton,
  StatusPill,
  Txt,
} from "../../../src/ui";

type Mode = "departments" | "branches" | "about";

/** Organization: the department tree, branches and (with permission) the organization profile.
 * Adding departments and branches (with the matching permission) starts here; changes to one are
 * made on its page. */
export default function OrganizationScreen() {
  const { me } = useSession();
  const access = accessFor(me);
  const admin = adminAccess(me);
  const [mode, setMode] = useState<Mode>("departments");
  const [departments, setDepartments] = useState<Department[] | null>(null);
  const [branches, setBranches] = useState<Branch[] | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.all([
      departmentsList({ query: { page_size: 100 } }),
      branchesList({ query: { page_size: 100 } }),
    ])
      .then(([d, b]) => {
        if (!active) return;
        if (d.data && b.data) {
          setDepartments(d.data.results);
          setBranches(b.data.results);
        } else setError(t("loadFailed"));
      })
      .catch(() => active && setError(t("loadFailed")))
      .finally(() => active && setRefreshing(false));
    return () => {
      active = false;
    };
  }, [attempt]);

  const reload = useCallback(() => {
    setError("");
    setAttempt((n) => n + 1);
  }, []);

  // Back from an add or edit form: show the change.
  const seen = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (seen.current) reload();
      seen.current = true;
    }, [reload]),
  );

  const segments = [
    { key: "departments", label: t("departments"), testID: "segment-departments" },
    { key: "branches", label: t("branches"), testID: "segment-branches" },
    ...(access.organizationProfile
      ? [{ key: "about", label: t("aboutOrganization"), testID: "section-organization" }]
      : []),
  ];

  return (
    <Screen
      title={t("organization")}
      trailing={<NotificationBell />}
      overlay={
        mode === "departments" && admin.manageDepartments ? (
          <Fab
            label={t("newDepartment")}
            icon={Plus}
            onPress={() => router.push("/department/new")}
            testID="add-department"
          />
        ) : mode === "branches" && admin.manageBranches ? (
          <Fab
            label={t("newBranch")}
            icon={Plus}
            onPress={() => router.push("/branch/new")}
            testID="add-branch"
          />
        ) : undefined
      }
      contentStyle={
        admin.manageDepartments || admin.manageBranches ? { paddingBottom: 96 } : undefined
      }
      refreshing={refreshing}
      onRefresh={() => {
        setRefreshing(true);
        reload();
      }}
      header={
        <SegmentedControl
          segments={segments}
          value={mode}
          onChange={(key) => setMode(key as Mode)}
        />
      }
    >
      {access.directory && mode !== "about" ? (
        <SectionCard padded={false}>
          <ListRow
            icon={ListTree}
            title={t("orgChart")}
            subtitle={t("orgChartHint")}
            onPress={() => router.push("/org-chart")}
            testID="org-chart-link"
          />
        </SectionCard>
      ) : null}
      {mode === "about" ? (
        <About />
      ) : error ? (
        <View style={styles.gap}>
          <ErrorText>{error}</ErrorText>
          <Button label={t("retry")} kind="outlined" onPress={reload} />
        </View>
      ) : !departments || !branches ? (
        <Placeholder />
      ) : mode === "departments" ? (
        <Departments rows={departments} />
      ) : (
        <Branches rows={branches} />
      )}
    </Screen>
  );
}

function Placeholder() {
  return (
    <View style={styles.gap} testID="loading">
      <Skeleton height={64} />
      <Skeleton height={64} />
      <Skeleton height={64} />
    </View>
  );
}

function Departments({ rows }: { rows: Department[] }) {
  const theme = useTheme();
  const nodes = useMemo(() => departmentTree(rows), [rows]);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  if (!nodes.length) {
    return <EmptyState icon={Network} title={t("departmentsEmpty")} />;
  }
  const toggle = (id: string) =>
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const visible: typeof nodes = [];
  let hiddenBelow: number | null = null;
  for (const node of nodes) {
    if (hiddenBelow !== null) {
      if (node.depth > hiddenBelow) continue;
      hiddenBelow = null;
    }
    visible.push(node);
    if (collapsed.has(node.department.id)) hiddenBelow = node.depth;
  }

  return (
    <SectionCard padded={false}>
      <ListGroup>
        {visible.map(({ department, depth, childCount }) => {
          const open = !collapsed.has(department.id);
          const key = department.code || department.id;
          return (
            <View
              key={department.id}
              style={[styles.deptRow, { paddingLeft: space.xs + depth * 20 }]}
            >
              {childCount > 0 ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={
                    open
                      ? t("collapse", { name: department.name })
                      : t("expand", { name: department.name })
                  }
                  accessibilityState={{ expanded: open }}
                  onPress={() => toggle(department.id)}
                  android_ripple={{ color: theme.ripple, borderless: true }}
                  style={styles.toggle}
                  testID={`department-toggle-${key}`}
                >
                  {open ? (
                    <ChevronDown size={20} strokeWidth={1.75} color={theme.textMuted} />
                  ) : (
                    <ChevronRight size={20} strokeWidth={1.75} color={theme.textMuted} />
                  )}
                </Pressable>
              ) : (
                <View style={styles.toggle}>
                  <View style={[styles.leaf, { backgroundColor: theme.borderStrong }]} />
                </View>
              )}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  department.is_active ? department.name : `${department.name} (${t("inactive")})`
                }
                onPress={() =>
                  router.push({ pathname: "/department/[id]", params: { id: department.id } })
                }
                android_ripple={{ color: theme.ripple }}
                style={styles.deptMain}
                testID={`department-${key}`}
              >
                <View style={styles.flex}>
                  <Txt variant={depth === 0 ? "cardTitle" : "body"} numberOfLines={2}>
                    {department.name}
                  </Txt>
                  {childCount > 0 ? (
                    <Txt variant="caption" tone="muted">
                      {childCount === 1
                        ? t("subDepartmentsOne")
                        : t("subDepartments", { count: childCount })}
                    </Txt>
                  ) : null}
                </View>
                {department.is_active ? null : (
                  <StatusPill label={t("inactiveLabel")} tone="neutral" />
                )}
                <ChevronRight size={18} strokeWidth={1.75} color={theme.textMuted} />
              </Pressable>
            </View>
          );
        })}
      </ListGroup>
    </SectionCard>
  );
}

function Branches({ rows }: { rows: Branch[] }) {
  const theme = useTheme();
  const reference = useReferenceData();
  if (!rows.length) return <EmptyState icon={MapPin} title={t("branchesEmpty")} />;
  return (
    <SectionCard padded={false}>
      <ListGroup>
        {rows.map((branch) => {
          const place = [branch.city, countryName(reference, branch.country)]
            .filter(Boolean)
            .join(", ");
          return (
            <Pressable
              key={branch.id}
              accessibilityRole="button"
              accessibilityLabel={`${branch.name}${place ? `, ${place}` : ""}`}
              onPress={() => router.push({ pathname: "/branch/[id]", params: { id: branch.id } })}
              android_ripple={{ color: theme.ripple }}
              style={styles.branch}
              testID={`branch-${branch.code || branch.id}`}
            >
              <View style={[styles.branchIcon, { backgroundColor: theme.primarySubtle }]}>
                <Store size={20} strokeWidth={1.75} color={theme.primary} />
              </View>
              <View style={styles.flex}>
                <Txt variant="cardTitle" numberOfLines={2}>
                  {branch.name}
                </Txt>
                {place ? (
                  <Txt variant="secondary" tone="secondary" numberOfLines={1}>
                    {place}
                  </Txt>
                ) : null}
              </View>
              {branch.is_active ? null : <StatusPill label={t("inactiveLabel")} tone="neutral" />}
              <ChevronRight size={18} strokeWidth={1.75} color={theme.textMuted} />
            </Pressable>
          );
        })}
      </ListGroup>
    </SectionCard>
  );
}

/** Organization profile and settings (ORG-01, ORG-02 are edited on the web). */
function About() {
  const [organization, setOrganization] = useState<Organization | null>(null);
  const [failed, setFailed] = useState(false);
  const reference = useReferenceData();

  useEffect(() => {
    let active = true;
    organizationGet()
      .then((result) => {
        if (!active) return;
        if (result.data) setOrganization(result.data);
        else setFailed(true);
      })
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, []);

  if (failed) {
    return <EmptyState icon={Building2} title={t("notFound")} testID="organization-missing" />;
  }
  if (!organization) return <Placeholder />;
  return (
    <SectionCard title={organization.name} padded={false}>
      <ListGroup>
        <ListRow icon={Scale} title={t("legalName")} value={organization.legal_name} />
        <ListRow icon={Mail} title={t("workEmail")} value={organization.email} />
        <ListRow icon={Phone} title={t("phone")} value={organization.phone} />
        <ListRow icon={MapPin} title={t("address")} value={organization.address} />
        <ListRow icon={Globe} title={t("website")} value={organization.website} />
        <ListRow
          icon={Flag}
          title={t("country")}
          value={countryName(reference, organization.country)}
        />
        <ListRow
          icon={Banknote}
          title={t("baseCurrency")}
          value={currencyName(reference, organization.base_currency)}
        />
        <ListRow icon={Clock} title={t("timezone")} value={organization.timezone} />
        <ListRow
          icon={CalendarDays}
          title={t("weeklyOffDays")}
          value={organization.weekly_off_days.map(capitalize).join(", ")}
        />
      </ListGroup>
    </SectionCard>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  gap: { gap: space.md },
  deptRow: { minHeight: 52, flexDirection: "row", alignItems: "center" },
  deptMain: {
    flex: 1,
    minHeight: 52,
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    paddingRight: space.lg,
    paddingVertical: space.sm,
  },
  toggle: { width: touch, height: touch, alignItems: "center", justifyContent: "center" },
  leaf: { width: 6, height: 6, borderRadius: 3 },
  branch: {
    minHeight: 60,
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  branchIcon: {
    width: 40,
    height: 40,
    borderRadius: radius.card,
    alignItems: "center",
    justifyContent: "center",
  },
});
