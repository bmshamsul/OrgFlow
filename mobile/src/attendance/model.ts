/** Shapes and helpers shared by the attendance screens. The generated client types several nested
 * objects as open records; these are the fields the server actually sends.
 *
 * Times are shown in the organization's time zone (the server sends it as ``time_zone``), never in
 * the phone's, so a person travelling sees the same clock as the office and HR. */
import { t, type MessageKey } from "../strings";

export type AttRecord = {
  id: string;
  work_date: string;
  check_in_at: string;
  check_out_at: string | null;
  source: string;
  check_out_source: string;
  auto_closed: boolean;
  late: boolean;
  early_leave: boolean;
  outside_geofence: boolean;
  offline: boolean;
  stale: boolean;
  note: string;
  correction_id: string | null;
  superseded: boolean;
  created_at: string;
};

export type ShiftRef = {
  id: string;
  name: string;
  start_time: string;
  end_time: string;
  crosses_midnight: boolean;
};

export type DayStatus =
  "present" | "late" | "incomplete" | "absent" | "on_leave" | "holiday" | "weekly_off" | "not_yet";

export type Day = {
  date: string;
  status: DayStatus | string;
  shift: ShiftRef | null;
  late: boolean;
  early_leave: boolean;
  incomplete: boolean;
  open: boolean;
  off_day_work: boolean;
  adjusted: boolean;
  flagged: boolean;
  worked_minutes: number;
  check_in_at: string | null;
  check_out_at: string | null;
  /** The rules: what the day was, what it means for pay and where explanations stand. These are
   * missing from an older server. */
  classification?: string;
  outcome?: string;
  late_minutes?: number;
  early_minutes?: number;
  needs_explanation?: string[];
  explain_by?: string | null;
  explanations?: DayExplanation[];
  records?: AttRecord[];
};

export type DayExplanation = {
  id: string;
  kind: string;
  status: string;
  reason: string;
  note: string;
  deadline: string;
};

/** Days on which the rules found something to show. */
const PROBLEM_CLASSES = ["late", "very_late", "early_leave", "both", "absent_unapproved"];
export const hasRuleNote = (day: Day): boolean =>
  PROBLEM_CLASSES.includes(day.classification ?? "");

export function classLabel(value: string | undefined): string {
  return value ? t(`attClass.${value}` as MessageKey) : "";
}

export function outcomeLabel(value: string | undefined): string {
  return value ? t(`attOutcome.${value}` as MessageKey) : "";
}

export function kindLabel(kind: string): string {
  return t(`attKind.${kind}` as MessageKey);
}

export function explanationStatusLabel(status: string): string {
  return t(`attExplStatus.${status}` as MessageKey);
}

export function outcomeTone(
  outcome: string | undefined,
): "success" | "warning" | "danger" | "neutral" {
  if (outcome === "normal") return "success";
  if (outcome === "late" || outcome === "pending") return "warning";
  if (outcome === "half_day" || outcome === "absent") return "danger";
  return "neutral";
}

export type Today = {
  date: string;
  time_zone: string;
  web_checkin_enabled: boolean;
  can_check_in: boolean;
  can_check_out: boolean;
  open_record: AttRecord | null;
  day: Day | null;
};

export type EmployeeRef = {
  id: string;
  employee_code?: string;
  full_name: string;
  department?: { id: string; name: string } | null;
  branch?: { id: string; name: string } | null;
};

export type History = {
  month: string;
  from: string;
  to: string;
  employee?: EmployeeRef;
  summary: Record<string, number>;
  days: Day[];
};

export type Correction = {
  id: string;
  employee: EmployeeRef;
  work_date: string;
  check_in_at: string;
  check_out_at: string | null;
  reason: string;
  status: "pending" | "approved" | "rejected" | "cancelled" | string;
  approval_request_id: string | null;
  created_at: string;
  can_cancel: boolean;
  records: AttRecord[];
};

export type Shift = {
  id: string;
  name: string;
  start_time: string;
  end_time: string;
  crosses_midnight: boolean;
  break_minutes: number;
  weekdays: string[] | null;
  is_active: boolean;
  is_default: boolean;
};

export type Assignment = {
  id: string;
  employee: EmployeeRef;
  shift: ShiftRef;
  valid_from: string;
  valid_to: string | null;
};

export type Settings = {
  web_checkin_enabled: boolean;
  late_after_minutes: number;
  grace_minutes?: number;
  early_leave_minutes: number;
  auto_close_after_hours: number;
  default_shift_id: string | null;
};

export type Geofence = {
  branch: { id: string; name: string };
  latitude: string | number;
  longitude: string | number;
  radius_m: number;
};

/** A correction may go back this many days (the server refuses older ones). */
export const CORRECTION_WINDOW_DAYS = 60;

// --- clock and dates -----------------------------------------------------------------------------

const two = (n: number) => String(n).padStart(2, "0");

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(zone: string): Intl.DateTimeFormat | null {
  const cached = formatters.get(zone);
  if (cached) return cached;
  try {
    const made = new Intl.DateTimeFormat("en-GB", {
      timeZone: zone || undefined,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    formatters.set(zone, made);
    return made;
  } catch {
    return null;
  }
}

/** "09:05" in the given time zone (the phone's own zone when it is unknown). */
export function clock(iso: string | null | undefined, zone = ""): string {
  if (!iso) return "—";
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "—";
  const format = formatterFor(zone);
  if (format) {
    const parts = format.formatToParts(at);
    const hour = parts.find((p) => p.type === "hour")?.value ?? "";
    const minute = parts.find((p) => p.type === "minute")?.value ?? "";
    if (hour && minute) return `${hour}:${minute}`;
  }
  return `${two(at.getHours())}:${two(at.getMinutes())}`;
}

const dateFormatters = new Map<string, Intl.DateTimeFormat>();

/** The calendar day (yyyy-mm-dd) of a moment in the given time zone. */
export function dateIn(iso: string, zone = ""): string {
  const at = new Date(iso);
  let format = dateFormatters.get(zone);
  if (!format) {
    try {
      format = new Intl.DateTimeFormat("en-CA", {
        timeZone: zone || undefined,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      });
    } catch {
      format = new Intl.DateTimeFormat("en-CA", {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      });
    }
    dateFormatters.set(zone, format);
  }
  const parts = format.formatToParts(at);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/** "8h 12m", "45m", "0m". */
export function durationText(minutes: number): string {
  const total = Math.max(0, Math.round(minutes));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m}m`;
  return `${h}h ${two(m)}m`;
}

/** The running time since ``since`` as "H:MM:SS" and its parts (for a spoken label). */
export function elapsed(
  since: string,
  now: number,
): { text: string; hours: number; minutes: number } {
  const start = new Date(since).getTime();
  const seconds = Number.isNaN(start) ? 0 : Math.max(0, Math.floor((now - start) / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return { text: `${hours}:${two(minutes)}:${two(seconds % 60)}`, hours, minutes };
}

export const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;
const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
const WEEKDAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

/** "2026-12" for a date or a date text. */
export const monthOf = (iso: string): string => iso.slice(0, 7);

export function addMonths(key: string, delta: number): string {
  const [y, m] = key.split("-").map(Number);
  const index = (y ?? 1970) * 12 + ((m ?? 1) - 1) + delta;
  return `${Math.floor(index / 12)}-${two((index % 12) + 1)}`;
}

export function monthTitle(key: string): string {
  const [y, m] = key.split("-").map(Number);
  return t("attMonthLabel", { month: MONTH_NAMES[(m ?? 1) - 1] ?? "", year: y ?? "" });
}

export function daysInMonth(key: string): number {
  const [y, m] = key.split("-").map(Number);
  return new Date(Date.UTC(y ?? 1970, m ?? 1, 0)).getUTCDate();
}

/** Weeks of the month, Monday first; ``null`` pads the days outside the month. */
export function monthGrid(key: string): (string | null)[][] {
  const [y, m] = key.split("-").map(Number);
  const first = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, 1)).getUTCDay();
  const lead = (first + 6) % 7;
  const cells: (string | null)[] = Array.from({ length: lead }, () => null);
  for (let d = 1; d <= daysInMonth(key); d += 1) cells.push(`${key}-${two(d)}`);
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks: (string | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

/** "Mon 15 Dec 2026". */
export function longDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  const weekday = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1)).getUTCDay();
  return `${(WEEKDAY_NAMES[weekday] ?? "").slice(0, 3)} ${d} ${SHORT_MONTHS[(m ?? 1) - 1]} ${y}`;
}

/** "15 December" (the day shown in a spoken label). */
export function spokenDate(iso: string): string {
  const [, m, d] = iso.split("-").map(Number);
  return `${d} ${MONTH_NAMES[(m ?? 1) - 1] ?? ""}`;
}

export function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, (d ?? 1) + days)).toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  const at = (iso: string) => {
    const [y, m, d] = iso.split("-").map(Number);
    return Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1);
  };
  return Math.round((at(to) - at(from)) / 86_400_000);
}

// --- time entry ----------------------------------------------------------------------------------

/** "9", "9:30", "930", "0930" or "09:30" as "09:30"; null when it is not a time. */
export function parseTime(text: string): string | null {
  const raw = text.trim();
  if (!raw) return null;
  let hours: string;
  let minutes: string;
  if (raw.includes(":")) {
    [hours = "", minutes = ""] = raw.split(":");
  } else if (/^\d{1,2}$/.test(raw)) {
    hours = raw;
    minutes = "0";
  } else if (/^\d{3,4}$/.test(raw)) {
    hours = raw.slice(0, raw.length - 2);
    minutes = raw.slice(-2);
  } else return null;
  if (!/^\d{1,2}$/.test(hours) || !/^\d{1,2}$/.test(minutes)) return null;
  const h = Number(hours);
  const m = Number(minutes);
  if (h > 23 || m > 59) return null;
  return `${two(h)}:${two(m)}`;
}

/** A date and wall-clock time without an offset. The server reads such a value in the
 * organization time zone, which is the clock the person sees on the screen. */
export function wallTime(day: string, time: string, nextDay = false): string {
  return `${nextDay ? addDays(day, 1) : day}T${time}:00`;
}

// --- statuses ------------------------------------------------------------------------------------

const STATUS_KEYS = new Set([
  "present",
  "late",
  "incomplete",
  "absent",
  "on_leave",
  "holiday",
  "weekly_off",
  "not_yet",
]);

export function statusLabel(status: string): string {
  return STATUS_KEYS.has(status) ? t(`att.status.${status}` as MessageKey) : status;
}

export type StatusTone = "success" | "warning" | "danger" | "info" | "neutral";

export function statusTone(status: string): StatusTone {
  switch (status) {
    case "present":
      return "success";
    case "late":
    case "incomplete":
      return "warning";
    case "absent":
      return "danger";
    case "on_leave":
      return "info";
    default:
      return "neutral";
  }
}

export function sourceLabel(source: string): string {
  const key = `att.source.${source}` as MessageKey;
  const text = t(key);
  return text === key ? source : text;
}

export function correctionLabel(status: string): string {
  const key = `att.correction.${status}` as MessageKey;
  const text = t(key);
  return text === key ? status : text;
}

/** The note a person may attach: at most 300 characters on the server. */
export const NOTE_LIMIT = 300;
