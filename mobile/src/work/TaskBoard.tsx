/** The task board on the phone: one column per status, paged sideways, a status switcher above
 * and a "Move to" sheet on each card. A move shows at once and is put back when refused. */
import { tasksUpdate } from "@orgflow/api-client";
import { router } from "expo-router";
import { useRef, useState, type ComponentRef } from "react";
import { Pressable, ScrollView, StyleSheet, View, type LayoutChangeEvent } from "react-native";

import { call, errorText, type Outcome } from "../admin/api";
import { longDay } from "../format";
import { t, type MessageKey } from "../strings";
import { radius, space } from "../theme";
import { Avatar, Button, ErrorText, Picker, SegmentedControl, Txt, useTheme } from "../ui";
import { statusLabel } from "./Bits";
import type { Page, Task } from "./model";

export const BOARD_STATUSES = ["todo", "in_progress", "blocked", "done"] as const;
export const BOARD_CAP = 500;

export type BoardData = { tasks: Task[]; count: number };

/** Reads every page (100 a page) up to the cap. A failed page fails the whole read. */
export async function loadAllTasks(
  load: (page: number, size: number) => Promise<Outcome<Page<Task>>>,
): Promise<Outcome<BoardData>> {
  const size = 100;
  const tasks: Task[] = [];
  let count = 0;
  for (let page = 1; tasks.length < BOARD_CAP; page += 1) {
    const got = await load(page, size);
    if (!got.ok) return got;
    count = got.data.count;
    tasks.push(...got.data.results);
    if (got.data.results.length < size || tasks.length >= count) break;
  }
  return { ok: true, data: { tasks: tasks.slice(0, BOARD_CAP), count } };
}

export type LayoutMode = "list" | "board";

export function LayoutToggle({
  mode,
  onChange,
}: {
  mode: LayoutMode;
  onChange: (mode: LayoutMode) => void;
}) {
  return (
    <SegmentedControl
      value={mode}
      onChange={(key) => onChange(key as LayoutMode)}
      segments={[
        { key: "list", label: t("tskLayoutList"), testID: "task-layout-list" },
        { key: "board", label: t("tskLayoutBoard"), testID: "task-layout-board" },
      ]}
    />
  );
}

export function TaskBoard({
  data,
  showCancelled,
  onChanged,
}: {
  data: BoardData;
  showCancelled: boolean;
  onChanged: () => void;
}) {
  const theme = useTheme();
  const statuses: string[] = showCancelled ? [...BOARD_STATUSES, "cancelled"] : [...BOARD_STATUSES];
  const [moved, setMoved] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [moving, setMoving] = useState<Task | null>(null);
  const [index, setIndex] = useState(0);
  const [width, setWidth] = useState(0);
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);
  const tasks = data.tasks.map((task) => ({ ...task, status: moved[task.id] ?? task.status }));

  async function move(task: Task, status: string) {
    if (!task.can_progress || task.status === status) return;
    setError("");
    setMoved((all) => ({ ...all, [task.id]: status }));
    const result = await call(tasksUpdate({ path: { task_id: task.id }, body: { status } }));
    if (!result.ok) {
      setMoved((all) => {
        const rest = { ...all };
        delete rest[task.id];
        return rest;
      });
      setError(errorText(result));
      return;
    }
    onChanged();
  }
  const show = (next: number) => {
    setIndex(next);
    scroller.current?.scrollTo({ x: next * width, animated: true });
  };
  return (
    <View testID="task-board">
      <SegmentedControl
        value={statuses[index] ?? statuses[0]!}
        onChange={(key) => show(Math.max(0, statuses.indexOf(key)))}
        segments={statuses.map((key) => ({
          key,
          label: `${statusLabel(key)} ${tasks.filter((task) => task.status === key).length}`,
          testID: `board-switch-${key}`,
        }))}
      />
      {error ? <ErrorText testID="board-error">{error}</ErrorText> : null}
      <ScrollView
        ref={scroller}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
        onMomentumScrollEnd={(e) => {
          if (width > 0) setIndex(Math.round(e.nativeEvent.contentOffset.x / width));
        }}
        testID="board-pages"
      >
        {statuses.map((status) => {
          const cards = tasks.filter((task) => task.status === status);
          return (
            <View
              key={status}
              style={[styles.page, width > 0 ? { width } : null]}
              testID={`board-column-${status}`}
            >
              <Txt variant="sectionTitle" accessibilityRole="header">
                {`${statusLabel(status)} (${cards.length})`}
              </Txt>
              {cards.length === 0 ? (
                <Txt tone="secondary">{t("tskBoardEmpty")}</Txt>
              ) : (
                cards.map((task) => (
                  <View
                    key={task.id}
                    style={[
                      styles.card,
                      { borderColor: theme.border, backgroundColor: theme.surface },
                    ]}
                    testID={`board-card-${task.id}`}
                  >
                    <Pressable
                      accessibilityRole="link"
                      onPress={() =>
                        router.push({ pathname: "/task/[id]", params: { id: task.id } })
                      }
                      testID={`board-open-${task.id}`}
                    >
                      <Txt variant="body" tone="primary">
                        {task.title}
                      </Txt>
                    </Pressable>
                    <View style={styles.meta}>
                      <Txt variant="caption">{t(`priority.${task.priority}` as MessageKey)}</Txt>
                      {task.due_on ? (
                        <Txt variant="caption" tone={task.is_overdue ? "danger" : "secondary"}>
                          {`${task.is_overdue ? `${t("tskOverdue")}: ` : ""}${longDay(task.due_on) ?? task.due_on}`}
                        </Txt>
                      ) : null}
                      {task.context ? (
                        <Txt variant="caption" tone="secondary">
                          {task.context.label}
                        </Txt>
                      ) : null}
                    </View>
                    {task.assignee ? (
                      <View style={styles.meta}>
                        <Avatar name={task.assignee.full_name} id={task.assignee.id} size={24} />
                        <Txt variant="caption">{task.assignee.full_name}</Txt>
                      </View>
                    ) : null}
                    {task.can_progress ? (
                      <Button
                        label={t("tskMoveTo")}
                        kind="outlined"
                        fullWidth={false}
                        onPress={() => setMoving(task)}
                        testID={`board-move-${task.id}`}
                      />
                    ) : null}
                  </View>
                ))
              )}
            </View>
          );
        })}
      </ScrollView>
      {data.count > data.tasks.length ? (
        <Txt tone="secondary" testID="board-capped">
          {t("tskBoardCapped", { shown: data.tasks.length, total: data.count })}
        </Txt>
      ) : null}
      <Picker
        visible={moving !== null}
        title={t("tskMoveTo")}
        options={statuses
          .filter((status) => status !== (moving ? (moved[moving.id] ?? moving.status) : ""))
          .map((key) => ({ key, label: statusLabel(key) }))}
        selected={null}
        onClose={() => setMoving(null)}
        onSelect={(key) => {
          const task = moving;
          setMoving(null);
          if (task && key) void move(task, key);
        }}
        testID="board-move-sheet"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { gap: space.sm, paddingVertical: space.md, paddingHorizontal: 2 },
  card: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.control,
    padding: space.md,
    gap: space.sm,
  },
  meta: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.sm },
});
