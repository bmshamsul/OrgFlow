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
  Mail,
  MapPin,
  Network,
  Phone,
  Scale,
  Store,
} from "lucide-react-native";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { departmentTree } from "../../../src/departmentTree";
import { capitalize } from "../../../src/format";
import { accessFor } from "../../../src/navigation";
import { useSession } from "../../../src/SessionContext";
import { t } from "../../../src/strings";
import { space, useTheme } from "../../../src/theme";
import {
  Button,
  Chip,
  EmptyState,
  ErrorText,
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

/** Organization: the department tree, branches and (with permission) the organization profile,
 * all read-only. Changes are made on the web. */
export default function OrganizationScreen() {
  const { me } = useSession();
  const access = accessFor(me);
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
          const label = department.is_active
            ? department.name
            : `${department.name} (${t("inactive")})`;
          const content = (
            <>
              <View style={styles.toggle}>
                {childCount > 0 ? (
                  open ? (
                    <ChevronDown size={20} strokeWidth={1.75} color={theme.textMuted} />
                  ) : (
                    <ChevronRight size={20} strokeWidth={1.75} color={theme.textMuted} />
                  )
                ) : (
                  <View style={[styles.leaf, { backgroundColor: theme.borderStrong }]} />
                )}
              </View>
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
            </>
          );
          const rowStyle = [styles.deptRow, { paddingLeft: space.sm + depth * 20 }];
          return childCount > 0 ? (
            <Pressable
              key={department.id}
              accessibilityRole="button"
              accessibilityLabel={label}
              accessibilityState={{ expanded: open }}
              accessibilityHint={
                open
                  ? t("collapse", { name: department.name })
                  : t("expand", { name: department.name })
              }
              onPress={() => toggle(department.id)}
              android_ripple={{ color: theme.ripple }}
              style={rowStyle}
              testID={`department-${department.code || department.id}`}
            >
              {content}
            </Pressable>
          ) : (
            <View
              key={department.id}
              accessible
              accessibilityLabel={label}
              style={rowStyle}
              testID={`department-${department.code || department.id}`}
            >
              {content}
            </View>
          );
        })}
      </ListGroup>
    </SectionCard>
  );
}

function Branches({ rows }: { rows: Branch[] }) {
  const theme = useTheme();
  if (!rows.length) return <EmptyState icon={MapPin} title={t("branchesEmpty")} />;
  return (
    <View style={styles.gap}>
      {rows.map((branch) => (
        <SectionCard key={branch.id} testID={`branch-${branch.code || branch.id}`}>
          <View
            accessible
            accessibilityLabel={`${branch.name}${branch.city ? `, ${branch.city}` : ""}`}
            style={styles.branch}
          >
            <View style={[styles.branchIcon, { backgroundColor: theme.primarySubtle }]}>
              <Store size={22} strokeWidth={1.75} color={theme.primary} />
            </View>
            <View style={styles.flex}>
              <Txt variant="cardTitle">{branch.name}</Txt>
              {branch.city ? (
                <Txt variant="secondary" tone="secondary">
                  {[branch.city, branch.country].filter(Boolean).join(", ")}
                </Txt>
              ) : null}
              <View style={styles.chips}>
                {branch.code ? <Chip label={branch.code} /> : null}
                {branch.is_active ? null : <StatusPill label={t("inactiveLabel")} tone="neutral" />}
              </View>
            </View>
          </View>
        </SectionCard>
      ))}
    </View>
  );
}

/** Organization profile and settings (ORG-01, ORG-02 are edited on the web). */
function About() {
  const [organization, setOrganization] = useState<Organization | null>(null);
  const [failed, setFailed] = useState(false);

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
        <ListRow icon={Flag} title={t("country")} value={organization.country} />
        <ListRow icon={Banknote} title={t("baseCurrency")} value={organization.base_currency} />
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
  deptRow: {
    minHeight: 56,
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    paddingRight: space.lg,
    paddingVertical: space.sm,
  },
  toggle: { width: 40, height: 40, alignItems: "center", justifyContent: "center" },
  leaf: { width: 6, height: 6, borderRadius: 3 },
  branch: { flexDirection: "row", gap: space.lg },
  branchIcon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
  },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: space.sm, marginTop: space.sm },
});
