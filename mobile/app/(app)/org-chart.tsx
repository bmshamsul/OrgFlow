import { employeesGet, employeesList, type Employee } from "@orgflow/api-client";
import { ChevronDown, ChevronRight, ListTree, LocateFixed } from "lucide-react-native";
import { router } from "expo-router";
import { useCallback, useEffect, useRef, useState, type ComponentRef } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";

import { personDetail } from "../../src/format";
import { useSession } from "../../src/SessionContext";
import { t } from "../../src/strings";
import { radius, space, touch, useTheme } from "../../src/theme";
import {
  Avatar,
  Button,
  EmptyState,
  ErrorText,
  Screen,
  Skeleton,
  Snackbar,
  Txt,
} from "../../src/ui";

const PAGE_SIZE = 100;
const INDENT = 20;

type Children = { rows: Employee[]; count: number };
type Row = { person: Employee; depth: number };

/** The org chart: people cards in an indented tree that starts at the top of the organization.
 * The chevron loads and shows a person's reports; the card opens the profile. "Show my place"
 * expands the path from the top down to the signed-in person. The server returns only the people
 * the caller may see. */
export default function OrgChart() {
  const { me } = useSession();
  const myId = me?.employee?.id ?? null;
  const [roots, setRoots] = useState<Children | null>(null);
  const [children, setChildren] = useState<Record<string, Children>>({});
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState<Set<string>>(new Set());
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [placing, setPlacing] = useState(false);
  const [highlight, setHighlight] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);
  const layouts = useRef<Record<string, number>>({});
  const pendingScroll = useRef<string | null>(null);

  const fetchChildren = useCallback(async (manager: string): Promise<Children> => {
    const result = await employeesList({
      query: { manager, page_size: PAGE_SIZE, ordering: "name" },
    });
    if (!result.data) throw new Error("load failed");
    return { rows: result.data.results, count: result.data.count };
  }, []);

  useEffect(() => {
    let active = true;
    employeesList({ query: { manager: "top", page_size: PAGE_SIZE, ordering: "name" } })
      .then((result) => {
        if (!active) return;
        if (result.data) setRoots({ rows: result.data.results, count: result.data.count });
        else setError(t("loadFailed"));
      })
      .catch(() => active && setError(t("loadFailed")));
    return () => {
      active = false;
    };
  }, [attempt]);

  const scrollTo = useCallback((id: string) => {
    const y = layouts.current[id];
    if (y === undefined) return false;
    scroller.current?.scrollTo({ y: Math.max(0, y - space.x3), animated: true });
    pendingScroll.current = null;
    return true;
  }, []);

  useEffect(() => {
    if (pendingScroll.current) scrollTo(pendingScroll.current);
  }, [expanded, children, scrollTo]);

  async function toggle(person: Employee) {
    if (expanded.has(person.id)) {
      setExpanded((previous) => {
        const next = new Set(previous);
        next.delete(person.id);
        return next;
      });
      return;
    }
    if (!children[person.id]) {
      setLoading((previous) => new Set(previous).add(person.id));
      try {
        const loaded = await fetchChildren(person.id);
        setChildren((previous) => ({ ...previous, [person.id]: loaded }));
      } catch {
        setMessage(t("loadFailed"));
        return;
      } finally {
        setLoading((previous) => {
          const next = new Set(previous);
          next.delete(person.id);
          return next;
        });
      }
    }
    setExpanded((previous) => new Set(previous).add(person.id));
  }

  async function showMyPlace() {
    if (!myId || !roots) return;
    setPlacing(true);
    try {
      // Walk up the manager links to the top, then load every level on the way down.
      const chain: string[] = [];
      let current: string | null = myId;
      while (current && chain.length < 30) {
        const found: Awaited<ReturnType<typeof employeesGet>> = await employeesGet({
          path: { employee_id: current },
        });
        if (!found.data) break;
        chain.unshift(found.data.id);
        current = found.data.manager?.id ?? null;
      }
      const reachable = chain.length > 0 && roots.rows.some((r) => r.id === chain[0]);
      if (!reachable || chain[chain.length - 1] !== myId) {
        setMessage(t("placeUnavailable"));
        return;
      }
      const ancestors = chain.slice(0, -1);
      const loaded = await Promise.all(
        ancestors.map(async (id) => [id, children[id] ?? (await fetchChildren(id))] as const),
      );
      setChildren((previous) => ({ ...previous, ...Object.fromEntries(loaded) }));
      setExpanded((previous) => new Set([...previous, ...ancestors]));
      setHighlight(myId);
      pendingScroll.current = myId;
      scrollTo(myId);
    } catch {
      setMessage(t("loadFailed"));
    } finally {
      setPlacing(false);
    }
  }

  const rows: (
    Row | { loadingFor: string; depth: number } | { moreFor: Children; depth: number }
  )[] = [];
  const walk = (list: Employee[], depth: number) => {
    for (const person of list) {
      rows.push({ person, depth });
      if (loading.has(person.id)) rows.push({ loadingFor: person.id, depth: depth + 1 });
      const open = expanded.has(person.id) ? children[person.id] : undefined;
      if (open) {
        walk(open.rows, depth + 1);
        if (open.count > open.rows.length) rows.push({ moreFor: open, depth: depth + 1 });
      }
    }
  };
  if (roots) walk(roots.rows, 0);

  return (
    <Screen
      scroll={false}
      testID="org-chart"
      overlay={<Snackbar message={message} onDismiss={() => setMessage("")} />}
    >
      {myId ? (
        <View style={styles.actions}>
          <Button
            label={t("showMyPlace")}
            kind="outlined"
            icon={LocateFixed}
            busy={placing}
            disabled={!roots}
            onPress={() => void showMyPlace()}
            testID="org-chart-my-place"
            fullWidth={false}
          />
        </View>
      ) : null}
      <ScrollView
        ref={scroller}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        {error ? (
          <View style={styles.gap}>
            <ErrorText>{error}</ErrorText>
            <Button
              label={t("retry")}
              kind="outlined"
              onPress={() => {
                setError("");
                setAttempt((n) => n + 1);
              }}
            />
          </View>
        ) : !roots ? (
          <View style={styles.gap} testID="loading">
            <Skeleton height={72} />
            <Skeleton height={72} />
            <Skeleton height={72} />
          </View>
        ) : roots.rows.length === 0 ? (
          <EmptyState icon={ListTree} title={t("orgChartEmpty")} testID="org-chart-empty" />
        ) : (
          <View style={styles.gap}>
            {rows.map((row, index) => {
              if ("loadingFor" in row) {
                return (
                  <View key={`l-${row.loadingFor}`} style={{ paddingLeft: row.depth * INDENT }}>
                    <Skeleton height={56} />
                  </View>
                );
              }
              if ("moreFor" in row) {
                return (
                  <Txt
                    key={`m-${index}`}
                    variant="caption"
                    tone="muted"
                    style={{ paddingLeft: row.depth * INDENT + space.sm }}
                  >
                    {t("showingSome", { shown: row.moreFor.rows.length, count: row.moreFor.count })}
                  </Txt>
                );
              }
              return (
                <View
                  key={row.person.id}
                  style={{ paddingLeft: row.depth * INDENT }}
                  onLayout={(event) => {
                    layouts.current[row.person.id] = event.nativeEvent.layout.y;
                    if (pendingScroll.current === row.person.id) scrollTo(row.person.id);
                  }}
                >
                  <PersonCard
                    person={row.person}
                    open={expanded.has(row.person.id)}
                    busy={loading.has(row.person.id)}
                    highlighted={highlight === row.person.id}
                    onToggle={() => void toggle(row.person)}
                  />
                </View>
              );
            })}
          </View>
        )}
      </ScrollView>
    </Screen>
  );
}

function PersonCard({
  person,
  open,
  busy,
  highlighted,
  onToggle,
}: {
  person: Employee;
  open: boolean;
  busy: boolean;
  highlighted: boolean;
  onToggle: () => void;
}) {
  const theme = useTheme();
  const reports = person.reports_count;
  const reportsLabel = reports === 1 ? t("reportsCountOne") : t("reportsCount", { count: reports });
  const detail = personDetail(person);
  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: highlighted ? theme.primarySubtle : theme.surface,
          borderColor: highlighted ? theme.primary : theme.border,
        },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${person.full_name}, ${detail}${reports ? `, ${reportsLabel}` : ""}`}
        onPress={() => router.push({ pathname: "/employee/[id]", params: { id: person.id } })}
        android_ripple={{ color: theme.ripple }}
        style={styles.cardMain}
        testID={`orgchart-${person.employee_code}`}
      >
        <Avatar name={person.full_name} id={person.id} size={40} />
        <View style={styles.cardText}>
          <Txt variant="cardTitle" numberOfLines={1}>
            {person.full_name}
          </Txt>
          <Txt variant="secondary" tone="secondary" numberOfLines={1}>
            {detail}
          </Txt>
          {reports > 0 ? (
            <Txt variant="caption" tone="muted">
              {reportsLabel}
            </Txt>
          ) : null}
        </View>
      </Pressable>
      {reports > 0 ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            open
              ? t("hideReports", { name: person.full_name })
              : t("showReports", { name: person.full_name })
          }
          accessibilityState={{ expanded: open, busy }}
          onPress={onToggle}
          android_ripple={{ color: theme.ripple, borderless: true }}
          style={styles.toggle}
          testID={`orgchart-toggle-${person.employee_code}`}
        >
          {open ? (
            <ChevronDown size={22} strokeWidth={1.75} color={theme.textSecondary} />
          ) : (
            <ChevronRight size={22} strokeWidth={1.75} color={theme.textSecondary} />
          )}
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  actions: { paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: space.xs },
  content: { padding: space.lg, paddingBottom: space.x4 },
  gap: { gap: space.sm },
  card: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderRadius: radius.card,
    overflow: "hidden",
  },
  cardMain: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    minHeight: 64,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
  },
  cardText: { flex: 1 },
  toggle: { width: touch, minHeight: 64, alignItems: "center", justifyContent: "center" },
});
