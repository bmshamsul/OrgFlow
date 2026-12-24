/** One month calendar for choosing the days of a leave request.
 *
 * Tap or click one day: a one-day selection. A second day: the range between the two (either
 * order). A third: a new selection. With a mouse a press-and-drag across days selects a range.
 * Keyboard: arrow keys move, Enter or Space selects, Shift + arrows extend, PageUp / PageDown change
 * the month. Weekly days off, holidays and days with leave already booked are marked (and say so
 * in their accessible name); they stay selectable because the server decides what counts. */
import { useTodayOrLocal } from "../financeData";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";

import { isoDate } from "../leaveData";
import { t } from "../strings";
import { Button } from "./ui";

export type BookedDay = "approved" | "pending";

const WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];

export function parseDay(value: string): Date {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year ?? 1970, (month ?? 1) - 1, day ?? 1);
}

function addDays(value: string, by: number): string {
  const date = parseDay(value);
  date.setDate(date.getDate() + by);
  return isoDate(date);
}

function order(a: string, b: string): [string, string] {
  return a <= b ? [a, b] : [b, a];
}

/** "Wed 3 Mar" for one day, "3 to 5 Mar" or "28 Feb to 3 Mar" for a range. */
export function describeSelection(start: string, end: string): string {
  const first = parseDay(start);
  const last = parseDay(end);
  const part = (date: Date, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("en-GB", options).format(date);
  if (start === end) return part(first, { weekday: "short", day: "numeric", month: "short" });
  if (first.getMonth() === last.getMonth() && first.getFullYear() === last.getFullYear())
    return `${first.getDate()} ${t("dateTo")} ${part(last, { day: "numeric", month: "short" })}`;
  return `${part(first, { day: "numeric", month: "short" })} ${t("dateTo")} ${part(last, { day: "numeric", month: "short" })}`;
}

export function DayRangeCalendar({
  start,
  end,
  onChange,
  weeklyOff,
  holidays,
  booked,
  label,
  invalid,
  describedBy,
}: {
  start: string;
  end: string;
  onChange: (start: string, end: string) => void;
  /** Lower-case weekday names that are days off (``saturday``). */
  weeklyOff: ReadonlySet<string>;
  /** Holiday names by ISO date. */
  holidays: ReadonlyMap<string, string>;
  /** Days with approved or pending leave, by ISO date. */
  booked: ReadonlyMap<string, BookedDay>;
  label: string;
  invalid?: boolean;
  describedBy?: string;
}) {
  const todayKey = useTodayOrLocal();
  const [month, setMonth] = useState(() => {
    const base = parseDay(start || todayKey);
    return new Date(base.getFullYear(), base.getMonth(), 1);
  });
  const [focusDay, setFocusDay] = useState(start || todayKey);
  const anchor = useRef<string>(start);
  const dragFrom = useRef<string | null>(null);
  const dragged = useRef(false);
  // True after one tap that has not been completed: the next tap then closes a range. A selection
  // that arrives from outside (Apply again) is not waiting for a second day.
  const awaitingSecond = useRef(false);
  const wantFocus = useRef(false);
  const gridRef = useRef<HTMLDivElement>(null);

  const lead = (month.getDay() + 6) % 7;
  const total = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const weeks = Math.ceil((lead + total) / 7);
  const first = new Date(month.getFullYear(), month.getMonth(), 1 - lead);
  const days = useMemo(
    () =>
      Array.from({ length: weeks * 7 }, (_, i) => {
        const date = new Date(first.getFullYear(), first.getMonth(), first.getDate() + i);
        return { date, key: isoDate(date) };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [month, weeks],
  );
  const monthTitle = new Intl.DateTimeFormat("en", { month: "long", year: "numeric" }).format(
    month,
  );
  const visibleFocus = days.some((d) => d.key === focusDay)
    ? focusDay
    : (days.find((d) => d.date.getMonth() === month.getMonth())?.key ?? days[0]?.key ?? "");

  // After a keyboard move the new cell takes focus once it exists.
  useEffect(() => {
    if (!wantFocus.current) return;
    wantFocus.current = false;
    gridRef.current?.querySelector<HTMLElement>(`[data-day="${focusDay}"]`)?.focus();
  }, [focusDay, month]);

  // Letting go of the mouse anywhere ends a drag.
  useEffect(() => {
    const stop = () => {
      dragFrom.current = null;
    };
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
    return () => {
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
    };
  }, []);

  function show(day: string) {
    const date = parseDay(day);
    if (date.getMonth() !== month.getMonth() || date.getFullYear() !== month.getFullYear())
      setMonth(new Date(date.getFullYear(), date.getMonth(), 1));
  }

  function choose(day: string) {
    setFocusDay(day);
    if (awaitingSecond.current && start) {
      // A second day completes the range; the same day again keeps the single day.
      awaitingSecond.current = false;
      const [a, b] = order(start, day);
      onChange(a, b);
      return;
    }
    awaitingSecond.current = true;
    anchor.current = day;
    onChange(day, day);
  }

  function move(day: string, extend: boolean) {
    wantFocus.current = true;
    setFocusDay(day);
    show(day);
    if (extend) {
      awaitingSecond.current = false;
      const from = anchor.current || focusDay;
      anchor.current = from;
      const [a, b] = order(from, day);
      onChange(a, b);
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLElement>, day: string) {
    const step: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -7,
      ArrowDown: 7,
    };
    if (event.key in step) {
      event.preventDefault();
      move(addDays(day, step[event.key] ?? 0), event.shiftKey);
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      const date = parseDay(day);
      const weekday = (date.getDay() + 6) % 7;
      move(addDays(day, event.key === "Home" ? -weekday : 6 - weekday), event.shiftKey);
    } else if (event.key === "PageUp" || event.key === "PageDown") {
      event.preventDefault();
      const date = parseDay(day);
      const by = event.key === "PageUp" ? -1 : 1;
      const target = new Date(date.getFullYear(), date.getMonth() + by, 1);
      const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
      target.setDate(Math.min(date.getDate(), last));
      move(isoDate(target), false);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      choose(day);
    }
  }

  function dayLabel(date: Date, key: string): string {
    const full = new Intl.DateTimeFormat("en-GB", { dateStyle: "full" }).format(date);
    const notes: string[] = [];
    const holiday = holidays.get(key);
    if (holiday) notes.push(t("calHoliday", { name: holiday }));
    if (weeklyOff.has(WEEKDAYS[(date.getDay() + 6) % 7] ?? "")) notes.push(t("calWeeklyOff"));
    const mark = booked.get(key);
    if (mark) notes.push(t(mark === "approved" ? "calBookedApproved" : "calBookedPending"));
    if (key === todayKey) notes.push(t("calToday"));
    return notes.length > 0 ? `${full}, ${notes.join(", ")}` : full;
  }

  const shift = (by: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + by, 1));

  return (
    <div className="day-picker" data-invalid={invalid || undefined}>
      <div className="day-picker-head">
        <strong id="day-picker-title" aria-live="polite">
          {monthTitle}
        </strong>
        <div className="year-switch">
          <Button icon={ChevronLeft} aria-label={t("previousMonth")} onClick={() => shift(-1)} />
          <Button icon={ChevronRight} aria-label={t("nextMonth")} onClick={() => shift(1)} />
        </div>
      </div>
      <div
        ref={gridRef}
        role="grid"
        aria-label={`${label}, ${monthTitle}`}
        aria-multiselectable="true"
        aria-describedby={describedBy}
        className="day-grid"
      >
        <div role="row" className="day-row">
          {days.slice(0, 7).map(({ date, key }) => (
            <div key={key} role="columnheader" className="day-head">
              <span aria-hidden="true">
                {new Intl.DateTimeFormat("en", { weekday: "short" }).format(date)}
              </span>
              <span className="sr-only">
                {new Intl.DateTimeFormat("en", { weekday: "long" }).format(date)}
              </span>
            </div>
          ))}
        </div>
        {Array.from({ length: weeks }, (_, week) => (
          <div role="row" className="day-row" key={week}>
            {days.slice(week * 7, week * 7 + 7).map(({ date, key }) => {
              const selected = Boolean(start && end && key >= start && key <= end);
              const off = weeklyOff.has(WEEKDAYS[(date.getDay() + 6) % 7] ?? "");
              const holiday = holidays.get(key);
              const mark = booked.get(key);
              const classes = [
                "day",
                date.getMonth() === month.getMonth() ? "" : "day-outside",
                selected ? "day-selected" : "",
                selected && key === start ? "day-first" : "",
                selected && key === end ? "day-last" : "",
                off ? "day-off" : "",
                holiday ? "day-holiday" : "",
                mark ? `day-booked day-booked-${mark}` : "",
                key === todayKey ? "day-today" : "",
              ];
              return (
                <div
                  key={key}
                  role="gridcell"
                  data-day={key}
                  data-testid={`leave-day-${key}`}
                  aria-selected={selected}
                  aria-label={dayLabel(date, key)}
                  tabIndex={key === visibleFocus ? 0 : -1}
                  title={
                    holiday ??
                    (off
                      ? t("calWeeklyOff")
                      : mark
                        ? t(mark === "approved" ? "calBookedApproved" : "calBookedPending")
                        : undefined)
                  }
                  className={classes.filter(Boolean).join(" ")}
                  onKeyDown={(event) => onKeyDown(event, key)}
                  onFocus={() => setFocusDay(key)}
                  onPointerDown={(event) => {
                    // Dragging is for a mouse or pen; a finger scrolls, so it taps twice.
                    dragged.current = false;
                    if (event.pointerType === "touch" || event.button !== 0) return;
                    dragFrom.current = key;
                  }}
                  onPointerEnter={() => {
                    const from = dragFrom.current;
                    if (!from || from === key) return;
                    dragged.current = true;
                    awaitingSecond.current = false;
                    anchor.current = from;
                    const [a, b] = order(from, key);
                    setFocusDay(key);
                    onChange(a, b);
                  }}
                  onClick={() => {
                    if (dragged.current) {
                      dragged.current = false;
                      return;
                    }
                    choose(key);
                  }}
                >
                  <span className="day-number" aria-hidden="true">
                    {date.getDate()}
                  </span>
                  {holiday ? (
                    <span className="day-note" aria-hidden="true">
                      {holiday}
                    </span>
                  ) : null}
                  {mark && !holiday ? <span className="day-dot" aria-hidden="true" /> : null}
                </div>
              );
            })}
          </div>
        ))}
      </div>
      <ul className="day-legend" aria-hidden="true">
        <li>
          <span className="day-key day-key-off" /> {t("calWeeklyOff")}
        </li>
        <li>
          <span className="day-key day-key-holiday" /> {t("calHolidayKey")}
        </li>
        <li>
          <span className="day-key day-key-booked" /> {t("calBookedKey")}
        </li>
      </ul>
    </div>
  );
}
