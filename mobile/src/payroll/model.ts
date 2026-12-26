/** Shapes and helpers of the payroll screens. The generated client types most payroll replies as
 * open records, so each reply is given its real shape here, once. Amounts are decimal strings. */
import { StatusPill } from "../ui";
import { t, type MessageKey } from "../strings";
import { createElement } from "react";

export type DeptRef = { id: string; name: string } | null;
export type EmployeeRef = {
  id: string;
  employee_code: string;
  full_name: string;
  job_title?: string;
  department?: DeptRef;
  branch?: DeptRef;
};

export type Item = {
  code: string;
  name: string;
  kind: "earning" | "deduction";
  amount: string;
  basis: string;
};

export type Days = {
  calendar: number | string;
  employed: number | string;
  working: number | string;
  payable: number | string;
  unpaid: number | string;
  absent: number | string;
};

export type Payslip = {
  id: string;
  month: string;
  currency: string;
  employee: EmployeeRef;
  gross: string;
  deductions: string;
  net: string;
  published_at: string;
  file_id: string | null;
  days: Days;
  items: Item[];
  /** Lines shown for information only (the company's part of the provident fund). */
  info?: Item[];
};

export type RunStatus = "draft" | "calculating" | "calculated" | "finalized";

export type Run = {
  id: string;
  month: string;
  status: RunStatus;
  stale: boolean;
  currency: string;
  employee_count: number;
  totals: { gross: string; deductions: string; net: string };
  calculated_at: string | null;
  finalized_at: string | null;
  calculation_error: string;
  warnings: string[];
  skipped: { employee_id?: string; code?: string; reason?: string }[];
  modules_used: string[];
  payslips: { total: number; published: number; pending: number };
  can: { calculate: boolean; finalize: boolean; publish: boolean; discard: boolean };
};

export type InputOverride = {
  field: string;
  used: string;
  value: string;
  ignored: { source: string; value: string }[];
};

export type Line = {
  id: string;
  employee: EmployeeRef;
  gross: string;
  deductions: string;
  net: string;
  days: Days;
  overtime_hours: string;
  inputs: {
    values?: Record<string, string>;
    sources?: Record<string, string>;
    overrides?: InputOverride[];
  };
  warnings: string[];
  items: Item[];
};

export type Adjustment = {
  id: string;
  employee: EmployeeRef;
  kind: "earning" | "deduction";
  component_id: string | null;
  label: string;
  amount: string;
  note: string;
  corrects_run_id: string | null;
  created_at: string;
};

export type ComponentKind = "earning" | "deduction";
export type Calculation =
  | "fixed"
  | "percent_of_basic"
  | "per_day"
  | "per_unpaid_day"
  | "per_absent_day"
  | "per_overtime_hour";

export const CALCULATIONS: Calculation[] = [
  "fixed",
  "percent_of_basic",
  "per_day",
  "per_unpaid_day",
  "per_absent_day",
  "per_overtime_hour",
];

export type OvertimeMethod = "none" | "basic_ratio" | "fixed";

export type OvertimeRule = {
  id: string;
  job_title: string;
  rate: string | null;
  multiplier: string | null;
  is_active: boolean;
};

export type PaySettings = {
  overtime_method: OvertimeMethod;
  overtime_hours_per_month: number;
  overtime_multiplier: string;
  overtime_rate: string;
  positions: OvertimeRule[];
};

export type AttendanceEffects = {
  day: { basis: "basic" | "gross"; divisor: "calendar" | "working" | "fixed"; fixed_days: number };
  late: {
    method: "off" | "every_n" | "per_late" | "leave_first";
    leave_type_id: string | null;
    free: number;
    every_n: number;
    leftover: "carry" | "drop";
    amount: string;
  };
  half_day: { enabled: boolean };
  absence: { enabled: boolean };
  pf_after_deductions: boolean;
  gratuity_reduces: boolean;
  from_leave: {
    built: boolean;
    available: boolean;
    leave_types: { id: string; name: string }[];
    reason: string;
  };
};

const attCents = (value: string): bigint | null => {
  const m = /^\s*(\d+)(?:\.(\d{1,2}))?\s*$/.exec(value.replace(/,/g, ""));
  return m ? BigInt(m[1]!) * 100n + BigInt((m[2] ?? "").padEnd(2, "0") || "0") : null;
};
const attMoney = (cents: bigint): string => {
  const rest = (cents % 100n).toString().padStart(2, "0");
  return `${(cents / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${rest}`;
};

/** The same arithmetic as the server (integer cents, half up) and the web: one day's pay and
 * what ``lates`` lates cost. ``null`` when the salary is not a usable number. */
export function attendanceExample(
  a: AttendanceEffects,
  salary: string,
  lates: number,
  carryIn = 0,
): { days: number; day: string; late: string | null; carried: number } | null {
  const base = attCents(salary);
  if (base === null) return null;
  const days = a.day.divisor === "fixed" ? a.day.fixed_days : a.day.divisor === "working" ? 26 : 30;
  if (days < 1) return null;
  const d = BigInt(days);
  const day = (2n * base + d) / (2n * d);
  const counted = Math.max(lates - a.late.free, 0);
  if (a.late.method === "per_late") {
    const each = attCents(a.late.amount);
    return {
      days,
      day: attMoney(day),
      late: each === null ? null : attMoney(each * BigInt(counted)),
      carried: 0,
    };
  }
  if (a.late.method !== "every_n" && a.late.method !== "leave_first") {
    return { days, day: attMoney(day), late: null, carried: 0 };
  }
  const total = counted + carryIn;
  const full = Math.floor(total / a.late.every_n);
  const left = total % a.late.every_n;
  return {
    days,
    day: attMoney(day),
    late: attMoney(day * BigInt(full)),
    carried: a.late.leftover === "carry" ? left : 0,
  };
}

export type Component = {
  id: string;
  code: string;
  name: string;
  kind: ComponentKind;
  calculation: Calculation;
  default_amount: string | null;
  default_percent: string | null;
  taxable: boolean;
  is_active: boolean;
  order: number;
};

export type ComponentRef = { id: string; code: string; name: string; kind?: string };

export type StructureLine = {
  component: ComponentRef & { calculation: Calculation };
  amount: string | null;
  percent: string | null;
};

export type Structure = {
  id: string;
  name: string;
  description: string;
  is_active: boolean;
  lines: StructureLine[];
};

export type SalaryOverride = {
  component: ComponentRef;
  amount: string | null;
  percent: string | null;
};

export type Salary = {
  id: string;
  employee_id: string;
  structure: { id: string; name: string };
  basic: string;
  effective_from: string;
  effective_to: string | null;
  overrides: SalaryOverride[];
};

export type SalaryChange = {
  id: string;
  employee: { id: string; employee_code: string; full_name: string };
  status: "pending" | "approved" | "rejected" | "cancelled";
  effective_from: string;
  reason: string;
  requested_by: { id: string; name: string };
  requested_at: string;
  decided_by: { id: string; name: string } | null;
  decision_note: string;
  /** False when the reader may not see salary figures: the status only, no amounts. */
  amounts_visible?: boolean;
  current: { structure?: { id: string; name: string }; basic?: string };
  proposed: {
    structure: { id: string; name: string } | null;
    basic: string;
    effective_from: string;
    overrides: SalaryOverride[];
  };
  can: { approve: boolean; reject: boolean; cancel: boolean };
};

export type InputField =
  | "present_days"
  | "absent_days"
  | "unpaid_leave_days"
  | "overtime_hours"
  | "late_count"
  | "half_days"
  | "absent_unapproved_days";

export const INPUT_FIELDS: InputField[] = [
  "present_days",
  "absent_days",
  "unpaid_leave_days",
  "overtime_hours",
  "late_count",
  "half_days",
  "absent_unapproved_days",
];

export type InputRow = {
  employee: EmployeeRef;
  by_source: Record<string, Record<string, string | null>>;
  values: Record<string, string | null>;
  sources: Record<string, string>;
  overrides: InputOverride[];
};

export type ImportBatch = {
  id: string;
  kind: "attendance" | "adjustments";
  month: string;
  status: string;
  file_name: string;
  file_type: string;
  total_rows: number;
  valid_rows: number;
  error_rows: number;
  imported_rows: number;
  errors: { row?: number; field?: string | null; message?: string }[];
  template: { id: string; name: string } | null;
  uploaded_at: string;
  committed_at: string | null;
};

export type Page<T> = { count: number; page: number; page_size: number; results: T[] };

// --- formatting --------------------------------------------------------------------------------

const MONTH_NAMES = [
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
];

/** "2026-11" as "November 2026". */
export function monthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  const name = m ? MONTH_NAMES[m - 1] : undefined;
  return name && y ? `${name} ${y}` : month;
}

export const monthKey = (year: number, month: number): string =>
  `${year}-${String(month).padStart(2, "0")}`;

/** The month it is now in the organization's time zone ("2031-02"); the phone's own clock when the
 * zone is unknown. */
export function monthInZone(now: Date, zone?: string): string {
  let year = now.getFullYear();
  let month = now.getMonth() + 1;
  if (zone) {
    try {
      const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: zone,
        year: "numeric",
        month: "2-digit",
      }).formatToParts(now);
      year = Number(parts.find((p) => p.type === "year")?.value ?? year);
      month = Number(parts.find((p) => p.type === "month")?.value ?? month);
    } catch {
      // Hermes without full Intl support: use the phone's clock
    }
  }
  return monthKey(year, month);
}

/** The last twelve months, newest first (the month being paid is usually the one just ended). */
export function recentMonths(now: Date = new Date(), count = 12, zone?: string): string[] {
  const out: string[] = [];
  const [startYear = 1970, startMonth = 1] = monthInZone(now, zone).split("-").map(Number);
  let y = startYear;
  let m = startMonth;
  for (let i = 0; i < count; i += 1) {
    out.push(monthKey(y, m));
    m -= 1;
    if (m === 0) {
      m = 12;
      y -= 1;
    }
  }
  return out;
}

/** "1234.5" as "1,234.50". */
export function amountText(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return "";
  const negative = String(value).trim().startsWith("-");
  const n = Math.abs(Number(value));
  if (Number.isNaN(n)) return String(value);
  const [whole = "0", cents = "00"] = n.toFixed(2).split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative && n !== 0 ? "-" : ""}${grouped}.${cents}`;
}

/** "BDT 1,234.50". */
export function moneyText(value: string | number | null | undefined, currency: string): string {
  const amount = amountText(value);
  return amount ? `${currency} ${amount}`.trim() : "";
}

/** "2.00" as "2", "0.50" as "0.5". */
export function plain(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return "";
  const n = Number(value);
  return Number.isNaN(n) ? String(value) : String(Math.round(n * 100) / 100);
}

const dayPart = (iso: string): string => iso.slice(0, 10);
const SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12-16" or a timestamp as "16 Dec 2026". */
export function dayText(iso: string | null | undefined): string {
  if (!iso) return "";
  const [y, m, d] = dayPart(iso).split("-").map(Number);
  return y && m && d ? `${d} ${SHORT[m - 1]} ${y}` : iso;
}

export function statusLabel(status: string): string {
  const key = `payStatus.${status}` as MessageKey;
  return [`draft`, `calculating`, `calculated`, `finalized`].includes(status) ? t(key) : status;
}

export function RunStatusPill({ status, stale }: { status: string; stale?: boolean }) {
  if (stale && status === "calculated")
    return createElement(StatusPill, { label: t("payStale"), tone: "warning" });
  const tone =
    status === "finalized"
      ? "success"
      : status === "calculated"
        ? "info"
        : status === "calculating"
          ? "warning"
          : "neutral";
  return createElement(StatusPill, { label: statusLabel(status), tone });
}

const WARNINGS = [
  "negative_net",
  "unpaid_days_capped",
  "absent_days_capped",
  "month_not_finished",
  "no_attendance_records",
  "overtime_not_paid",
  "no_tax_year",
  "no_joining_date",
  "leave_first_unavailable",
];

/** A sentence for a warning code the calculation recorded ("no_amount:HRENT" names a component). */
export function warningText(code: string): string {
  if (code.startsWith("no_amount:")) return t("payWarning.no_amount", { code: code.slice(10) });
  return WARNINGS.includes(code) ? t(`payWarning.${code}` as MessageKey) : code;
}

export function skipReason(reason: string | undefined): string {
  return reason === "no_salary" ? t("paySkipNoSalary") : (reason ?? "");
}

export function sourceLabel(source: string): string {
  return ["manual", "import", "attendance"].includes(source)
    ? t(`paySource.${source}` as MessageKey)
    : source;
}

export function inputFieldLabel(field: string): string {
  return INPUT_FIELDS.includes(field as InputField) ? t(`payField.${field}` as MessageKey) : field;
}

export function calculationLabel(calculation: string): string {
  return CALCULATIONS.includes(calculation as Calculation)
    ? t(`payCalc.${calculation}` as MessageKey)
    : calculation;
}

export type PfPart = { mode: "percent" | "fixed"; value: string };
export type Statutory = {
  tax_enabled: boolean;
  pf: {
    enabled: boolean;
    employee: PfPart;
    company: PfPart;
    eligible_months: number;
    vesting: { years: number; percent: string | number }[];
  };
  gratuity: { enabled: boolean; months_per_year: string; min_years: number };
};
export type TaxYear = {
  id: string;
  label: string;
  start_date: string;
  end_date: string;
  is_active: boolean;
  slabs: { up_to: string | null; rate: string }[];
};
export type BonusType = {
  id: string;
  name: string;
  calculation: "percent_of_basic" | "percent_of_gross" | "fixed";
  value: string;
  eligible_after_months: number;
  is_active: boolean;
};
