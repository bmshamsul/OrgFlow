/** Shapes and helpers shared by the leave screens. The generated client types some nested objects
 * as open records; these are the fields the server actually sends. */
import { StatusPill } from "../ui";
import { t, type MessageKey } from "../strings";

export type TypeRef = { id: string; name: string; code: string; color: number; paid: boolean };
export type EmployeeRef = {
  id: string;
  employee_code?: string;
  full_name: string;
  department?: { id: string; name: string } | null;
  branch?: { id: string; name: string } | null;
};

export type Application = {
  id: string;
  employee?: EmployeeRef;
  leave_type: TypeRef;
  start_date: string;
  end_date: string;
  half_day: boolean;
  days: string;
  reason: string;
  status: string;
  attachments: { id: string; name: string; size: number }[];
  approval_request_id: string | null;
  is_notice?: boolean;
  resubmission_of: string | null;
  created_at: string;
  can_cancel: boolean;
  can_resubmit?: boolean;
};

export type Balance = {
  leave_type: TypeRef;
  year: number;
  entitlement: string;
  carried: string;
  used: string;
  adjusted: string;
  available: string;
};

/** The eight leave colours (index 0 to 7), readable on light and dark surfaces. */
export const LEAVE_COLORS = [
  "#0A6CF5",
  "#237A10",
  "#A14B00",
  "#7A3FD0",
  "#C0261B",
  "#0E8A8A",
  "#B0307A",
  "#647089",
] as const;

export const colorOf = (index: number): string =>
  LEAVE_COLORS[index] ?? LEAVE_COLORS[LEAVE_COLORS.length - 1] ?? "#647089";

/** "2.00" as "2", "0.50" as "0.5", "-1.50" as "-1.5". */
export function num(value: string | number): string {
  const n = Number(value);
  if (Number.isNaN(n)) return String(value);
  return String(Math.round(n * 100) / 100);
}

export function daysText(value: string | number): string {
  const n = Number(value);
  return n === 1 ? t("leaveDayOne") : t("leaveDays", { count: num(value) });
}

export function todayIso(now: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

export function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, (d ?? 1) + days));
  return date.toISOString().slice(0, 10);
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Mon 15 Dec". */
export function dayHeading(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  const weekday = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1)).getUTCDay();
  return `${WEEKDAYS[weekday]} ${d} ${MONTHS[(m ?? 1) - 1]}`;
}

export function rangeText(from: string, to: string): string {
  const short = (iso: string) => {
    const [, m, d] = iso.split("-").map(Number);
    return `${d} ${MONTHS[(m ?? 1) - 1]}`;
  };
  const year = from.slice(0, 4);
  return from === to ? `${short(from)} ${year}` : `${short(from)} – ${short(to)} ${to.slice(0, 4)}`;
}

export function leaveStatusLabel(status: string): string {
  return ["pending", "approved", "rejected", "cancelled"].includes(status)
    ? t(`leave.status.${status}` as MessageKey)
    : status;
}

export function LeaveStatus({ status, notice = false }: { status: string; notice?: boolean }) {
  if (notice && status === "approved")
    return <StatusPill label={t("leaveNoticeLabel")} tone="success" />;
  const tone = status === "approved" ? "success" : status === "pending" ? "warning" : "neutral";
  return <StatusPill label={leaveStatusLabel(status)} tone={tone} />;
}
