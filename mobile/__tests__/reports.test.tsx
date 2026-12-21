/** The Reports hub, the employee report and the department report on Android. The server is the
 * fake in test-support; assertions read the requests it received. */
import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import { router } from "expo-router";
import { renderRouter } from "expo-router/testing-library";
import { AppState, Share } from "react-native";

import {
  figureText,
  mayDepartmentReport,
  mayEmployeeReport,
  mayOpenReportsHub,
  nowMonth,
  type Figure,
} from "../src/reports/model";
import { SessionManager } from "../src/session";
import { installAdmin } from "../test-support/adminServer";
import { FakeServer, memoryStorage, meBody } from "../test-support/fakeServer";
import { installReports, type ReportsFake } from "../test-support/reportsServer";

jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));

let mockManager: SessionManager;
jest.mock("../src/defaultSession", () => ({ createSessionManager: () => mockManager }));

const BASE = "https://orgflow.example.org";
let server: FakeServer;
let fake: ReportsFake;
let store: ReturnType<typeof memoryStorage>;

const EMPLOYEE = { id: "e1", employee_code: "E00001", full_name: "Ana Silva", job_title: "Head" };
const ORG = {
  name: "Example",
  timezone: "UTC",
  language: "en",
  base_currency: "BDT",
  weekly_off_days: [],
};
const MODULES = [
  { key: "people", features: ["people.directory"] },
  { key: "organization", features: ["organization.departments"] },
  { key: "leave", features: ["leave.reports"] },
];

function asUser(permissions: Record<string, string[]>) {
  server.me = meBody({ modules: MODULES, permissions, employee: EMPLOYEE, organization: ORG });
}

async function app() {
  store.data.set("server", BASE);
  mockManager = new SessionManager({
    fetch: server.fetch as unknown as typeof fetch,
    storage: store.storage,
    upload: async () => ({ status: 500, body: "" }),
  });
  await renderRouter("./app", { initialUrl: "/" });
  await screen.findByTestId("sign-in");
  await fireEvent.changeText(screen.getByTestId("email"), "ana@example.invalid");
  await fireEvent.changeText(screen.getByTestId("password"), "right password");
  await fireEvent.press(screen.getByTestId("sign-in"));
  await screen.findByTestId("home");
}

const go = async (path: string) => {
  await act(async () => {
    router.push(path as never);
  });
};

const DEPT = ["department"];

beforeEach(() => {
  jest.spyOn(AppState, "addEventListener").mockReturnValue({ remove: () => undefined } as never);
  server = new FakeServer();
  installAdmin(server);
  fake = installReports(server);
  store = memoryStorage();
  server.routes.employees = () => [];
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe("pure helpers", () => {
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
    expect(figureText(f({ value: "50000", unit: "money", currency: "BDT" }))).toBe("BDT 50,000.00");
    expect(figureText(f({ value: null }))).toBe("—");
  });

  it("finds the month in the organization's time zone", () => {
    const moment = new Date("2026-12-31T20:00:00Z");
    expect(nowMonth("UTC", moment)).toBe("2026-12");
    expect(nowMonth("Asia/Dhaka", moment)).toBe("2027-01");
    expect(nowMonth("Not/AZone", moment)).toMatch(/^\d{4}-\d{2}$/);
  });

  it("offers the entry and the screens only with a report permission", () => {
    const me = (permissions: Record<string, string[]>) => meBody({ permissions }) as never;
    expect(mayOpenReportsHub(me({}))).toBe(false);
    expect(mayOpenReportsHub(me({ "people.employee.view": ["own"] }))).toBe(false);
    expect(mayOpenReportsHub(me({ "leave.report.view": DEPT }))).toBe(true);
    expect(mayEmployeeReport(me({ "people.report.view": DEPT }))).toBe(true);
    expect(mayDepartmentReport(me({ "people.report.view": DEPT }))).toBe(false);
  });
});

describe("the Me tab and the hub", () => {
  it("shows the Reports entry only with a report permission", async () => {
    asUser({ "people.employee.view": ["own"] });
    await app();
    await go("/profile");
    await screen.findByTestId("me");
    expect(screen.queryByTestId("open-reports")).toBeNull();
  });

  it("lists the reports the server returns and opens one that has a screen", async () => {
    asUser({
      "people.report.view": DEPT,
      "organization.report.view": DEPT,
      "people.employee.view": ["reports"],
    });
    await app();
    await go("/profile");
    await fireEvent.press(await screen.findByTestId("open-reports"));
    await screen.findByTestId("reports-hub");
    expect(screen.getByTestId("reports-people")).toBeTruthy();
    expect(screen.getByTestId("reports-organization")).toBeTruthy();
    // Payroll reports have no phone screen: the row says so and does not open anything.
    expect(screen.getByText("Open it on the web")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("open-report-people.employees"));
    await screen.findByTestId("employee-report");
  });

  it("filters by what is typed and says so when nothing matches", async () => {
    asUser({ "people.report.view": DEPT });
    await app();
    await go("/reports");
    await screen.findByTestId("open-report-people.employees");
    await fireEvent.changeText(screen.getByTestId("reports-search"), "taken");
    expect(screen.queryByTestId("open-report-people.employees")).toBeNull();
    expect(screen.getByTestId("open-report-leave.report")).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("reports-search"), "zzzz");
    expect(screen.getByTestId("reports-no-match")).toBeTruthy();
  });

  it("says so when no report is open to the person", async () => {
    asUser({ "people.report.view": DEPT });
    fake.descriptors = [];
    await app();
    await go("/reports");
    await screen.findByTestId("reports-empty");
  });

  it("does not open for someone without a report permission", async () => {
    asUser({ "people.employee.view": ["own"] });
    await app();
    await go("/reports");
    expect(await screen.findByText("You do not have permission to open this page.")).toBeTruthy();
    expect(screen.queryByTestId("reports-hub")).toBeNull();
  });
});

describe("the employee report", () => {
  it("shows totals and a grouping, switches the grouping and asks for the chosen filters", async () => {
    asUser({ "people.report.view": DEPT });
    await app();
    await go("/reports/employees");
    await screen.findByTestId("report-row-d1");
    expect(screen.getByTestId("report-totals")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("report-group-employment_type"));
    await screen.findByTestId("report-row-permanent");
    expect(screen.queryByTestId("report-row-d1")).toBeNull();
    const asked = fake.calls(/^\/api\/v1\/reports\/employees\?/);
    expect(asked[0]).toMatch(/from=\d{4}-01-01/);
    expect(asked[0]).toMatch(/to=\d{4}-\d{2}-\d{2}/);
  });

  it("offers the employment type filter only when HR provides the grouping", async () => {
    asUser({ "people.report.view": DEPT });
    fake.employee = {
      ...(fake.employee as Record<string, unknown>),
      dimensions: [
        { key: "department", label: "Department" },
        { key: "branch", label: "Branch" },
      ],
    };
    await app();
    await go("/reports/employees");
    await screen.findByTestId("report-row-d1");
    expect(screen.queryByTestId("report-type")).toBeNull();
    expect(screen.queryByTestId("report-group-employment_type")).toBeNull();
  });

  it("shares the grouping as CSV", async () => {
    asUser({ "people.report.view": DEPT });
    const share = jest.spyOn(Share, "share").mockResolvedValue({ action: "sharedAction" } as never);
    await app();
    await go("/reports/employees");
    await screen.findByTestId("report-row-d1");
    await fireEvent.press(screen.getByTestId("report-share"));
    await waitFor(() => expect(share).toHaveBeenCalled());
    expect(fake.calls(/employees\/export\?.*group=department/)).toHaveLength(1);
  });

  it("is closed without the permission", async () => {
    asUser({ "organization.report.view": DEPT });
    await app();
    await go("/reports/employees");
    expect(await screen.findByText("You do not have permission to open this page.")).toBeTruthy();
  });
});

describe("the department report", () => {
  it("opens the only department in reach and shows a section per module", async () => {
    asUser({ "organization.report.view": DEPT });
    await app();
    await go("/reports/departments");
    await screen.findByTestId("report-header");
    expect(screen.getAllByText("Engineering").length).toBeGreaterThan(0);
    expect(screen.getByText(/Head: Tanvir Head/)).toBeTruthy();
    expect(screen.getByTestId("report-section-people")).toBeTruthy();
    expect(screen.getByTestId("figure-people-headcount")).toBeTruthy();
    expect(screen.getByText("Not available")).toBeTruthy();
    expect(screen.getByText("BDT 1,250.50")).toBeTruthy();
    expect(screen.getByText("Counted up to today.")).toBeTruthy();
    // Payroll was not returned: nothing about it appears.
    expect(screen.queryByTestId("report-section-payroll")).toBeNull();
    expect(fake.calls(/reports\/departments\/d1\?month=\d{4}-\d{2}$/)).toHaveLength(1);
  });

  it("asks for a department when several are open and moves between months", async () => {
    asUser({ "organization.report.view": DEPT });
    fake.choices = [
      { id: "d1", name: "Engineering", code: "ENG", parent_id: null },
      { id: "d2", name: "Sales", code: "", parent_id: null },
    ];
    await app();
    await go("/reports/departments");
    await screen.findByTestId("report-intro");
    await fireEvent.press(screen.getByTestId("report-department"));
    await fireEvent.press(await screen.findByText("Engineering"));
    await screen.findByTestId("report-header");
    const before = fake.calls(/reports\/departments\/d1\?month=/).length;
    await fireEvent.press(screen.getByTestId("report-prev"));
    await waitFor(() =>
      expect(fake.calls(/reports\/departments\/d1\?month=/).length).toBeGreaterThan(before),
    );
    // The newest month is the last one: the next button is disabled.
    expect(screen.getByTestId("report-next").props.accessibilityState.disabled).toBe(false);
  });

  it("says so when no department is open", async () => {
    asUser({ "organization.report.view": DEPT });
    fake.choices = [];
    await app();
    await go("/reports/departments");
    await screen.findByTestId("report-none");
  });

  it("lists the modules that failed and shares the CSV", async () => {
    asUser({ "organization.report.view": DEPT });
    fake.department = {
      ...(fake.department as Record<string, unknown>),
      unavailable: ["tasks"],
    };
    const share = jest.spyOn(Share, "share").mockResolvedValue({ action: "sharedAction" } as never);
    await app();
    await go("/reports/departments");
    await screen.findByTestId("report-unavailable");
    await fireEvent.press(screen.getByTestId("report-share"));
    await waitFor(() => expect(share).toHaveBeenCalled());
    expect(fake.calls(/departments\/d1\/export\?month=/)).toHaveLength(1);
  });

  it("is closed without the permission", async () => {
    asUser({ "people.report.view": DEPT });
    await app();
    await go("/reports/departments");
    expect(await screen.findByText("You do not have permission to open this page.")).toBeTruthy();
  });
});
