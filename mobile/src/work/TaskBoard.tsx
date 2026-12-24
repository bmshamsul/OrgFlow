/** The task board on the phone: one column per status, paged sideways, a status switcher above
 * and a "Move to" sheet on each card. A move shows at once and is put back when refused. */
import { tasksUpdate } from "@orgflow/api-client";
import { router } from "expo-router";
import { useRef, useState, type ComponentRef } from "react";
import {
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
} from "react-native";

import { call, errorText, type Outcome } from "../admin/api";
import { longDay } from "../format";
import { t, type MessageKey } from "../strings";
import { radius, space } from "../theme";
import { Avatar, Button, ErrorText, Picker, SegmentedControl, Txt, useTheme } from "../ui";
import { statusLabel } from "./Bits";
import type { Page, Task } from "./model";

export const BOARD_STATUSES = ["todo", "in_progress", "blocked", "done"] as const;
export const BOARD_PAGE = 50;

export type BoardColumn = { tasks: Task[]; count: number; page: number };
export type BoardData = { columns: Record<string, BoardColumn> };
export type LoadColumn = (
  status: string,
  page: number,
  size: number,
) => Promise<Outcome<Page<Task>>>;

/** First page (50 cards) of every column; the counts in the headers are the server's totals. */
export async function loadBoardColumns(
  statuses: readonly string[],
  load: LoadColumn,
): Promise<Outcome<BoardData>> {
  const got = await Promise.all(statuses.map((status) => load(status, 1, BOARD_PAGE)));
  const columns: Record<string, BoardColumn> = {};
  for (const [at, status] of statuses.entries()) {
    const one = got[at]!;
    if (!one.ok) return one;
    columns[status] = {
      tasks: one.data.results.filter((task) => task.status === status),
      count: one.data.count,
      page: 1,
    };
  }
  return { ok: true, data: { columns } };
}

export const boardTotal = (data: BoardData): number =>
  Object.values(data.columns).reduce((sum, column) => sum + column.count, 0);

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
  loadColumn,
}: {
  data: BoardData;
  showCancelled: boolean;
  onChanged: () => void;
  loadColumn: LoadColumn;
}) {
  const statuses: string[] = showCancelled ? [...BOARD_STATUSES, "cancelled"] : [...BOARD_STATUSES];
  const [moved, setMoved] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [moving, setMoving] = useState<Task | null>(null);
  const [index, setIndex] = useState(0);
  const [width, setWidth] = useState(0);
  const [columns, setColumns] = useState(data.columns);
  const [loadingMore, setLoadingMore] = useState<string | null>(null);
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);
  const { height } = useWindowDimensions();
  // A fresh read of the board (after a move or a filter) replaces what was loaded; a card that
  // moved stays where it was put until the read shows it there.
  const [seen, setSeen] = useState(data);
  if (seen !== data) {
    setSeen(data);
    setColumns(data.columns);
  }
  const loaded = Object.values(columns).flatMap((column) => column.tasks);
  const tasks = loaded.map((task) => ({ ...task, status: moved[task.id] ?? task.status }));
  // Header totals are the server's; a card that moved changes both columns by one.
  const countOf = (status: string): number => {
    let count = columns[status]?.count ?? 0;
    for (const task of loaded) {
      const now = moved[task.id];
      if (!now || now === task.status) continue;
      if (task.status === status) count -= 1;
      if (now === status) count += 1;
    }
    return Math.max(0, count);
  };

  async function more(status: string) {
    const column = columns[status];
    if (!column || loadingMore) return;
    setLoadingMore(status);
    setError("");
    const got = await loadColumn(status, column.page + 1, BOARD_PAGE);
    setLoadingMore(null);
    if (!got.ok) {
      setError(errorText(got));
      return;
    }
    setColumns((all) => {
      const have = all[status] ?? { tasks: [], count: 0, page: 0 };
      const known = new Set(have.tasks.map((task) => task.id));
      const added = got.data.results.filter(
        (task) => task.status === status && !known.has(task.id),
      );
      return {
        ...all,
        [status]: {
          tasks: [...have.tasks, ...added],
          count: got.data.count,
          page: column.page + 1,
        },
      };
    });
  }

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
          label: `${statusLabel(key)} ${countOf(key)}`,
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
          const left = countOf(status) - cards.length;
          return (
            <View
              key={status}
              style={[styles.page, width > 0 ? { width } : null]}
              testID={`board-column-${status}`}
            >
              <Txt variant="sectionTitle" accessibilityRole="header">
                {`${statusLabel(status)} (${countOf(status)})`}
              </Txt>
              {cards.length === 0 ? (
                <Txt tone="secondary">{t("tskBoardEmpty")}</Txt>
              ) : (
                <FlatList
                  data={cards}
                  keyExtractor={(task) => task.id}
                  style={{ maxHeight: Math.max(320, Math.round(height * 0.65)) }}
                  contentContainerStyle={styles.cards}
                  nestedScrollEnabled
                  initialNumToRender={8}
                  windowSize={5}
                  onEndReachedThreshold={0.5}
                  onEndReached={() => {
                    if (left > 0) void more(status);
                  }}
                  testID={`board-list-${status}`}
                  renderItem={({ item: task }) => (
                    <Card
                      task={task}
                      onOpen={() =>
                        router.push({ pathname: "/task/[id]", params: { id: task.id } })
                      }
                      onMove={() => setMoving(task)}
                    />
                  )}
                  ListFooterComponent={
                    left > 0 ? (
                      <Button
                        label={
                          loadingMore === status
                            ? t("loading")
                            : t("tskBoardMore", { label: statusLabel(status), left })
                        }
                        kind="outlined"
                        disabled={loadingMore !== null}
                        onPress={() => void more(status)}
                        testID={`board-more-${status}`}
                      />
                    ) : undefined
                  }
                />
              )}
            </View>
          );
        })}
      </ScrollView>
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

function Card({ task, onOpen, onMove }: { task: Task; onOpen: () => void; onMove: () => void }) {
  const theme = useTheme();
  return (
    <View
      style={[styles.card, { borderColor: theme.border, backgroundColor: theme.surface }]}
      testID={`board-card-${task.id}`}
    >
      <Pressable accessibilityRole="link" onPress={onOpen} testID={`board-open-${task.id}`}>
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
          onPress={onMove}
          testID={`board-move-${task.id}`}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { gap: space.sm, paddingVertical: space.md, paddingHorizontal: 2 },
  cards: { gap: space.sm },
  card: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.control,
    padding: space.md,
    gap: space.sm,
  },
  meta: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.sm },
});
