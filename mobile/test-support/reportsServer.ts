/** The reports hub, employee report and department report endpoints for the Android tests,
 * layered on FakeServer through its ``override`` hook. */
import type { FakeServer } from "./fakeServer";

type Json = Record<string, unknown>;

export const descriptor = (extra: Json = {}): Json => ({
  key: "people.employees",
  title: "Employees",
  description: "Headcount, joiners and leavers.",
  module: "people",
  module_name: "People",
  feature: "people.directory",
  permission: "people.report.view",
  path: "/reports/employees",
  filters: [],
  csv: true,
  ...extra,
});

export const DESCRIPTORS: Json[] = [
  descriptor(),
  descriptor({
    key: "organization.departments",
    title: "Department report",
    description: "One department at a glance.",
    module: "organization",
    module_name: "Organization",
    feature: "organization.departments",
    permission: "organization.report.view",
    path: "/reports/departments",
  }),
  descriptor({
    key: "leave.report",
    title: "Leave",
    description: "Leave days taken by department.",
    module: "leave",
    module_name: "Leave",
    feature: "leave.reports",
    permission: "leave.report.view",
    path: "/leave/report",
  }),
  descriptor({
    key: "payroll.reports",
    title: "Payroll",
    description: "Run totals.",
    module: "payroll",
    module_name: "Payroll",
    feature: "payroll.reports",
    permission: "payroll.report.view",
    path: "/payroll/reports",
  }),
];

export const EMPLOYEE_REPORT = {
  from: "2026-01-01",
  to: "2026-12-18",
  totals: { headcount: 7, joiners: 2, leavers: 1 },
  dimensions: [
    { key: "department", label: "Department" },
    { key: "branch", label: "Branch" },
    { key: "job_title", label: "Job title" },
    { key: "employment_type", label: "Employment type" },
  ],
  groups: {
    department: [
      { key: "d1", label: "Engineering", headcount: 5, joiners: 2, leavers: 0 },
      { key: "d2", label: "Sales", headcount: 2, joiners: 0, leavers: 1 },
    ],
    branch: [{ key: "b1", label: "Dhaka HQ", headcount: 7, joiners: 2, leavers: 1 }],
    job_title: [{ key: "dev", label: "Developer", headcount: 4, joiners: 1, leavers: 0 }],
    employment_type: [
      { key: "permanent", label: "Permanent", headcount: 6, joiners: 1, leavers: 1 },
      { key: "contract", label: "Contract", headcount: 1, joiners: 1, leavers: 0 },
    ],
  },
};

export const DEPARTMENT_REPORT = {
  department: {
    id: "d1",
    name: "Engineering",
    code: "ENG",
    parent_id: null,
    head: { id: "e9", employee_code: "E9", full_name: "Tanvir Head" },
  },
  month: "2026-12",
  from: "2026-12-01",
  to: "2026-12-31",
  includes_sub_departments: true,
  unavailable: [] as string[],
  sections: [
    {
      module: "people",
      key: "people",
      title: "People",
      note: "",
      path: "/employees",
      figures: [{ key: "headcount", label: "People now", value: "5", unit: "count", currency: "" }],
    },
    {
      module: "attendance",
      key: "attendance",
      title: "Attendance",
      note: "Counted up to today.",
      path: "/attendance/report",
      figures: [
        { key: "rate", label: "Attendance rate", value: null, unit: "percent", currency: "" },
      ],
    },
    {
      module: "finance",
      key: "finance",
      title: "Expenses and budget",
      note: "",
      path: "/finance/reports",
      figures: [
        {
          key: "expenses",
          label: "Approved expenses",
          value: "1250.5",
          unit: "money",
          currency: "BDT",
        },
      ],
    },
  ],
};

export type ReportsFake = {
  /** The company overview answer; null answers 403 (the overview is not open to this person). */
  overview: ((query: URLSearchParams) => Json) | null;
  descriptors: Json[];
  employee: Json;
  department: Json;
  choices: Json[];
  fail: Map<string, { status: number; body?: unknown }>;
  calls: (pattern: RegExp) => string[];
};

export function installReports(server: FakeServer): ReportsFake {
  const fake: ReportsFake = {
    overview: null,
    descriptors: DESCRIPTORS,
    employee: EMPLOYEE_REPORT,
    department: DEPARTMENT_REPORT,
    choices: [{ id: "d1", name: "Engineering", code: "ENG", parent_id: null }],
    fail: new Map(),
    calls: (pattern) =>
      server.requests.filter((r) => r.method === "GET" && pattern.test(r.path)).map((r) => r.path),
  };
  const previous = server.override;
  server.override = (r) => {
    const path = r.path.split("?")[0] ?? "";
    if (!path.startsWith("/api/v1/reports")) return previous?.(r);
    if (path === "/api/v1/reports/overview") {
      if (!fake.overview)
        return {
          status: 403,
          body: {
            error: { code: "PERMISSION_DENIED", message: "x", details: [], request_id: "r" },
          },
        };
      return { status: 200, body: fake.overview(new URLSearchParams(r.path.split("?")[1] ?? "")) };
    }
    const failed = fake.fail.get(path);
    if (failed) return failed;
    if (path === "/api/v1/reports") return { status: 200, body: { results: fake.descriptors } };
    if (path === "/api/v1/reports/employees") return { status: 200, body: fake.employee };
    if (path === "/api/v1/reports/employees/export")
      return { status: 200, body: "Department,Headcount,Joiners,Leavers\n" };
    if (path === "/api/v1/reports/departments")
      return { status: 200, body: { results: fake.choices } };
    if (/^\/api\/v1\/reports\/departments\/[^/]+\/export$/.test(path))
      return { status: 200, body: "Section,Figure,Value,Unit,Currency\n" };
    if (/^\/api\/v1\/reports\/departments\/[^/]+$/.test(path))
      return { status: 200, body: fake.department };
    return previous?.(r);
  };
  return fake;
}
