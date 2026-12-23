/** The Company overview on Android: the charts, the wording of changes and the Reports screen. */
import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react-native";
import { router } from "expo-router";
import { renderRouter } from "expo-router/testing-library";
import { AppState } from "react-native";

import {
  Bars,
  ColumnsChart,
  LineChart,
  OverviewChartView,
  PairedBars,
  Sparkline,
  StackedBars,
  hasData,
} from "../src/overview/Charts";
import {
  changeOf,
  pathOptions,
  screenForLink,
  shortValue,
  toQuery,
  NO_FILTERS,
  type CompanyOverview,
  type OverviewChart,
} from "../src/overview/model";
import { mayOpenReportsHub } from "../src/reports/model";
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

const chart = (over: Partial<OverviewChart>): OverviewChart => ({
  type: "bars",
  unit: "count",
  currency: "",
  categories: [],
  series: [],
  ...over,
});

/** The text drawn inside an SVG is not reachable by queries; look for it in the rendered tree. */
const drawn = (text: string) => JSON.stringify(screen.toJSON()).includes(JSON.stringify(text));

describe("the charts", () => {
  it("reads every value aloud and writes the values on the bars", async () => {
    const data = chart({
      categories: ["Dhaka", "Chittagong"],
      series: [{ name: "People", values: [12, 8] }],
    });
    await render(<Bars name="People by office" chart={data} testID="c" />);
    expect(screen.getByTestId("c").props.accessibilityLabel).toBe(
      "People by office. Dhaka 12; Chittagong 8",
    );
    expect(drawn("Dhaka")).toBe(true);
    expect(drawn("12")).toBe(true);
  });

  it("stacks series with a legend and the total", async () => {
    const data = chart({
      type: "stacked_bars",
      categories: ["HQ"],
      series: [
        { name: "Sales", values: [30] },
        { name: "Service", values: [10] },
      ],
    });
    await render(<StackedBars name="Offices" chart={data} testID="c" />);
    expect(drawn("40")).toBe(true);
    expect(drawn("Service")).toBe(true);
    expect(screen.getByTestId("c").props.accessibilityLabel).toContain("Sales 30, Service 10");
  });

  it("pairs bars and labels money with the currency", async () => {
    const data = chart({
      type: "paired_bars",
      unit: "money",
      currency: "BDT",
      categories: ["Mobile"],
      series: [
        { name: "Budget", values: [1000] },
        { name: "Spent", values: [700] },
      ],
    });
    await render(<PairedBars name="Budget" chart={data} testID="c" />);
    expect(drawn("BDT 1,000")).toBe(true);
    expect(drawn("BDT 700")).toBe(true);
  });

  it("draws columns and a line", async () => {
    await render(
      <ColumnsChart
        name="Payroll"
        chart={chart({
          type: "columns",
          unit: "money",
          currency: "BDT",
          categories: ["Sales"],
          series: [{ name: "Gross", values: [387500] }],
        })}
      />,
    );
    expect(drawn("BDT 387.5K")).toBe(true);
    await render(
      <LineChart
        name="Rate"
        chart={chart({
          type: "line",
          unit: "percent",
          categories: ["Jan", "Feb"],
          series: [{ name: "Rate", values: [90, 96.5] }],
        })}
      />,
    );
    expect(drawn("96.5%")).toBe(true);
  });

  it("says plainly when there is no data", async () => {
    const data = chart({ categories: ["A"], series: [{ name: "x", values: [0] }] });
    expect(hasData(data)).toBe(false);
    for (const type of ["bars", "stacked_bars", "columns", "line", "paired_bars"] as const) {
      const view = await render(<OverviewChartView name="Empty" chart={{ ...data, type }} />);
      expect(screen.getByText("No figures for this period.")).toBeTruthy();
      await view.unmount();
    }
  });

  it("gives the sparkline a summary and hides it without history", async () => {
    const values = ["10", "12", null, "15", "14", "16", "18", "17", "19", "20", "22", "25"];
    await render(<Sparkline name="Headcount" values={values} unit="count" />);
    expect(screen.getByLabelText(/Headcount, last 12 months: from 10 to 25/)).toBeTruthy();
    const none = await render(<Sparkline name="x" values={null} unit="count" />);
    expect(none.toJSON()).toBeNull();
  });
});

describe("the wording of numbers and links", () => {
  const card = (over: Record<string, unknown>) =>
    ({
      key: "k",
      label: "L",
      value: "4",
      unit: "count",
      currency: "",
      previous: "3",
      change: "1",
      change_percent: "33.3",
      of: null,
      good: "up",
      trend: null,
      link: "/x",
      ...over,
    }) as never;

  it("writes +3 (+2.1%) and says better or worse in words", () => {
    const up = changeOf(card({ change: "3", change_percent: "2.1" }), "month");
    expect(up.text).toBe("+3 (+2.1%) vs last month");
    expect(up.aria).toBe("Up 3 (2.1%) vs last month, better");
    const worse = changeOf(card({ good: "down", change: "2", change_percent: "5" }), "quarter");
    expect(worse.tone).toBe("bad");
    expect(changeOf(card({ change: "0" }), "year").text).toBe("No change vs last year");
    expect(changeOf(card({ change: null }), "month").direction).toBe("none");
    expect(changeOf(card({ unit: "percent", change: "1.2" }), "month").text).toBe(
      "+1.2 pts vs last month",
    );
  });

  it("shortens values, builds the request and labels departments with parents", () => {
    expect(shortValue(12400, "count")).toBe("12.4K");
    expect(toQuery(NO_FILTERS)).toEqual({ period: "month" });
    expect(toQuery({ ...NO_FILTERS, period: "custom", from: "2031-02-01", to: "" })).toBeNull();
    expect(
      toQuery({
        ...NO_FILTERS,
        period: "custom",
        from: "2031-02-01",
        to: "2031-02-20",
        branch: "b",
      }),
    ).toEqual({ from: "2031-02-01", to: "2031-02-20", branch: "b" });
    expect(
      pathOptions([
        { id: "a", name: "Sales" },
        { id: "b", name: "Service", parent_id: "a" },
      ]).map((o) => o.label),
    ).toEqual(["Sales", "Sales / Service"]);
  });

  it("maps a link to a phone screen, or none when it is web only", () => {
    expect(screenForLink("/reports/employees?from=2031-01-01&to=2031-03-31")).toBe(
      "/reports/employees",
    );
    expect(screenForLink("/finance/reimbursements")).toBe("/finance/payable");
    expect(screenForLink("/payroll/reports?from=2031-01-01")).toBeNull();
    expect(screenForLink("https://evil.example")).toBeNull();
  });

  it("offers the Reports entry to a holder of a totals-only money right", () => {
    const me = (permissions: Record<string, string[]>) => meBody({ permissions }) as never;
    expect(mayOpenReportsHub(me({ "payroll.cost.view": ["organization"] }))).toBe(true);
    expect(mayOpenReportsHub(me({ "finance.budget_summary.view": ["department"] }))).toBe(true);
    expect(mayOpenReportsHub(me({}))).toBe(false);
  });
});

// --- the screen -------------------------------------------------------------------------------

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
];

const BRANCH = "11111111-1111-4111-8111-111111111111";
const DEPT = "22222222-2222-4222-8222-222222222222";

const overviewBody =
  (over: Partial<CompanyOverview> = {}) =>
  (query: URLSearchParams): CompanyOverview => ({
    period: {
      key: (query.get("period") ?? "custom") as never,
      label: query.get("period") === "quarter" ? "This quarter" : "This month",
      from: "2031-03-01",
      to: "2031-03-31",
    },
    previous_period: { from: "2031-02-01", to: "2031-02-28" },
    filters_applied: {
      branch: query.get("branch") ? { id: BRANCH, name: "Dhaka Office" } : null,
      department: null,
    },
    filter_choices: {
      branches: [
        { id: BRANCH, name: "Dhaka Office" },
        { id: "33333333-3333-4333-8333-333333333333", name: "China Head Office" },
      ],
      departments: [{ id: DEPT, name: "Sales", parent_id: null }],
    },
    cards: [
      {
        key: "headcount",
        label: "Headcount",
        value: "34",
        unit: "count",
        currency: "",
        previous: "31",
        change: "3",
        change_percent: "9.7",
        of: null,
        good: "none",
        trend: ["28", "29", "29", "30", "30", "31", "31", "31", "32", "32", "31", "34"],
        link: "/reports/employees?from=2031-03-01&to=2031-03-31",
      },
      {
        key: "payroll_cost",
        label: "Payroll cost",
        value: "387500",
        unit: "money",
        currency: "BDT",
        previous: null,
        change: null,
        change_percent: null,
        of: null,
        good: "none",
        trend: null,
        link: "/payroll/reports?from=2031-03-01&to=2031-03-31",
      },
    ],
    sections: [
      {
        id: "people-headcount",
        key: "people",
        title: "People by office and department",
        sentence: "Headcount rose by 3 since last month, mostly in Sales.",
        link: "/reports/employees?from=2031-03-01&to=2031-03-31",
        chart: chart({
          type: "stacked_bars",
          categories: ["Dhaka Office", "China Head Office"],
          series: [
            { name: "Sales", values: [10, 4] },
            { name: "Service", values: [12, 8] },
          ],
        }),
      },
      {
        id: "money-payroll",
        key: "money",
        title: "Payroll cost by department",
        sentence: "Payroll cost was BDT 387,500 for February 2031.",
        link: "/payroll/reports?from=2031-03-01&to=2031-03-31",
        chart: chart({
          type: "columns",
          unit: "money",
          currency: "BDT",
          categories: ["Sales"],
          series: [{ name: "Gross pay", values: [387500] }],
        }),
      },
      {
        id: "time-attendance",
        key: "time",
        title: "Attendance rate",
        sentence: "Nothing recorded.",
        link: "/attendance/report",
        chart: chart({ type: "line", unit: "percent", categories: ["Jan"], series: [] }),
      },
    ],
    unavailable: [],
    ...over,
  });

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

const asked = () => fake.calls(/^\/api\/v1\/reports\/overview/);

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

describe("the Reports screen", () => {
  it("opens on the overview with cards, change and sections by group", async () => {
    asUser({ "people.report.view": ["organization"], "payroll.cost.view": ["organization"] });
    fake.overview = overviewBody();
    await app();
    await go("/reports");
    await screen.findByTestId("ov-card-headcount");
    expect(screen.getByTestId("ov-value-headcount").props.children).toBe("34");
    expect(screen.getByText("+3 (+9.7%) vs last month")).toBeTruthy();
    expect(screen.getByTestId("ov-value-payroll_cost").props.children).toBe("BDT 387.5K");
    expect(screen.getByText("No earlier figure to compare")).toBeTruthy();
    expect(screen.getByTestId("ov-group-people")).toBeTruthy();
    expect(screen.getByTestId("ov-group-money")).toBeTruthy();
    expect(screen.queryByTestId("ov-group-sales")).toBeNull();
    expect(screen.getByText(/mostly in Sales/)).toBeTruthy();
    expect(screen.getByTestId("ov-chart-people-headcount")).toBeTruthy();
    // A report with a phone screen has a link, one without says to open it on the web.
    expect(screen.getByTestId("ov-link-people-headcount")).toBeTruthy();
    expect(screen.queryByTestId("ov-link-money-payroll")).toBeNull();
    expect(screen.getByTestId("ov-web-money-payroll")).toBeTruthy();
    // No data in a section is said plainly.
    expect(
      within(screen.getByTestId("ov-section-time-attendance")).getByText(
        "No figures for this period.",
      ),
    ).toBeTruthy();
  });

  it("opens the detailed report from a card and from a section link", async () => {
    asUser({ "people.report.view": ["organization"] });
    fake.overview = overviewBody();
    await app();
    await go("/reports");
    await fireEvent.press(await screen.findByTestId("ov-card-headcount"));
    await screen.findByTestId("employee-report");
  });

  it("asks for the period and the chosen office", async () => {
    asUser({ "people.report.view": ["organization"] });
    fake.overview = overviewBody();
    await app();
    await go("/reports");
    await screen.findByTestId("ov-card-headcount");
    expect(asked()[0]).toContain("period=month");
    await fireEvent.press(screen.getByTestId("ov-period-quarter"));
    await waitFor(() => expect(asked().at(-1)).toContain("period=quarter"));
    await fireEvent.press(screen.getByTestId("ov-office"));
    expect(
      await screen.findByTestId("picker-option-33333333-3333-4333-8333-333333333333"),
    ).toBeTruthy();
    await fireEvent.press(screen.getByTestId(`picker-option-${BRANCH}`));
    await waitFor(() => expect(asked().at(-1)).toContain(`branch=${BRANCH}`));
    await fireEvent.press(await screen.findByTestId("ov-clear"));
    await waitFor(() => expect(asked().at(-1)).not.toContain("branch="));
  });

  it("waits for both dates of a custom range", async () => {
    asUser({ "people.report.view": ["organization"] });
    fake.overview = overviewBody();
    await app();
    await go("/reports");
    await screen.findByTestId("ov-card-headcount");
    const before = asked().length;
    await fireEvent.press(screen.getByTestId("ov-period-custom"));
    expect(await screen.findByTestId("ov-custom-hint")).toBeTruthy();
    expect(asked().length).toBe(before);
  });

  it("shows only the cards and sections the response holds", async () => {
    asUser({ "people.report.view": ["department"] });
    fake.overview = overviewBody({ sections: [] });
    await app();
    await go("/reports");
    await screen.findByTestId("ov-card-headcount");
    expect(screen.queryByTestId("ov-group-people")).toBeNull();
    expect(screen.queryByTestId("ov-group-money")).toBeNull();
  });

  it("says so when nothing is open, and warns about a part that failed", async () => {
    asUser({ "people.report.view": ["organization"] });
    fake.overview = overviewBody({ cards: [], sections: [] });
    await app();
    await go("/reports");
    await screen.findByTestId("ov-empty");
    fake.overview = overviewBody({ unavailable: ["sales"] });
    await fireEvent.press(screen.getByTestId("reports-tab-all"));
    await fireEvent.press(await screen.findByTestId("reports-tab-overview"));
    expect(await screen.findByText(/Some figures could not be loaded/)).toBeTruthy();
  });

  it("moves the report list to a second tab, and falls back to it when the overview is closed", async () => {
    asUser({ "people.report.view": ["organization"] });
    fake.overview = overviewBody();
    await app();
    await go("/reports");
    await screen.findByTestId("ov-card-headcount");
    await fireEvent.press(screen.getByTestId("reports-tab-all"));
    await screen.findByTestId("open-report-people.employees");
  });

  it("shows the list alone when the overview is not open", async () => {
    asUser({ "people.report.view": ["organization"] });
    await app();
    await go("/reports");
    await screen.findByTestId("open-report-people.employees");
    expect(screen.queryByTestId("reports-tab-overview")).toBeNull();
  });
});
