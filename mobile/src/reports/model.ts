/** Shapes and helpers of the Reports hub, the employee report and the department report. The
 * server decides which reports a person may open; the phone maps each to a screen. */
import type { Me } from "@orgflow/api-client";

import { can } from "../session";
import { t } from "../strings";

export type ReportDescriptor = {
  key: string;
  title: string;
  description: string;
  module: string;
  module_name: string;
  feature: string | null;
  permission: string;
  path: string;
  filters: string[];
  csv: boolean;
};

export type CountRow = {
  key: string;
  label: string;
  headcount: number;
  joiners: number;
  leavers: number;
};
export type EmployeeReport = {
  from: string;
  to: string;
  totals: { headcount: number; joiners: number; leavers: number };
  dimensions: { key: string; label: string }[];
  groups: Record<string, CountRow[]>;
};

export type DepartmentChoice = { id: string; name: string; code: string; parent_id: string | null };
export type Figure = {
  key: string;
  label: string;
  value: string | null;
  unit: "count" | "days" | "percent" | "money";
  currency: string;
};
export type Section = {
  module: string;
  key: string;
  title: string;
  note: string;
  path: string;
  figures: Figure[];
};
export type DepartmentReport = {
  department: {
    id: string;
    name: string;
    code: string;
    parent_id: string | null;
    head: { id: string; employee_code: string; full_name: string } | null;
  };
  month: string;
  from: string;
  to: string;
  includes_sub_departments: boolean;
  sections: Section[];
  unavailable: string[];
};

/** The phone screen of each report key. A report without one is listed as "open it on the web". */
export const MOBILE_ROUTES: Record<string, string> = {
  "people.employees": "/reports/employees",
  "organization.departments": "/reports/departments",
  "attendance.monthly": "/attendance/report",
  "leave.report": "/leave/report",
  "finance.reports": "/finance/reports",
  "requisitions.report": "/requisitions/report",
  "tasks.report": "/tasks/report",
  "projects.report": "/projects/report",
  "sales.reports": "/sales/reports",
};

/** Whether to offer the Reports entry: some report permission is held (the hub filters further). */
export function mayOpenReportsHub(me: Me | null): boolean {
  return Object.keys(me?.permissions ?? {}).some(
    (code) => code.endsWith(".report.view") && can(me, code),
  );
}

export const mayEmployeeReport = (me: Me | null): boolean => can(me, "people.report.view");
export const mayDepartmentReport = (me: Me | null): boolean => can(me, "organization.report.view");

const number = (value: number, digits: number) =>
  new Intl.NumberFormat("en", { maximumFractionDigits: digits }).format(value);

/** A figure as text. Money keeps the currency of the figure; a missing value is a dash. */
export function figureText(figure: Figure): string {
  if (figure.value === null || figure.value === "") return "—";
  const value = Number(figure.value);
  switch (figure.unit) {
    case "money": {
      const digits = new Intl.NumberFormat("en", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(value);
      return figure.currency ? `${figure.currency} ${digits}` : digits;
    }
    case "percent":
      return `${number(value, 1)}%`;
    case "days":
      return value === 1 ? t("rptDay") : t("rptDays", { n: number(value, 2) });
    default:
      return number(value, 0);
  }
}

export const nowMonth = (zone?: string, now: Date = new Date()): string => {
  try {
    if (zone) {
      const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: zone,
        year: "numeric",
        month: "2-digit",
      }).formatToParts(now);
      const year = parts.find((p) => p.type === "year")?.value;
      const month = parts.find((p) => p.type === "month")?.value;
      if (year && month) return `${year}-${month}`;
    }
  } catch {
    // an unknown zone: fall through to the phone's own month
  }
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
};
