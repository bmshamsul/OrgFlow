/** Home card: my tasks due today (and overdue). Shows only when the Tasks module, its feature and
 * the permission allow it; failures stay quiet so the rest of Home still works. */
import { router, useFocusEffect } from "expo-router";
import { ListChecks } from "lucide-react-native";
import { useCallback, useRef } from "react";
import { StyleSheet, View } from "react-native";

import { useLoad } from "../admin/api";
import { useSession } from "../SessionContext";
import { t } from "../strings";
import { space } from "../theme";
import { ListGroup, ListRow, SectionCard, Skeleton, Txt } from "../ui";
import { loadMyTasks } from "./api";
import { workAccess } from "./access";

export function MyTasksTodayCard() {
  const { me } = useSession();
  const on = workAccess(me).tasksMine;
  const loaded = useLoad(() => loadMyTasks("today", 1, null, ""), "home-tasks", on);
  const seen = useRef(false);
  const reload = loaded.reload;
  useFocusEffect(
    useCallback(() => {
      if (seen.current) reload();
      seen.current = true;
    }, [reload]),
  );
  if (!on) return null;
  const rows = loaded.data?.results ?? [];
  return (
    <SectionCard
      title={t("tskHomeTitle")}
      padded={false}
      action={{
        label: t("tskHomeOpen"),
        onPress: () => router.push("/tasks"),
        testID: "home-tasks-open",
      }}
      testID="home-tasks"
    >
      {!loaded.data ? (
        <View style={styles.pad}>
          <Skeleton height={40} />
        </View>
      ) : rows.length === 0 ? (
        <View style={styles.pad}>
          <Txt variant="body" tone="secondary" testID="home-tasks-none">
            {t("tskHomeNone")}
          </Txt>
        </View>
      ) : (
        <ListGroup>
          {rows.slice(0, 5).map((task) => (
            <ListRow
              key={task.id}
              icon={ListChecks}
              title={task.title}
              subtitle={task.is_overdue ? t("tskHomeOverdue") : (task.due_on ?? "")}
              onPress={() => router.push(`/task/${task.id}`)}
              testID={`home-task-${task.id}`}
            />
          ))}
        </ListGroup>
      )}
    </SectionCard>
  );
}

const styles = StyleSheet.create({ pad: { padding: space.md } });
