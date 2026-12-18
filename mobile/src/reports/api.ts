/** The report calls, each reply given the shape the server really sends. */
import {
  departmentReport,
  departmentReportChoices,
  departmentReportExport,
  peopleReportEmployees,
  peopleReportEmployeesExport,
  reportsList,
} from "@orgflow/api-client";

import { call, type Outcome } from "../admin/api";
import type { DepartmentChoice, DepartmentReport, EmployeeReport, ReportDescriptor } from "./model";

type Settled<T> = { data?: T; error?: unknown; response?: Response };
const rcall = <T>(request: Promise<unknown>): Promise<Outcome<T>> =>
  call<T>(request as Promise<Settled<T>>);

export const loadReports = async (): Promise<Outcome<ReportDescriptor[]>> => {
  const result = await rcall<{ results: ReportDescriptor[] }>(reportsList());
  return result.ok ? { ok: true, data: result.data.results } : result;
};

export type EmployeeFilters = {
  from: string;
  to: string;
  department: string;
  branch: string;
  employmentType: string;
};

const employeeQuery = (f: EmployeeFilters) => ({
  from: f.from,
  to: f.to,
  ...(f.department ? { department: f.department } : {}),
  ...(f.branch ? { branch: f.branch } : {}),
  ...(f.employmentType ? { employment_type: f.employmentType } : {}),
});

export const loadEmployeeReport = (f: EmployeeFilters) =>
  rcall<EmployeeReport>(peopleReportEmployees({ query: employeeQuery(f) as never }));

export const exportEmployeeReport = (f: EmployeeFilters, group: string) =>
  rcall<string>(peopleReportEmployeesExport({ query: { ...employeeQuery(f), group } as never }));

export const loadDepartmentChoices = async (): Promise<Outcome<DepartmentChoice[]>> => {
  const result = await rcall<{ results: DepartmentChoice[] }>(departmentReportChoices());
  return result.ok ? { ok: true, data: result.data.results } : result;
};

export const loadDepartmentReport = (id: string, month: string) =>
  rcall<DepartmentReport>(departmentReport({ path: { department_id: id }, query: { month } }));

export const exportDepartmentReport = (id: string, month: string) =>
  rcall<string>(departmentReportExport({ path: { department_id: id }, query: { month } }));
