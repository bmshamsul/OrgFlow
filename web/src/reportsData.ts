/** Shapes and helpers of the Reports hub, the employee report and the department report. */
import {
  departmentReport,
  departmentReportChoices,
  peopleReportEmployees,
  reportsList,
  type ReportDescriptor,
} from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";

import { call } from "./api";
import { formatMoney } from "./payrollData";
import { t } from "./strings";
import { can } from "./permissions";
import { useSession } from "./session";

export type { ReportDescriptor };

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

export type DepartmentChoice = {
  id: string;
  name: string;
  code: string;
  parent_id: string | null;
};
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

export const as = <T>(value: unknown): T => value as T;

/** The reports the signed-in person may open (visibility comes from the server). */
export function useReports() {
  const { me } = useSession();
  return useQuery({
    enabled: Boolean(me),
    queryKey: ["reports", "hub"],
    queryFn: () => call(reportsList()).then((r) => r.results),
    retry: false,
  });
}

/** Whether to show the Reports entry: some report permission is held (the hub itself filters). */
export function mayOpenReportsHub(me: ReturnType<typeof useSession>["me"]): boolean {
  return Object.keys(me?.permissions ?? {}).some(
    (code) => code.endsWith(".report.view") && can(me, code),
  );
}

export function useEmployeeReport(query: Record<string, string | undefined>, enabled: boolean) {
  return useQuery({
    enabled,
    queryKey: ["reports", "employees", query],
    queryFn: () =>
      call(peopleReportEmployees({ query: query as never })).then((r) => as<EmployeeReport>(r)),
    retry: false,
  });
}

export function useDepartmentChoices(enabled: boolean) {
  return useQuery({
    enabled,
    queryKey: ["reports", "department-choices"],
    queryFn: () =>
      call(departmentReportChoices()).then((r) => as<{ results: DepartmentChoice[] }>(r).results),
    retry: false,
  });
}

export function useDepartmentReport(id: string, month: string, enabled: boolean) {
  return useQuery({
    enabled: enabled && Boolean(id),
    queryKey: ["reports", "department", id, month],
    queryFn: () =>
      call(departmentReport({ path: { department_id: id }, query: { month } })).then((r) =>
        as<DepartmentReport>(r),
      ),
    retry: false,
  });
}

/** A figure as text. Money keeps the currency of the figure; a missing value is a dash. */
export function figureText(figure: Figure): string {
  if (figure.value === null || figure.value === "") return "—";
  const number = Number(figure.value);
  switch (figure.unit) {
    case "money":
      return formatMoney(figure.value, figure.currency);
    case "percent":
      return `${new Intl.NumberFormat("en", { maximumFractionDigits: 1 }).format(number)}%`;
    case "days":
      return number === 1
        ? t("rptDay")
        : t("rptDays", {
            n: new Intl.NumberFormat("en", { maximumFractionDigits: 2 }).format(number),
          });
    default:
      return new Intl.NumberFormat("en").format(number);
  }
}

/** The group tabs of the employee report, in the order the server lists them. */
export const GROUP_LABEL: Record<string, string> = {
  department: "rptEmpGroupDepartment",
  branch: "rptEmpGroupBranch",
  job_title: "rptEmpGroupJobTitle",
  employment_type: "rptEmpGroupEmploymentType",
};
