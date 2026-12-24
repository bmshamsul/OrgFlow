/** One month calendar for choosing the days of a leave request.
 *
 * Tap a day: a one-day selection. Tap a second day: the range between the two (either order). Tap
 * again: a new selection. There is no dragging on the phone: a drag over the grid would fight the
 * scrolling of the form, so the range is always two taps. Weekly days off, holidays and days that
 * already carry leave are marked, and every day says so in its accessibility label. They stay
 * selectable; the server decides what counts. */
import { dayAsDate, useOrgTodayOrLocal } from "../orgDate";
import { ChevronLeft, ChevronRight } from "lucide-react-native";
import { useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { t } from "../strings";
import { radius, space, touch, useTheme } from "../theme";
import { Button, Txt } from "../ui";

export type BookedDay = "approved" | "pending";

const pad = (n: number) => String(n).padStart(2, "0");
export const dayKey = (date: Date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
export const parseDay = (value: string) => {
  const [y, m, d] = value.split("-").map(Number);
  return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1);
};
const WEEKDAY_NAMES = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
];
const HEADINGS = ["M", "T", "W", "T", "F", "S", "S"];
const order = (a: string, b: string): [string, string] => (a <= b ? [a, b] : [b, a]);

/** "Wed 3 Mar" for one day, "3 to 5 Mar" or "28 Feb to 3 Mar" for a range. */
export function describeSelection(start: string, end: string): string {
  const first = parseDay(start);
  const last = parseDay(end);
  const part = (date: Date, options: Intl.DateTimeFormatOptions) =>
    date.toLocaleDateString("en-GB", options);
  if (start === end) return part(first, { weekday: "short", day: "numeric", month: "short" });
  if (first.getMonth() === last.getMonth() && first.getFullYear() === last.getFullYear())
    return `${first.getDate()} ${t("leaveTo")} ${part(last, { day: "numeric", month: "short" })}`;
  return `${part(first, { day: "numeric", month: "short" })} ${t("leaveTo")} ${part(last, { day: "numeric", month: "short" })}`;
}

export function DayCalendar({
  start,
  end,
  onChange,
  weeklyOff,
  holidays,
  booked,
  onYear,
  testID = "leave-calendar",
}: {
  start: string;
  end: string;
  onChange: (start: string, end: string) => void;
  /** Lower-case weekday names that are days off. */
  weeklyOff: ReadonlySet<string>;
  /** Holiday names by ISO date. */
  holidays: ReadonlyMap<string, string>;
  /** Days with approved or pending leave, by ISO date. */
  booked: ReadonlyMap<string, BookedDay>;
  /** Told when the month shown changes, so the screen can load that year's holidays. */
  onYear?: (year: number) => void;
  testID?: string;
}) {
  const theme = useTheme();
  const today = dayAsDate(useOrgTodayOrLocal());
  const todayIso = dayKey(today);
  const [view, setView] = useState(() => {
    const base = start ? parseDay(start) : today;
    return { y: base.getFullYear(), m: base.getMonth() };
  });
  // True after one tap that is not completed: the next tap closes the range. A selection that
  // arrives from outside (Apply again) is not waiting for a second day.
  const awaiting = useRef(false);

  const show = (y: number, m: number) => {
    setView({ y, m });
    onYear?.(y);
  };
  const move = (months: number) => {
    const index = view.y * 12 + view.m + months;
    show(Math.floor(index / 12), ((index % 12) + 12) % 12);
  };
  const choose = (day: string) => {
    if (awaiting.current && start) {
      awaiting.current = false;
      const [a, b] = order(start, day);
      onChange(a, b);
      return;
    }
    awaiting.current = true;
    onChange(day, day);
  };

  const lead = (new Date(view.y, view.m, 1).getDay() + 6) % 7; // Monday first
  const total = new Date(view.y, view.m + 1, 0).getDate();
  const cells: (number | null)[] = [
    ...Array<null>(lead).fill(null),
    ...Array.from({ length: total }, (_, i) => i + 1),
  ];
  while (cells.length % 7) cells.push(null);
  const weeks = Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));
  const title = new Date(view.y, view.m, 1).toLocaleDateString("en", {
    month: "long",
    year: "numeric",
  });

  const label = (date: Date, key: string, off: boolean): string => {
    const notes: string[] = [];
    const holiday = holidays.get(key);
    if (holiday) notes.push(t("leaveCalHoliday", { name: holiday }));
    if (off) notes.push(t("leaveCalWeeklyOff"));
    const mark = booked.get(key);
    if (mark)
      notes.push(t(mark === "approved" ? "leaveCalBookedApproved" : "leaveCalBookedPending"));
    if (key === todayIso) notes.push(t("leaveCalToday"));
    const full = date.toLocaleDateString("en-GB", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    });
    return notes.length ? `${full}, ${notes.join(", ")}` : full;
  };

  return (
    <View
      style={[styles.box, { backgroundColor: theme.surface, borderColor: theme.border }]}
      testID={testID}
    >
      <View style={styles.head}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("previousMonth")}
          onPress={() => move(-1)}
          style={styles.nav}
          android_ripple={{ color: theme.ripple, borderless: true }}
          testID={`${testID}-prev`}
        >
          <ChevronLeft size={22} strokeWidth={1.75} color={theme.textSecondary} />
        </Pressable>
        <Txt
          variant="cardTitle"
          style={styles.title}
          accessibilityRole="header"
          accessibilityLiveRegion="polite"
          testID={`${testID}-month`}
        >
          {title}
        </Txt>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("nextMonth")}
          onPress={() => move(1)}
          style={styles.nav}
          android_ripple={{ color: theme.ripple, borderless: true }}
          testID={`${testID}-next`}
        >
          <ChevronRight size={22} strokeWidth={1.75} color={theme.textSecondary} />
        </Pressable>
      </View>
      <View style={styles.week} importantForAccessibility="no-hide-descendants">
        {HEADINGS.map((d, i) => (
          <Txt key={i} variant="caption" tone="muted" style={styles.cell}>
            {d}
          </Txt>
        ))}
      </View>
      {weeks.map((week, row) => (
        <View key={row} style={styles.week}>
          {week.map((day, col) => {
            if (day === null) return <View key={col} style={styles.cell} />;
            const date = new Date(view.y, view.m, day);
            const key = dayKey(date);
            const off = weeklyOff.has(WEEKDAY_NAMES[col] ?? "");
            const holiday = holidays.has(key);
            const mark = booked.get(key);
            const selected = Boolean(start && end && key >= start && key <= end);
            const edge = selected && (key === start || key === end);
            const background = edge
              ? theme.primary
              : selected
                ? theme.primarySubtle
                : holiday
                  ? theme.warningSubtle
                  : off
                    ? theme.surfaceMuted
                    : "transparent";
            const color = edge ? theme.onPrimary : off || holiday ? theme.textMuted : theme.text;
            return (
              <Pressable
                key={col}
                accessibilityRole="button"
                accessibilityLabel={label(date, key, off)}
                accessibilityState={{ selected }}
                onPress={() => choose(key)}
                testID={`leave-day-${key}`}
                style={[
                  styles.cell,
                  styles.day,
                  { backgroundColor: background },
                  mark && {
                    borderWidth: 1,
                    borderColor: theme.borderStrong,
                    borderStyle: mark === "approved" ? "solid" : "dashed",
                  },
                  !mark && selected && { borderWidth: 1, borderColor: theme.primary },
                  !selected && key === todayIso && { borderWidth: 1, borderColor: theme.primary },
                ]}
              >
                <Txt variant="body" style={{ color }}>
                  {String(day)}
                </Txt>
                {mark ? (
                  <View
                    style={[
                      styles.dot,
                      { backgroundColor: edge ? theme.onPrimary : theme.textSecondary },
                    ]}
                  />
                ) : null}
              </Pressable>
            );
          })}
        </View>
      ))}
      <View style={styles.foot}>
        <Txt variant="caption" tone="muted" style={styles.legend}>
          {t("leaveCalLegend")}
        </Txt>
        <Button
          label={t("today")}
          kind="tonal"
          fullWidth={false}
          onPress={() => {
            const now = new Date();
            show(now.getFullYear(), now.getMonth());
            awaiting.current = true;
            onChange(dayKey(now), dayKey(now));
          }}
          testID={`${testID}-today`}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderWidth: 1, borderRadius: radius.card, padding: space.sm, gap: 2 },
  head: { flexDirection: "row", alignItems: "center", marginBottom: space.xs },
  nav: { width: touch, height: touch, alignItems: "center", justifyContent: "center" },
  title: { flex: 1, textAlign: "center" },
  week: { flexDirection: "row" },
  cell: { flex: 1, textAlign: "center" },
  day: {
    height: 44,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.control,
  },
  dot: { position: "absolute", bottom: 4, width: 5, height: 5, borderRadius: 3 },
  foot: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    marginTop: space.xs,
  },
  legend: { flex: 1 },
});
