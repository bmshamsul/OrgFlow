/** Small pieces shared by the Phase 7 screens: the organization zone, an announcement text, a
 * paging list, a person search, a list of chosen items and a date with a time. */
import { useFocusEffect } from "expo-router";
import type { LucideIcon } from "lucide-react-native";
import { useCallback, useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { AppState, StyleSheet, View } from "react-native";

import { useLoad } from "../admin/api";
import { useSession } from "../SessionContext";
import { t } from "../strings";
import { space } from "../theme";
import {
  Button,
  DateField,
  EmptyState,
  ErrorText,
  ListGroup,
  ListRow,
  Picker,
  PickerField,
  type PickerOption,
  SkeletonRows,
  TextField,
  Txt,
} from "../ui";
import { usePageFeed, useSettled } from "../work/Bits";
import { searchPeople, type PeopleSource } from "./api";
import { textBlocks, type PersonRef } from "./model";

export { usePageFeed };

/** The organization's time zone (what every clock time on these screens is shown in). */
export function useZone(): string {
  const { me } = useSession();
  return me?.organization?.timezone || "UTC";
}

/** Reloads a list when the screen comes back into focus (after an edit or an action). */
export function useRefreshOnFocus(reload: () => void) {
  const seen = useRef(false);
  const latest = useRef(reload);
  useEffect(() => {
    latest.current = reload;
  });
  useFocusEffect(
    useCallback(() => {
      if (seen.current) latest.current();
      seen.current = true;
    }, []),
  );
}

/** Calls ``tick`` every ``ms`` milliseconds while the app is in the foreground, and once when it
 * comes back to the foreground. Nothing runs in the background: a push message wakes the phone
 * instead (DR-16). */
export function usePolling(tick: () => void, ms: number, enabled = true) {
  const run = useEffectEvent(tick);
  useEffect(() => {
    if (!enabled) return undefined;
    let timer: ReturnType<typeof setInterval> | null = null;
    const start = () => {
      if (timer === null) timer = setInterval(() => run(), ms);
    };
    const stop = () => {
      if (timer !== null) clearInterval(timer);
      timer = null;
    };
    if (AppState.currentState === "active") start();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        run();
        start();
      } else stop();
    });
    return () => {
      stop();
      subscription.remove();
    };
  }, [ms, enabled]);
}

/** An announcement text: paragraphs and bullet lists, drawn as plain text. */
export function TextBlocks({ text, testID }: { text: string; testID?: string }) {
  return (
    <View style={styles.blocks} testID={testID}>
      {textBlocks(text).map((block, i) =>
        block.type === "p" ? (
          <Txt key={i} variant="body" selectable>
            {block.text}
          </Txt>
        ) : (
          <View key={i} style={styles.bullets}>
            {block.items.map((item, j) => (
              <View key={j} style={styles.bullet}>
                <Txt variant="body">•</Txt>
                <Txt variant="body" style={styles.flex} selectable>
                  {item}
                </Txt>
              </View>
            ))}
          </View>
        ),
      )}
    </View>
  );
}

type Feed<T> = ReturnType<typeof usePageFeed<T>>;

/** Loading, failure, empty and "Load more" around a list of rows. */
export function FeedList<T>({
  feed,
  icon,
  empty,
  emptyBody,
  emptyAction,
  children,
  testID,
}: {
  feed: Feed<T>;
  icon: LucideIcon;
  empty: string;
  emptyBody?: string;
  /** The next step when the list is empty and the viewer may add to it. */
  emptyAction?: { label: string; onPress: () => void };
  children: (rows: T[]) => ReactNode;
  testID: string;
}) {
  if (feed.loading) return <SkeletonRows count={3} />;
  if (feed.failed && feed.rows.length === 0)
    return (
      <View style={styles.pad}>
        <ErrorText testID={`${testID}-error`}>{t("loadFailed")}</ErrorText>
        <Button label={t("retry")} kind="outlined" onPress={feed.reload} />
      </View>
    );
  if (feed.rows.length === 0)
    return (
      <EmptyState
        icon={icon}
        title={empty}
        body={emptyBody}
        action={emptyAction}
        testID={`${testID}-empty`}
      />
    );
  return (
    <>
      {children(feed.rows)}
      {feed.hasMore ? (
        <View style={styles.pad}>
          <Button
            label={t("loadMore")}
            kind="outlined"
            busy={feed.loadingMore}
            onPress={feed.more}
            testID={`${testID}-more`}
          />
        </View>
      ) : null}
    </>
  );
}

/** Finds a person on the server by name (the list that decides who may be offered depends on
 * ``source``) and hands the chosen one to ``onPick``. Nothing stays selected here: the caller
 * keeps what was picked. */
export function PersonSearch({
  label,
  source,
  exclude,
  onPick,
  testID,
  disabled = false,
}: {
  label: string;
  source: PeopleSource;
  exclude?: Set<string>;
  onPick: (person: PersonRef) => void;
  testID: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const q = useSettled(typed);
  const found = useLoad(
    async () => ({ ok: true as const, data: await searchPeople(source, q) }),
    `people:${source}:${q}`,
    open,
  );
  const rows = (found.data ?? []).filter((p) => !exclude?.has(p.id));
  return (
    <>
      <PickerField
        label={label}
        placeholder={t("cmSearchPerson")}
        disabled={disabled}
        onPress={() => {
          setTyped("");
          setOpen(true);
        }}
        testID={testID}
      />
      <Picker
        visible={open}
        title={label}
        options={rows.map((p) => ({ key: p.id, label: p.name, detail: p.job_title || undefined }))}
        selected={null}
        searchable
        onSearch={setTyped}
        loading={found.loading}
        searchPlaceholder={t("cmSearchPerson")}
        emptyText={t("cmNoPeople")}
        onClose={() => setOpen(false)}
        onSelect={(key) => {
          setOpen(false);
          const person = rows.find((p) => p.id === key);
          if (person) onPick(person);
        }}
        testID={`${testID}-picker`}
      />
    </>
  );
}

/** A field that opens a short list of options (departments, branches, access levels). */
export function AddTarget({
  label,
  options,
  onPick,
  disabled,
  testID,
}: {
  label: string;
  options: PickerOption[];
  onPick: (key: string, name: string) => void;
  disabled: boolean;
  testID: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <PickerField
        label={label}
        placeholder={t("cmChooseOne")}
        disabled={disabled}
        onPress={() => setOpen(true)}
        testID={testID}
      />
      <Picker
        visible={open}
        title={label}
        options={options}
        selected={null}
        onClose={() => setOpen(false)}
        onSelect={(key) => {
          setOpen(false);
          const hit = options.find((o) => o.key === key);
          if (key && hit) onPick(key, hit.label);
        }}
        testID={`${testID}-picker`}
      />
    </>
  );
}

/** The items chosen so far, each with a Remove button. */
export function ChosenList({
  items,
  onRemove,
  testID,
}: {
  items: { id: string; name: string; detail?: string }[];
  onRemove: (id: string) => void;
  testID: string;
}) {
  if (items.length === 0) return null;
  return (
    <ListGroup>
      {items.map((item) => (
        <ListRow
          key={item.id}
          title={item.name}
          subtitle={item.detail}
          trailing={
            <Button
              label={t("cmRemove")}
              kind="text"
              fullWidth={false}
              onPress={() => onRemove(item.id)}
              testID={`${testID}-remove-${item.id}`}
            />
          }
          testID={`${testID}-${item.id}`}
        />
      ))}
    </ListGroup>
  );
}

/** A day (calendar sheet) and a time of day typed as HH:MM, in the organization's zone. */
export function DateTimeField({
  label,
  day,
  time,
  onDay,
  onTime,
  error,
  timeError,
  testID,
  timeLabel,
}: {
  label: string;
  day: string;
  time: string;
  onDay: (value: string) => void;
  onTime: (value: string) => void;
  error?: string;
  timeError?: string;
  testID: string;
  timeLabel?: string;
}) {
  return (
    <View style={styles.dateTime}>
      <DateField
        label={label}
        value={day}
        onChange={onDay}
        error={error}
        testID={`${testID}-day`}
      />
      <TextField
        label={timeLabel ?? t("cmTime")}
        value={time}
        onChangeText={onTime}
        placeholder="09:00"
        keyboardType="numbers-and-punctuation"
        error={timeError}
        testID={`${testID}-time`}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  blocks: { gap: space.md },
  bullets: { gap: space.xs },
  bullet: { flexDirection: "row", gap: space.sm },
  flex: { flex: 1 },
  pad: { padding: space.lg, gap: space.md },
  dateTime: { gap: space.md },
});
