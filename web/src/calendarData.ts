/** Date arithmetic and event placement for the calendar screens. Days are "YYYY-MM-DD" strings in
 * the organization time zone; nothing here uses the browser's own zone. */
import { addDays, clockTime, zonedDate } from "./attendanceData";
import type { CalendarFeed, Occurrence } from "./commData";

export { addDays, clockTime, zonedDate };

const parse = (day: string): [number, number, number] => {
  const [y = 1970, m = 1, d = 1] = day.split("-").map(Number);
  return [y, m, d];
};

/** 0 = Monday … 6 = Sunday. */
export function weekdayIndex(day: string): number {
  const [y, m, d] = parse(day);
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}

export const mondayOf = (day: string): string => addDays(day, -weekdayIndex(day));

export function daysBetween(from: string, to: string): number {
  const [fy, fm, fd] = parse(from);
  const [ty, tm, td] = parse(to);
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86_400_000);
}

export function range(from: string, to: string): string[] {
  const out: string[] = [];
  for (let i = 0, n = daysBetween(from, to); i <= n; i += 1) out.push(addDays(from, i));
  return out;
}

/** The weeks shown for a month ("2026-12"): whole Monday-to-Sunday rows. */
export function monthGrid(month: string): string[][] {
  const first = `${month}-01`;
  const start = mondayOf(first);
  const [y, m] = parse(first);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const end = addDays(mondayOf(`${month}-${String(last).padStart(2, "0")}`), 6);
  const days = range(start, end);
  const rows: string[][] = [];
  for (let i = 0; i < days.length; i += 7) rows.push(days.slice(i, i + 7));
  return rows;
}

const format = (day: string, options: Intl.DateTimeFormatOptions) => {
  const [y, m, d] = parse(day);
  return new Intl.DateTimeFormat("en", { ...options, timeZone: "UTC" }).format(
    new Date(Date.UTC(y, m - 1, d)),
  );
};

export const dayLong = (day: string) =>
  format(day, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
export const dayShort = (day: string) =>
  format(day, { weekday: "short", day: "numeric", month: "short" });
export const weekdayShort = (day: string) => format(day, { weekday: "short" });
export const dayNumber = (day: string) => String(parse(day)[2]);

export function weekTitle(start: string): string {
  const end = addDays(start, 6);
  return `${format(start, { day: "numeric", month: "short" })} – ${format(end, { day: "numeric", month: "short", year: "numeric" })}`;
}

/** The days an occurrence touches, in the organization time zone. */
export function occurrenceDays(o: Occurrence, zone: string): string[] {
  if (o.all_day && o.start_date) return range(o.start_date, o.end_date ?? o.start_date);
  const first = zonedDate(o.start, zone);
  const endAt = new Date(o.end).getTime();
  const lastMoment = endAt > new Date(o.start).getTime() ? new Date(endAt - 1) : new Date(endAt);
  const last = zonedDate(lastMoment.toISOString(), zone);
  return range(first, last < first ? first : last);
}

/** "09:00 – 10:30", "All day", or the start only when the end is the same. */
export function timeText(o: Occurrence, zone: string): string {
  if (o.all_day) return "";
  const a = clockTime(o.start, zone);
  const b = clockTime(o.end, zone);
  return a === b ? a : `${a} – ${b}`;
}

export type DayItems = {
  events: Occurrence[];
  holidays: string[];
  leave: CalendarFeed["leave"];
  tasks: CalendarFeed["tasks"];
};

/** Everything of a feed placed on its days. */
export function byDay(feed: CalendarFeed | undefined, zone: string): Map<string, DayItems> {
  const map = new Map<string, DayItems>();
  const slot = (day: string): DayItems => {
    let found = map.get(day);
    if (!found) {
      found = { events: [], holidays: [], leave: [], tasks: [] };
      map.set(day, found);
    }
    return found;
  };
  if (!feed) return map;
  for (const e of feed.events) for (const day of occurrenceDays(e, zone)) slot(day).events.push(e);
  for (const h of feed.holidays) slot(h.date).holidays.push(h.name);
  for (const l of feed.leave)
    for (const day of range(l.start_date, l.end_date)) slot(day).leave.push(l);
  for (const task of feed.tasks) slot(task.due_on).tasks.push(task);
  for (const items of map.values())
    items.events.sort(
      (a, b) => Number(b.all_day) - Number(a.all_day) || a.start.localeCompare(b.start),
    );
  return map;
}
