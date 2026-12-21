/** Home: the signed-in person (who they are, department, branch, reports to, code) and the plain
 * "My to-dos" list. Both use only data the person's own rights already return. */
import { approvalsInbox, type Employee } from "@orgflow/api-client";
import { router, useFocusEffect } from "expo-router";
import { CheckCheck } from "lucide-react-native";
import { useCallback, useRef } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { call, useLoad } from "../admin/api";
import { useCommSummary } from "../comm/Summary";
import { approvalsOn } from "../features";
import { hrAccess } from "../hr/access";
import { useMyRequests } from "../hr/Requests";
import { useSession } from "../SessionContext";
import { t } from "../strings";
import { space, touch, useTheme } from "../theme";
import { Avatar, EmptyState, ListGroup, SectionCard, Txt } from "../ui";
import { workAccess } from "../work/access";
import { loadMyTasks } from "../work/api";

function open(id: string) {
  router.push({ pathname: "/employee/[id]", params: { id } });
}

export function PersonalPanel({
  self,
  canOpen,
}: {
  self: Employee | null;
  /** The directory right: only then does the name open the profile. */
  canOpen: boolean;
}) {
  const { me } = useSession();
  const theme = useTheme();
  const own = me?.employee;
  if (!own)
    return (
      <SectionCard title={t("hmAboutMe")} padded={false} testID="home-you">
        <View style={styles.person}>
          <Avatar
            name={me?.user.display_name || me?.user.email || ""}
            id={me?.user.id ?? ""}
            size={80}
          />
          <View style={styles.flex}>
            <Txt variant="cardTitle" numberOfLines={2} accessibilityRole="header">
              {me?.user.display_name || me?.user.email || ""}
            </Txt>
            <Txt variant="secondary" tone="muted">
              {t("noEmployeeLinked")}
            </Txt>
          </View>
        </View>
      </SectionCard>
    );
  const facts: { key: string; label: string; value: string; onPress?: () => void }[] = [];
  if (self?.department)
    facts.push({ key: "dept", label: t("hmDepartment"), value: self.department.name });
  if (self?.branch) facts.push({ key: "branch", label: t("hmBranch"), value: self.branch.name });
  if (self?.manager) {
    const managerId = self.manager.id;
    facts.push({
      key: "manager",
      label: t("hmReportsTo"),
      value: self.manager.full_name,
      onPress: canOpen ? () => open(managerId) : undefined,
    });
  }
  facts.push({
    key: "code",
    label: t("hmEmployeeCode"),
    value: self?.employee_code ?? own.employee_code,
  });
  const subtitle = self?.job_title || own.job_title;
  const head = (
    <View style={styles.person}>
      <Avatar name={own.full_name} id={own.id} size={80} />
      <View style={styles.flex}>
        <Txt variant="cardTitle" numberOfLines={2} accessibilityRole="header">
          {own.full_name}
        </Txt>
        {subtitle ? (
          <Txt variant="secondary" tone="secondary" numberOfLines={2}>
            {subtitle}
          </Txt>
        ) : null}
      </View>
    </View>
  );
  return (
    <SectionCard title={t("hmAboutMe")} padded={false} testID="home-you">
      {canOpen ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${t("you")}: ${own.full_name}`}
          onPress={() => open(own.id)}
          android_ripple={{ color: theme.ripple }}
          testID="home-you-open"
        >
          {head}
        </Pressable>
      ) : (
        head
      )}
      <View style={[styles.facts, { borderTopColor: theme.border }]}>
        {facts.map((f) => (
          <View key={f.key} style={styles.fact}>
            <Txt variant="caption" tone="muted" style={styles.factLabel}>
              {f.label}
            </Txt>
            {f.onPress ? (
              <Pressable
                accessibilityRole="link"
                onPress={f.onPress}
                style={styles.factLink}
                testID={self?.manager ? `home-manager-${self.manager.employee_code}` : undefined}
              >
                <Txt variant="secondary" tone="primary">
                  {f.value}
                </Txt>
              </Pressable>
            ) : (
              <Txt variant="secondary" style={styles.flex}>
                {f.value}
              </Txt>
            )}
          </View>
        ))}
      </View>
    </SectionCard>
  );
}

type Todo = { key: string; label: string; count: number; href: string };

export function MyTodos() {
  const { me } = useSession();
  const summary = useCommSummary();
  const approvals = approvalsOn(me);
  const tasks = workAccess(me).tasksMine;
  const inbox = useLoad(
    () => call(approvalsInbox({ query: { page_size: 1 } })),
    "todo-inbox",
    approvals,
  );
  const today = useLoad(() => loadMyTasks("today", 1, null, ""), "todo-today", tasks);
  const overdue = useLoad(() => loadMyTasks("overdue", 1, null, ""), "todo-overdue", tasks);
  const profileTodos = useMyRequests(hrAccess(me).selfProfile);
  const seen = useRef(false);
  const reload = useCallback(() => {
    inbox.reload();
    today.reload();
    overdue.reload();
    profileTodos.reload();
  }, [inbox, today, overdue, profileTodos]);
  useFocusEffect(
    useCallback(() => {
      if (seen.current) reload();
      seen.current = true;
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []),
  );
  const rows: Todo[] = [
    {
      key: "approvals",
      label: t("hmTodoApprovals"),
      count: inbox.data?.count ?? 0,
      href: "/approvals",
    },
    {
      key: "overdue",
      label: t("hmTodoTasksOverdue"),
      count: overdue.data?.count ?? 0,
      href: "/tasks",
    },
    { key: "today", label: t("hmTodoTasksToday"), count: today.data?.count ?? 0, href: "/tasks" },
    {
      key: "announcements",
      label: t("hmTodoAnnouncements"),
      count: summary.announcements,
      href: "/announcements",
    },
    { key: "messages", label: t("hmTodoMessages"), count: summary.messages, href: "/messages" },
    {
      key: "profile",
      label: t("hrReqTodo", { count: profileTodos.open }),
      count: profileTodos.open,
      href: "/hr/me?tab=requests",
    },
  ].filter((x) => x.count > 0);
  return (
    <SectionCard title={t("hmTodos")} padded={false} testID="home-todos">
      {rows.length === 0 ? (
        <EmptyState
          icon={CheckCheck}
          title={t("hmTodosEmptyTitle")}
          body={t("hmTodosEmptyBody")}
          testID="home-todos-empty"
        />
      ) : (
        <ListGroup>
          {rows.map((row) => (
            <TodoRow key={row.key} row={row} />
          ))}
        </ListGroup>
      )}
    </SectionCard>
  );
}

function TodoRow({ row }: { row: Todo }) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${row.count}: ${row.label}`}
      onPress={() => router.push(row.href as never)}
      android_ripple={{ color: theme.ripple }}
      style={styles.todo}
      testID={`todo-${row.key}`}
    >
      <View style={[styles.count, { backgroundColor: theme.primarySubtle }]}>
        <Txt variant="label" tone="primary">
          {row.count > 99 ? "99+" : String(row.count)}
        </Txt>
      </View>
      <Txt variant="body" style={styles.flex}>
        {row.label}
      </Txt>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  person: { flexDirection: "row", alignItems: "center", gap: space.lg, padding: space.lg },
  facts: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
  },
  fact: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 36 },
  factLabel: { width: 104 },
  factLink: { flex: 1, minHeight: touch - 8, justifyContent: "center" },
  todo: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    minHeight: touch,
    paddingHorizontal: space.lg,
  },
  count: {
    minWidth: 36,
    paddingHorizontal: space.sm,
    paddingVertical: 2,
    borderRadius: 999,
    alignItems: "center",
  },
});
