/** "People with this level": who holds it and the limit each one was given. */
import { rolesHolders, type RoleHolder } from "@orgflow/api-client";
import { router } from "expo-router";
import { Users } from "lucide-react-native";
import { StyleSheet, View } from "react-native";

import { t } from "../strings";
import { space } from "../theme";
import { Button, EmptyState, ErrorText, ListGroup, ListRow, SectionCard, Skeleton } from "../ui";
import { formatDateTime } from "./auditFormat";
import { call } from "./api";
import { useFeed } from "./paging";

const PAGE_SIZE = 20;

function describe(h: RoleHolder): string {
  const parts = [
    h.employee ? `${h.employee.employee_code} · ${h.email}` : h.email,
    h.employee ? [h.employee.branch, h.employee.department].filter(Boolean).join(" · ") : "",
    h.limits.length
      ? t("acxHolderLimit", { names: h.limits.map((l) => l.name).join(", ") })
      : t("acxHolderNoLimit"),
    h.assigned_by
      ? t("acxHolderGivenBy", { date: formatDateTime(h.assigned_at), name: h.assigned_by })
      : t("acxHolderGiven", { date: formatDateTime(h.assigned_at) }),
    h.is_active ? "" : t("acxHolderInactive"),
  ];
  return parts.filter(Boolean).join("\n");
}

export function LevelPeople({ roleId }: { roleId: string }) {
  const feed = useFeed<RoleHolder, number>(async (page) => {
    const number = page ?? 1;
    const result = await call(
      rolesHolders({ path: { role_id: roleId }, query: { page: number, page_size: PAGE_SIZE } }),
    );
    if (!result.ok) return result;
    const next = number * PAGE_SIZE < result.data.count ? number + 1 : null;
    return { ok: true, data: { rows: result.data.results, next, count: result.data.count } };
  }, roleId);
  return (
    <SectionCard title={t("acxPeopleTitle")} testID="level-people">
      {feed.loading ? (
        <Skeleton height={64} />
      ) : feed.failed ? (
        <ErrorText>{t("loadFailed")}</ErrorText>
      ) : feed.rows.length === 0 ? (
        <EmptyState icon={Users} title={t("acxHoldersEmpty")} testID="level-people-empty" />
      ) : (
        <ListGroup>
          {feed.rows.map((h) => (
            <ListRow
              key={h.assignment_id}
              title={h.employee?.full_name || h.display_name || h.email}
              subtitle={describe(h)}
              onPress={() =>
                h.employee
                  ? router.push({
                      pathname: "/employee/[id]",
                      params: { id: h.employee.id, tab: "access" },
                    })
                  : router.push({ pathname: "/admin/user/[id]", params: { id: h.user_id } })
              }
              testID={`holder-${h.email}`}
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
            testID="holders-load-more"
          />
        </View>
      ) : null}
    </SectionCard>
  );
}

const styles = StyleSheet.create({ pad: { paddingTop: space.md } });
