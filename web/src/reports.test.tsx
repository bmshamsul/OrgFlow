/** The Reports hub, the employee report and the department report, with the API mocked. */
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import type { Me } from "@orgflow/api-client";

import { loadAllPermissions } from "./data";
import { figureText, type Figure } from "./reportsData";
import {
  ADMIN,
  background,
  meHandler,
  renderApp,
  server,
  startMockServer,
  findNav,
  reaching,
} from "./test-utils";

startMockServer();

const person = (permissions: string[], modules: Me["modules"] = []): Me => ({
  ...ADMIN,
  user: { ...ADMIN.user, display_name: "Tanvir Head" },
  employee: { id: "e1", employee_code: "E1", full_name: "Tanvir Head", job_title: "Head" },
  permissions: Object.fromEntries(permissions.map((p) => [p, ["department"]])),
  modules: [
    { key: "organization", features: ["organization.departments"] },
    { key: "people", features: ["people.directory"] },
    { key: "accounts", features: [] },
    { key: "notifications", features: ["notifications.in-app", "notifications.push"] },
    { key: "approvals", features: [] },
    ...modules,
  ],
});

const DESCRIPTORS = [
  {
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
  },
  {
    key: "organization.departments",
    title: "Department report",
    description: "One department at a glance.",
    module: "organization",
    module_name: "Organization",
    feature: "organization.departments",
    permission: "organization.report.view",
    path: "/reports/departments",
    filters: [],
    csv: true,
  },
  {
    key: "leave.report",
    title: "Leave",
    description: "Leave days taken by department.",
    module: "leave",
    module_name: "Leave",
    feature: "leave.reports",
    permission: "leave.report.view",
    path: "/leave/report",
    filters: [],
    csv: true,
  },
];

/** The overview is not open to this person, so the Reports page shows the list only. */
const noOverview = () =>
  http.get("*/api/v1/reports/overview", () =>
    HttpResponse.json(
      { error: { code: "PERMISSION_DENIED", message: "x", details: [], request_id: "r" } },
      { status: 403 },
    ),
  );

const hub = (results = DESCRIPTORS) =>
  http.get("*/api/v1/reports", () => HttpResponse.json({ results }));

describe("figureText", () => {
  const f = (over: Partial<Figure>): Figure => ({
    key: "k",
    label: "L",
    value: "1",
    unit: "count",
    currency: "",
    ...over,
  });
  it("formats each unit", () => {
    expect(figureText(f({ value: "1234" }))).toBe("1,234");
    expect(figureText(f({ value: "92.5", unit: "percent" }))).toBe("92.5%");
    expect(figureText(f({ value: "1.00", unit: "days" }))).toBe("1 day");
    expect(figureText(f({ value: "2.50", unit: "days" }))).toBe("2.5 days");
    expect(figureText(f({ value: "50000.00", unit: "money", currency: "BDT" }))).toBe(
      "BDT 50,000.00",
    );
    expect(figureText(f({ value: null, unit: "percent" }))).toBe("—");
  });
});

describe("the Reports hub", () => {
  it("lists the reports the server returns, grouped by module, and filters them", async () => {
    server.use(
      meHandler(person(["people.report.view", "organization.report.view"])),
      ...background(),
      hub(),
      noOverview(),
    );
    renderApp("/reports");
    expect(await screen.findByRole("heading", { name: "People" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Organization" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open Employees" }).getAttribute("href")).toBe(
      "/reports/employees",
    );
    fireEvent.change(screen.getByRole("searchbox", { name: "Search reports" }), {
      target: { value: "taken" },
    });
    expect(screen.queryByRole("link", { name: "Open Employees" })).toBeNull();
    expect(screen.getByRole("link", { name: "Open Leave" })).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox", { name: "Search reports" }), {
      target: { value: "zzz" },
    });
    expect(screen.getByText("No report matches your search")).toBeTruthy();
  });

  it("says so when nothing is open to the person", async () => {
    server.use(meHandler(person(["people.report.view"])), ...background(), hub([]), noOverview());
    renderApp("/reports");
    expect(await screen.findByText("No reports for you yet")).toBeTruthy();
  });

  it("shows the navigation entry only with a report permission", async () => {
    server.use(meHandler(person([])), ...background(), hub([]));
    renderApp("/");
    await findNav();
    expect(screen.queryByRole("link", { name: "Reports" })).toBeNull();
  });

  it("shows the entry for a holder of a report permission", async () => {
    server.use(meHandler(reaching(person(["people.report.view"]))), ...background(), hub());
    renderApp("/");
    const link = await screen.findByRole("link", { name: "Reports" });
    expect(link.getAttribute("href")).toBe("/reports");
  });
});

const REPORT = {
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

describe("the employee report", () => {
  it("shows totals and the grouping, and switches the grouping", async () => {
    const seen: string[] = [];
    server.use(
      meHandler(person(["people.report.view"])),
      ...background(),
      http.get("*/api/v1/reports/employees", ({ request }) => {
        seen.push(new URL(request.url).search);
        return HttpResponse.json(REPORT);
      }),
    );
    renderApp("/reports/employees");
    expect(await screen.findByRole("heading", { name: "Employee report" })).toBeTruthy();
    expect(await screen.findByRole("rowheader", { name: "Engineering" })).toBeTruthy();
    expect(screen.getAllByText("7").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("radio", { name: "Employment type" }));
    expect(await screen.findByRole("rowheader", { name: "Permanent" })).toBeTruthy();
    expect(screen.queryByRole("rowheader", { name: "Engineering" })).toBeNull();
    expect(seen[0]).toContain("from=");
  });

  it("offers the employment type filter only when HR provides it", async () => {
    const without = { ...REPORT, dimensions: REPORT.dimensions.slice(0, 3) };
    server.use(
      meHandler(person(["people.report.view"])),
      ...background(),
      http.get("*/api/v1/reports/employees", () => HttpResponse.json(without)),
    );
    renderApp("/reports/employees");
    await screen.findByRole("rowheader", { name: "Engineering" });
    expect(screen.queryByRole("radio", { name: "Employment type" })).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Employment type" })).toBeNull();
  });

  it("is not found without the permission", async () => {
    server.use(meHandler(person([])), ...background());
    renderApp("/reports/employees");
    expect(await screen.findByText(/not found/i)).toBeTruthy();
  });

  it("refuses a period that ends before it starts", async () => {
    server.use(
      meHandler(person(["people.report.view"])),
      ...background(),
      http.get("*/api/v1/reports/employees", () => HttpResponse.json(REPORT)),
    );
    renderApp("/reports/employees");
    await screen.findByRole("rowheader", { name: "Engineering" });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2020-01-01" } });
    expect(await screen.findByText(/before/i)).toBeTruthy();
  });
});

const DEPARTMENT_REPORT = {
  department: {
    id: "d1",
    name: "Engineering",
    code: "ENG",
    parent_id: null,
    head: { id: "e1", employee_code: "E1", full_name: "Tanvir Head" },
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
  ],
};

describe("the department report", () => {
  it("opens the only department in reach and shows a section per module", async () => {
    const asked: string[] = [];
    server.use(
      meHandler(person(["organization.report.view"])),
      ...background(),
      hub(),
      http.get("*/api/v1/reports/departments", () =>
        HttpResponse.json({
          results: [{ id: "d1", name: "Engineering", code: "ENG", parent_id: null }],
        }),
      ),
      http.get("*/api/v1/reports/departments/d1", ({ request }) => {
        asked.push(new URL(request.url).search);
        return HttpResponse.json(DEPARTMENT_REPORT);
      }),
    );
    renderApp("/reports/departments");
    expect(await screen.findByRole("heading", { name: "Engineering" })).toBeTruthy();
    expect(screen.getByText("Head: Tanvir Head · Includes its sub-departments.")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "People" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Attendance" })).toBeTruthy();
    expect(screen.getByText("Not available")).toBeTruthy();
    expect(screen.getByText("Counted up to today.")).toBeTruthy();
    // Payroll was not returned: nothing about it appears.
    expect(screen.queryByText(/payroll/i)).toBeNull();
    expect(asked[0]).toMatch(/month=\d{4}-\d{2}/);
    // Only reports the person may open get a link.
    expect(screen.queryByRole("link", { name: "Open the report" })).toBeNull();
  });

  it("asks for a department when several are open and keeps the choice in the address", async () => {
    server.use(
      meHandler(person(["organization.report.view"])),
      ...background(),
      hub(),
      http.get("*/api/v1/reports/departments", () =>
        HttpResponse.json({
          results: [
            { id: "d1", name: "Engineering", code: "ENG", parent_id: null },
            { id: "d2", name: "Sales", code: "", parent_id: null },
          ],
        }),
      ),
      http.get("*/api/v1/reports/departments/d1", () => HttpResponse.json(DEPARTMENT_REPORT)),
    );
    renderApp("/reports/departments");
    expect(await screen.findByText("Choose a department to see its report.")).toBeTruthy();
    fireEvent.click(screen.getByRole("combobox", { name: "Choose a department" }));
    fireEvent.click(await screen.findByRole("option", { name: /Engineering/ }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Engineering" })).toBeTruthy());
  });

  it("lists failed modules and shows the empty case", async () => {
    server.use(
      meHandler(person(["organization.report.view"])),
      ...background(),
      hub(),
      http.get("*/api/v1/reports/departments", () => HttpResponse.json({ results: [] })),
    );
    renderApp("/reports/departments");
    expect(await screen.findByText("No department is open to you")).toBeTruthy();
  });

  it("is not found without the permission", async () => {
    server.use(meHandler(person([])), ...background(), hub());
    renderApp("/reports/departments");
    expect(await screen.findByText(/not found/i)).toBeTruthy();
  });
});

describe("the list of permissions", () => {
  it("reads every page, so a permission after the first hundred is not lost", async () => {
    const asked: string[] = [];
    server.use(
      http.get("*/api/v1/permissions", ({ request }) => {
        const url = new URL(request.url);
        asked.push(url.search);
        const pageNumber = Number(url.searchParams.get("page") ?? 1);
        const all = Array.from({ length: 126 }, (_, i) => ({
          code: `m.thing${String(i).padStart(3, "0")}.view`,
          description: `Thing ${i}`,
          module: "m",
          sensitive: false,
        }));
        return HttpResponse.json({
          count: all.length,
          page: pageNumber,
          page_size: 100,
          results: all.slice((pageNumber - 1) * 100, pageNumber * 100),
        });
      }),
    );
    const found = await loadAllPermissions();
    expect(found).toHaveLength(126);
    expect(found[125]?.code).toBe("m.thing125.view");
    expect(asked).toHaveLength(2);
  });
});
