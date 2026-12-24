/** Shapes, loaders and formatting shared by the Attendance screens (P2-D). */
import type { Me } from "@orgflow/api-client";

import { featureOn, moduleOn } from "./permissions";
import { useSession } from "./session";
import { hasMessage, t, type MessageKey } from "./strings";

/** The API types many nested objects as free-form maps; these are the shapes it really sends. */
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
export type AttShiftRef = {
  id: string;
  name: string;
  start_time: string;
  end_time: string;
  crosses_midnight: boolean;
} | null;
export type AttDay = {
  date: string;
  status: string;
  shift: AttShiftRef;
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
  /** The rules (policy): what the day was, what it means for pay and where explanations stand. */
  classification: string;
  outcome: string;
  late_minutes: number;
  early_minutes: number;
  needs_explanation: string[];
  explain_by: string | null;
  explanations: AttExplanationBrief[];
  records: AttRecord[];
};
export type AttExplanationBrief = {
  id: string;
  kind: string;
  status: string;
  reason: string;
  note: string;
  deadline: string;
};
export type AttExplanation = {
  id: string;
  work_date: string;
  kind: string;
  reason: string;
  status: string;
  deadline: string;
  attachment_file_id: string | null;
  approval_request_id: string | null;
  decided_at: string | null;
  note: string;
  created_at: string;
  employee?: { id: string; employee_code: string; full_name: string };
};
export type AttRules = {
  grace_minutes: number;
  late_limit_minutes: number;
  very_late_minutes: number;
  early_leave_minutes: number;
  explanation_deadline_mode: "next_month_end" | "days";
  explanation_deadline_days: number;
  explain_very_late: boolean;
  explain_early_leave: boolean;
};
export type AttPolicyShift = {
  id: string;
  name: string;
  start_time: string;
  end_time: string;
  is_active: boolean;
  overrides: Partial<AttRules>;
  rules: AttRules;
};
export type AttPolicy = { company: AttRules; shifts: AttPolicyShift[] };
export type AttSummary = {
  days_present: number;
  days_late: number;
  days_incomplete: number;
  days_absent: number;
  days_on_leave: number;
  days_holiday: number;
  days_weekly_off: number;
  off_day_work_days: number;
  early_leave_days: number;
  flagged_days: number;
  worked_minutes: number;
};
export type AttPerson = {
  id: string;
  employee_code: string;
  full_name: string;
  department: { id: string; name: string } | null;
  branch: { id: string; name: string } | null;
};
export type AttToday = {
  date: string;
  time_zone: string;
  web_checkin_enabled: boolean;
  can_check_in: boolean;
  can_check_out: boolean;
  open_record: AttRecord | null;
  day: AttDay | null;
};
export type AttHistory = {
  month: string;
  from: string;
  to: string;
  employee: AttPerson;
  summary: AttSummary;
  days: AttDay[];
};
export type AttBoardRow = {
  employee: AttPerson;
  status: string;
  classification: string;
  outcome: string;
  shift: AttShiftRef;
  late: boolean;
  flagged: boolean;
  check_in_at: string | null;
  check_out_at: string | null;
  worked_minutes: number;
};
export type AttBoardSummary = Record<string, number> & { total: number };
export type AttCorrection = {
  id: string;
  employee: AttPerson;
  work_date: string;
  check_in_at: string;
  check_out_at: string | null;
  reason: string;
  status: "pending" | "approved" | "rejected" | "cancelled";
  approval_request_id: string | null;
  created_at: string;
  can_cancel: boolean;
  records: AttRecord[];
};
export type AttShift = {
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
export type AttAssignment = {
  id: string;
  employee: AttPerson;
  shift: AttShiftRef;
  valid_from: string;
  valid_to: string | null;
};
export type AttGeofence = {
  branch: { id: string; name: string };
  latitude: string;
  longitude: string;
  radius_m: number;
};
export type AttReportRow = AttSummary & {
  employee?: AttPerson;
  department?: { id: string; name: string } | null;
  branch?: { id: string; name: string } | null;
  employees?: number;
};
export type AttReport = {
  month: string;
  from: string;
  to: string;
  through: string;
  group: string;
  rows: AttReportRow[];
  totals: AttSummary & { employees: number };
};

export function as<T>(value: unknown): T {
  return value as T;
}

export const WEEKDAYS = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
] as const;

// --- gating --------------------------------------------------------------------------------------

export function attendanceOn(me: Me | null | undefined, feature?: string): boolean {
  return moduleOn(me, "attendance") && (feature ? featureOn(me, "attendance", feature) : true);
}

export function useAttendanceOn(feature?: string): boolean {
  const { me } = useSession();
  return attendanceOn(me, feature);
}

// --- status --------------------------------------------------------------------------------------

export type StatusTone = "present" | "late" | "incomplete" | "absent" | "leave" | "off" | "none";

const TONES: Record<string, StatusTone> = {
  present: "present",
  late: "late",
  incomplete: "incomplete",
  absent: "absent",
  on_leave: "leave",
  holiday: "off",
  weekly_off: "off",
  not_yet: "off",
};

export const STATUS_ORDER = [
  "present",
  "late",
  "incomplete",
  "absent",
  "on_leave",
  "holiday",
  "weekly_off",
  "not_yet",
] as const;

export function statusTone(status: string | null | undefined): StatusTone {
  return (status && TONES[status]) || "none";
}

export function statusLabel(status: string | null | undefined): string {
  if (!status) return t("attNoStatus");
  const key = `attStatus.${status}`;
  return hasMessage(key) ? t(key as MessageKey) : status;
}

export function correctionStatusLabel(status: string): string {
  const key = `attCorrectionStatus.${status}`;
  return hasMessage(key) ? t(key as MessageKey) : status;
}

export function sourceLabel(source: string): string {
  const key = `attSource${source.charAt(0).toUpperCase()}${source.slice(1)}`;
  return hasMessage(key) ? t(key as MessageKey) : source;
}

// --- time ----------------------------------------------------------------------------------------

/** The organization time zone: the server stores UTC and every person sees the same wall clock. */
export function useOrgZone(): string {
  const { me } = useSession();
  return me?.organization?.timezone || "UTC";
}

function parts(value: string | Date, zone: string, options: Intl.DateTimeFormatOptions) {
  const out: Record<string, string> = {};
  for (const part of new Intl.DateTimeFormat("en-GB", {
    ...options,
    timeZone: zone,
    hourCycle: "h23",
  }).formatToParts(new Date(value)))
    out[part.type] = part.value;
  return out;
}

/** "09:02" in the organization time zone. */
export function clockTime(value: string | null | undefined, zone: string): string {
  if (!value) return "—";
  const p = parts(value, zone, { hour: "2-digit", minute: "2-digit" });
  return `${p.hour}:${p.minute}`;
}

/** The calendar date ("2026-12-15") of a moment in the organization time zone. */
export function zonedDate(value: string, zone: string): string {
  const p = parts(value, zone, { year: "numeric", month: "2-digit", day: "2-digit" });
  return `${p.year}-${p.month}-${p.day}`;
}

export function addDays(date: string, by: number): string {
  const [y = 1970, m = 1, d = 1] = date.split("-").map(Number);
  const moved = new Date(Date.UTC(y, m - 1, d + by));
  return moved.toISOString().slice(0, 10);
}

export function monthKey(date: string): string {
  return date.slice(0, 7);
}

export function shiftMonth(key: string, by: number): string {
  const [y = 1970, m = 1] = key.split("-").map(Number);
  const moved = new Date(Date.UTC(y, m - 1 + by, 1));
  return moved.toISOString().slice(0, 7);
}

export function monthTitle(key: string): string {
  const [y = 1970, m = 1] = key.split("-").map(Number);
  return new Intl.DateTimeFormat("en", { month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(Date.UTC(y, m - 1, 1)),
  );
}

/** "Tue 15 Dec" for a plain date. */
export function dayTitle(date: string, long = false): string {
  const [y = 1970, m = 1, d = 1] = date.split("-").map(Number);
  return new Intl.DateTimeFormat("en", {
    weekday: long ? "long" : "short",
    day: "numeric",
    month: long ? "long" : "short",
    year: long ? "numeric" : undefined,
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

/** "8h 05m" for minutes of work. */
export function minutesText(minutes: number | null | undefined): string {
  const total = Math.max(0, Math.round(minutes ?? 0));
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  if (hours === 0) return `${rest}m`;
  return `${hours}h ${String(rest).padStart(2, "0")}m`;
}

/** Hours with one decimal ("8.1") for reports. */
export function hoursText(minutes: number | null | undefined): string {
  return (Math.round(((minutes ?? 0) / 60) * 10) / 10).toFixed(1);
}

export function shiftHours(shift: AttShiftRef | AttShift | null | undefined): string {
  if (!shift) return "";
  return t(shift.crosses_midnight ? "attShiftHoursNextDay" : "attShiftHours", {
    start: shift.start_time,
    end: shift.end_time,
  });
}

// --- the rules ------------------------------------------------------------------------------------

export const CLASS_PROBLEMS = ["late", "very_late", "early_leave", "both", "absent_unapproved"];

export function classLabel(value: string | null | undefined): string {
  const key = `attClass.${value ?? ""}`;
  return value && hasMessage(key) ? t(key as MessageKey) : "";
}

export function outcomeLabel(value: string | null | undefined): string {
  const key = `attOutcome.${value ?? ""}`;
  return value && hasMessage(key) ? t(key as MessageKey) : "";
}

/** A short word for the calendar cell, only for days that cost pay or wait for a reason. */
export function outcomeCellLabel(day: Pick<AttDay, "outcome" | "classification">): string {
  if (day.classification === "absent_unapproved") return "";
  const key = `attOutcomeCell.${day.outcome}`;
  return hasMessage(key) ? t(key as MessageKey) : "";
}

export function kindLabel(kind: string): string {
  const key = `attKind.${kind}`;
  return hasMessage(key) ? t(key as MessageKey) : kind;
}

export function explanationStatusLabel(status: string): string {
  const key = `attExplStatus.${status}`;
  return hasMessage(key) ? t(key as MessageKey) : status;
}

/** "09:10" for a start time ("09:00") and minutes after it. A shift past midnight wraps. */
export function timeAfter(start: string, minutes: number): string {
  const [h = 0, m = 0] = start.split(":").map(Number);
  const total = (((h * 60 + m + minutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

/** The sentences that show how a day with this shift is counted. */
export function timelineLines(start: string, end: string, rules: AttRules): string[] {
  const lines = [
    t("attTimelineSummary", {
      start,
      grace: timeAfter(start, rules.grace_minutes),
      very: timeAfter(start, rules.very_late_minutes),
    }),
    t("attTimelineLate", {
      from: timeAfter(start, rules.grace_minutes + 1),
      to: timeAfter(start, rules.very_late_minutes),
    }),
    t("attTimelineBand", { limit: timeAfter(start, rules.late_limit_minutes) }),
    t("attTimelineEarly", { at: timeAfter(end, -rules.early_leave_minutes) }),
    t("attTimelineBoth"),
    rules.explanation_deadline_mode === "days"
      ? t("attTimelineDeadlineDays", { days: rules.explanation_deadline_days })
      : t("attTimelineDeadlineNextMonth"),
  ];
  if (!rules.explain_very_late || !rules.explain_early_leave)
    lines.push(t("attTimelineNotRequired"));
  return lines;
}
