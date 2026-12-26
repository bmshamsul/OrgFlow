/** Shapes, loaders and formatting shared by the Payroll screens (Phase 3). Everything here is
 * sensitive pay data: pages show it only when the API returned it (the server decides). */
import {
  payrollComponentsList,
  payrollBonusTypesList,
  payrollSettingsGet,
  payrollAttendanceEffectsGet,
  payrollStatutoryGet,
  payrollStructuresList,
  payrollTaxYearsList,
} from "@orgflow/api-client";
import type { Me } from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";

import { call } from "./api";
import { featureOn, moduleOn, can } from "./permissions";
import { useSession } from "./session";
import { hasMessage, t, type MessageKey } from "./strings";

/** The API types many nested objects as free-form maps; these are the shapes it really sends. */
export type PayComponent = {
  id: string;
  code: string;
  name: string;
  kind: "earning" | "deduction";
  calculation: string;
  default_amount: string | null;
  default_percent: string | null;
  taxable: boolean;
  is_active: boolean;
  order: number;
};
export type PayStructureLine = {
  component: { id: string; code: string; name: string; kind: string; calculation: string };
  amount: string | null;
  percent: string | null;
};
export type PayStructure = {
  id: string;
  name: string;
  description: string;
  is_active: boolean;
  lines: PayStructureLine[];
};
export type PayOverride = {
  component: { id: string; code: string; name: string };
  amount: string | null;
  percent: string | null;
};
export type PaySalary = {
  id: string;
  employee_id: string;
  structure: { id: string; name: string };
  basic: string;
  effective_from: string;
  effective_to: string | null;
  overrides: PayOverride[];
};
export type PaySalaryChange = {
  id: string;
  employee: PayPerson;
  status: "pending" | "approved" | "rejected" | "cancelled";
  effective_from: string;
  reason: string;
  requested_by: { id: string; name: string };
  requested_at: string;
  decided_by: { id: string; name: string } | null;
  decided_at: string | null;
  decision_note: string;
  /** False when the reader may not see salary figures: the status only, no amounts. */
  amounts_visible?: boolean;
  current: {
    structure?: { id: string; name: string };
    basic?: string;
    effective_from?: string;
    overrides?: {
      component: { id: string; code: string };
      amount: string | null;
      percent: string | null;
    }[];
  };
  proposed: {
    structure: { id: string; name: string } | null;
    basic: string;
    effective_from: string;
    overrides: PayOverride[];
  };
  can: { approve: boolean; reject: boolean; cancel: boolean };
};
export type PayPerson = {
  id: string;
  employee_code: string;
  full_name: string;
  job_title?: string;
  department: { id: string; name: string } | null;
  branch: { id: string; name: string } | null;
};
export type PayRunStatus = "draft" | "calculating" | "calculated" | "finalized";
export type PayRun = {
  id: string;
  month: string;
  status: PayRunStatus;
  stale: boolean;
  currency: string;
  employee_count: number;
  totals: { gross: string; deductions: string; net: string };
  calculated_at: string | null;
  finalized_at: string | null;
  calculation_error: string;
  warnings: string[];
  skipped: { employee_id: string; code: string; reason: string }[];
  modules_used: string[];
  payslips: { total: number; published: number; pending: number };
  bonus_type_ids: string[];
  can: { calculate: boolean; finalize: boolean; publish: boolean; discard: boolean };
};
export type PayItem = { code: string; name: string; kind: string; amount: string; basis: string };
export type PayDays = {
  calendar: number;
  employed: number;
  working: number;
  payable: string | number;
  unpaid: string | number;
  absent: string | number;
};
export type PayLine = {
  id: string;
  employee: PayPerson;
  gross: string;
  deductions: string;
  net: string;
  days: PayDays;
  overtime_hours: string;
  inputs: { values?: Record<string, string>; sources?: Record<string, string> };
  warnings: string[];
  items: PayItem[];
  info?: PayItem[];
};
export type PayAdjustment = {
  id: string;
  employee: PayPerson;
  kind: "earning" | "deduction";
  component_id: string | null;
  label: string;
  amount: string;
  note: string;
  corrects_run_id: string | null;
  created_at: string;
};
export const INPUT_FIELDS = [
  "present_days",
  "absent_days",
  "unpaid_leave_days",
  "overtime_hours",
  "late_count",
  "half_days",
  "absent_unapproved_days",
] as const;
export type InputField = (typeof INPUT_FIELDS)[number];
export type PayInputRow = {
  employee: PayPerson;
  by_source: Record<string, Partial<Record<InputField, string | number | null>>>;
  values: Partial<Record<InputField, string | number>>;
  sources: Partial<Record<InputField, string>>;
  overrides: {
    field: string;
    used: string;
    value: string;
    ignored: { source: string; value: string }[];
  }[];
};
export type PayImportField = { field: string; label: string; required: boolean };
export type PayImportTemplate = {
  id: string;
  name: string;
  kind: string;
  column_mapping: Record<string, string | number>;
  has_header: boolean;
  sheet_name: string;
};
export type PayImportBatch = {
  id: string;
  kind: "attendance" | "adjustments";
  month: string;
  status: "uploaded" | "validated" | "committed" | "failed";
  file_name: string;
  file_type: string;
  sheet_name: string;
  has_header: boolean;
  mapping: Record<string, string | number>;
  columns: string[];
  template: { id: string; name: string } | null;
  total_rows: number;
  valid_rows: number;
  error_rows: number;
  imported_rows: number;
  errors: { row: number; errors: { field: string | null; code: string; message: string }[] }[];
  preview: {
    row: number;
    values: string[];
    parsed?: Record<string, string>;
    errors: { message: string }[];
  }[];
  fields: PayImportField[];
  uploaded_at: string;
  committed_at: string | null;
};
export type PayslipRow = {
  id: string;
  month: string;
  currency: string;
  employee: PayPerson;
  gross: string;
  deductions: string;
  net: string;
  published_at: string;
  file_id: string | null;
  days: PayDays;
  items: PayItem[];
  info?: PayItem[];
};

export function as<T>(value: unknown): T {
  return value as T;
}

// --- gating --------------------------------------------------------------------------------------

export function payrollOn(me: Me | null | undefined, feature?: string): boolean {
  return moduleOn(me, "payroll") && (feature ? featureOn(me, "payroll", feature) : true);
}

export function usePayrollOn(feature?: string): boolean {
  const { me } = useSession();
  return payrollOn(me, feature);
}

/** Someone who may read payroll runs (the server limits what the lines show to their scope). */
export const mayViewRuns = (me: Me | null | undefined): boolean =>
  can(me, "payroll.run.view") || can(me, "payroll.run.process") || can(me, "payroll.run.finalize");

// --- money, months, labels --------------------------------------------------------------------

/** "BDT 50,000.00": the currency of the run or, failing that, of the organization. An installation
 * that has set no currency still gets grouped digits and two decimals. */
export function formatMoney(value: string | number | null | undefined, currency: string): string {
  if (value === null || value === undefined || value === "") return "—";
  const number = Number(value);
  if (!Number.isFinite(number)) return String(value);
  if (/^[A-Za-z]{3}$/.test(currency)) {
    try {
      return new Intl.NumberFormat("en", {
        style: "currency",
        currency,
        currencyDisplay: "code",
      })
        .format(number)
        .replace(/\u00a0/g, " ");
    } catch {
      // an unknown code: fall through to plain digits with the code in front
    }
  }
  const digits = new Intl.NumberFormat("en", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(number);
  return currency ? `${currency} ${digits}` : digits;
}

export function useCurrency(): string {
  const { me } = useSession();
  return me?.organization?.base_currency ?? "";
}

/** Days and hours without trailing zeros: "12", "12.5". */
export function formatQuantity(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return "—";
  const number = Number(value);
  return Number.isFinite(number) ? String(Number(number.toFixed(2))) : String(value);
}

/** The month it is now in the organization's time zone (not the browser's). */
export const currentMonth = (zone?: string, now: Date = new Date()): string => {
  let year = now.getFullYear();
  let month = now.getMonth() + 1;
  if (zone) {
    try {
      const found = new Intl.DateTimeFormat("en-CA", {
        timeZone: zone,
        year: "numeric",
        month: "2-digit",
      }).formatToParts(now);
      year = Number(found.find((p) => p.type === "year")?.value ?? year);
      month = Number(found.find((p) => p.type === "month")?.value ?? month);
    } catch {
      // an unknown zone name: fall back to the browser's clock
    }
  }
  return `${year}-${String(month).padStart(2, "0")}`;
};

export function splitMonth(month: string): { year: number; month: number } {
  const [year = 1970, mon = 1] = month.split("-").map(Number);
  return { year, month: mon };
}

export function monthName(month: string): string {
  const { year, month: mon } = splitMonth(month);
  return new Intl.DateTimeFormat("en", { month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(Date.UTC(year, mon - 1, 1)),
  );
}

/** The twelve months ending this month, newest first, for a month chooser. */
export function recentMonths(
  count = 12,
  zone?: string,
  now: Date = new Date(),
): { value: string; label: string }[] {
  const { year, month } = splitMonth(currentMonth(zone, now));
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(Date.UTC(year, month - 1 - i, 1));
    const value = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
    return { value, label: monthName(value) };
  });
}

const label = (prefix: string, code: string): string =>
  hasMessage(`${prefix}.${code}`) ? t(`${prefix}.${code}` as MessageKey) : code;

export const calculationLabel = (code: string): string => label("payCalc", code);
export const kindLabel = (code: string): string => label("payKind", code);
export const runStatusLabel = (code: string): string => label("payRunStatus", code);
export const inputFieldLabel = (code: string): string => label("payInput", code);
export const sourceLabel = (code: string): string => label("paySource", code);

/** Warning codes from the calculation: "no_amount:HRA" carries the component code. */
export function warningText(code: string): string {
  const [head = "", rest = ""] = code.split(":");
  const key = `payWarning.${head}`;
  return hasMessage(key) ? t(key as MessageKey, { code: rest }) : code;
}

export const skipReasonText = (code: string): string => label("paySkip", code);

// --- shared loaders -----------------------------------------------------------------------------

export function usePayComponents(includeInactive: boolean, enabled = true) {
  return useQuery({
    enabled,
    queryKey: ["payroll", "components", includeInactive],
    queryFn: () =>
      call(payrollComponentsList({ query: { include_inactive: includeInactive } })).then((rows) =>
        as<PayComponent[]>(rows),
      ),
    retry: false,
  });
}

export function usePayStructures(includeInactive: boolean, enabled = true) {
  return useQuery({
    enabled,
    queryKey: ["payroll", "structures", includeInactive],
    queryFn: () =>
      call(payrollStructuresList({ query: { include_inactive: includeInactive } })).then((rows) =>
        as<PayStructure[]>(rows),
      ),
    retry: false,
  });
}

// --- overtime (company method, rules per job title) ---------------------------------------------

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

export function usePaySettings(enabled = true) {
  return useQuery({
    enabled,
    queryKey: ["payroll", "settings"],
    queryFn: () => call(payrollSettingsGet()).then((row) => as<PaySettings>(row)),
    retry: false,
  });
}

/** The hourly rate for the "from the basic salary" method, as the server works it out: basic x
 * multiplier / hours in a month, rounded half up to 2 decimals (integer arithmetic, no floats).
 * ``null`` when an input is not a usable number. */
export function ratioRate(basic: string, multiplier: string, hoursPerMonth: string): string | null {
  const cents = (value: string): bigint | null => {
    const m = /^\s*(\d+)(?:\.(\d{1,2}))?\s*$/.exec(value.replace(/,/g, ""));
    if (!m) return null;
    return BigInt(m[1]!) * 100n + BigInt((m[2] ?? "").padEnd(2, "0") || "0");
  };
  const b = cents(basic);
  const mult = cents(multiplier);
  const hours = /^\s*\d+\s*$/.test(hoursPerMonth) ? BigInt(hoursPerMonth.trim()) : null;
  if (b === null || mult === null || hours === null || hours === 0n) return null;
  const numerator = b * mult;
  const denominator = 100n * hours;
  const rate = (2n * numerator + denominator) / (2n * denominator);
  const whole = rate / 100n;
  const fraction = (rate % 100n).toString().padStart(2, "0");
  return `${whole}.${fraction}`;
}

// --- statutory items: income tax, provident fund, gratuity, bonuses -------------------------------

export type PfPart = { mode: "percent" | "fixed"; value: string };
export type StatutorySettings = {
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
export type TaxSlab = { up_to: string | null; rate: string };
export type TaxExemption = {
  component_id: string;
  component_name?: string;
  amount: string | null;
  percent: string | null;
};
export type TaxYear = {
  id: string;
  label: string;
  start_date: string;
  end_date: string;
  is_active: boolean;
  slabs: TaxSlab[];
  minimum_tax: string;
  rebate_percent: string;
  rebate_cap_percent: string | null;
  rebate_cap_amount: string | null;
  exemptions: TaxExemption[];
};
export type BonusCalculation = "percent_of_basic" | "percent_of_gross" | "fixed";
export type BonusType = {
  id: string;
  name: string;
  calculation: BonusCalculation;
  value: string;
  eligible_after_months: number;
  pro_rata: boolean;
  taxable: boolean;
  is_active: boolean;
};
export type TaxDeclaration = {
  tax_year: { id: string; label: string; start_date: string; end_date: string };
  investment: string;
  other_income: string;
  tax_paid_elsewhere: string;
  note: string;
  declared: boolean;
};
export type PfLedger = {
  enabled: boolean;
  employee_total: string;
  company_total: string;
  balance: string;
  vested_percent: string;
  vested_company: string;
  payable_now: string;
  entries: { month: string; employee: string; company: string; balance: string }[];
};
export type GratuityInfo = {
  enabled: boolean;
  service_months: number | null;
  service_years: number | null;
  entitled: boolean;
  amount: string;
  basic: string | null;
  months_per_year: string;
  min_years: number;
  eligible_on: string | null;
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

export function useAttendanceEffects(enabled = true) {
  return useQuery({
    enabled,
    queryKey: ["payroll", "attendance-effects"],
    queryFn: () => call(payrollAttendanceEffectsGet()).then((row) => as<AttendanceEffects>(row)),
    retry: false,
  });
}

const attCents = (value: string): bigint | null => {
  const m = /^\s*(\d+)(?:\.(\d{1,2}))?\s*$/.exec(value.replace(/,/g, ""));
  return m ? BigInt(m[1]!) * 100n + BigInt((m[2] ?? "").padEnd(2, "0") || "0") : null;
};
const attMoney = (cents: bigint): string => {
  const whole = cents / 100n;
  const rest = (cents % 100n).toString().padStart(2, "0");
  return `${whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${rest}`;
};

/** The settings page's live example, with the server's arithmetic (integer cents, half up):
 * one day's pay and what ``lates`` lates cost (``carryIn`` lates came from last month).
 * ``null`` when the salary is not a usable number. */
export function attendanceExample(
  a: AttendanceEffects,
  salary: string,
  lates: number,
  carryIn = 0,
): { days: number; day: string; late: string | null; carried: number; late_amount: string } | null {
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
      late_amount: attMoney(each ?? 0n),
    };
  }
  if (a.late.method !== "every_n" && a.late.method !== "leave_first") {
    return { days, day: attMoney(day), late: null, carried: 0, late_amount: "0.00" };
  }
  const total = counted + carryIn;
  const full = Math.floor(total / a.late.every_n);
  const left = total % a.late.every_n;
  return {
    days,
    day: attMoney(day),
    late: attMoney(day * BigInt(full)),
    carried: a.late.leftover === "carry" ? left : 0,
    late_amount: "0.00",
  };
}

export function useStatutory(enabled = true) {
  return useQuery({
    enabled,
    queryKey: ["payroll", "statutory"],
    queryFn: () => call(payrollStatutoryGet()).then((row) => as<StatutorySettings>(row)),
    retry: false,
  });
}

export function useTaxYears(enabled = true) {
  return useQuery({
    enabled,
    queryKey: ["payroll", "tax-years"],
    queryFn: () => call(payrollTaxYearsList()).then((rows) => as<TaxYear[]>(rows)),
    retry: false,
  });
}

export function useBonusTypes(includeInactive: boolean, enabled = true) {
  return useQuery({
    enabled,
    queryKey: ["payroll", "bonus-types", includeInactive],
    queryFn: () =>
      call(payrollBonusTypesList({ query: { include_inactive: includeInactive } })).then((rows) =>
        as<BonusType[]>(rows),
      ),
    retry: false,
  });
}

/** An amount as whole cents ("1,250.5" is 125050), or ``null`` when it is not a usable amount. */
export function toCents(value: string): bigint | null {
  const m = /^\s*(\d+)(?:\.(\d{1,2}))?\s*$/.exec(value.replace(/,/g, ""));
  if (!m) return null;
  return BigInt(m[1]!) * 100n + BigInt((m[2] ?? "").padEnd(2, "0") || "0");
}

export function fromCents(cents: bigint): string {
  const sign = cents < 0n ? "-" : "";
  const abs = cents < 0n ? -cents : cents;
  return `${sign}${abs / 100n}.${(abs % 100n).toString().padStart(2, "0")}`;
}

/** The tax a yearly taxable income gives through the slabs, as the server works it out: exact
 * band arithmetic, rounded half up to cents once, then the minimum tax when any tax is due. The
 * rebate is left out (it depends on the person's declaration). ``null`` for unusable input. */
export function slabTaxExample(
  slabs: { up_to: string; rate: string }[],
  taxable: string,
  minimumTax: string,
): { tax: string; monthly: string } | null {
  const income = toCents(taxable);
  if (income === null || slabs.length === 0) return null;
  let numerator = 0n;
  let lower = 0n;
  for (const band of slabs) {
    const upper = band.up_to.trim() === "" ? null : toCents(band.up_to);
    const rate = toCents(band.rate); // a percent as hundredths, e.g. 6 -> 600
    if (rate === null || (band.up_to.trim() !== "" && upper === null)) return null;
    const top = upper === null || income < upper ? income : upper;
    if (top > lower) numerator += (top - lower) * rate;
    if (upper === null || income <= upper) break;
    lower = upper;
  }
  // numerator is cents x (percent x 100): divide by 10,000 and round half up
  let tax = (2n * numerator + 10000n) / 20000n;
  const minimum = toCents(minimumTax || "0") ?? 0n;
  if (tax > 0n && tax < minimum) tax = minimum;
  const monthly = (2n * tax + 12n) / 24n;
  return { tax: fromCents(tax), monthly: fromCents(monthly) };
}
