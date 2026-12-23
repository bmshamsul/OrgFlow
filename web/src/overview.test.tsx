/** The Company overview: the SVG charts and the page that shows them, with the API mocked. */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import type { CompanyOverview, Me, OverviewChart } from "@orgflow/api-client";

import {
  Bars,
  ColumnsChart,
  LineChart,
  OverviewChartView,
  PairedBars,
  Sparkline,
  StackedBars,
  hasData,
} from "./components/OverviewCharts";
import { changeOf, pathOptions, safePath, shortValue } from "./overviewData";
import { ADMIN, background, meHandler, renderApp, server, startMockServer } from "./test-utils";

startMockServer();

const chart = (over: Partial<OverviewChart>): OverviewChart => ({
  type: "bars",
  unit: "count",
  currency: "",
  categories: [],
  series: [],
  ...over,
});

describe("the charts", () => {
  it("draws horizontal bars with the name above and the value after each bar", () => {
    const data = chart({
      categories: ["Dhaka", "Chittagong"],
      series: [{ name: "People", values: [12, 8] }],
    });
    render(<Bars name="People by office" chart={data} />);
    const image = screen.getByRole("img");
    expect(image.getAttribute("aria-label")).toBe("People by office. Dhaka 12; Chittagong 8");
    expect(screen.getAllByText("Dhaka").length).toBeGreaterThan(0);
    expect(screen.getByText("12", { selector: "text" })).toBeTruthy();
    const table = screen.getByRole("table", { name: "People by office, data table" });
    expect(within(table).getByRole("rowheader", { name: "Chittagong" })).toBeTruthy();
    expect(within(table).getByText("8")).toBeTruthy();
  });

  it("stacks series, writes the total and names the series in a legend", () => {
    const data = chart({
      type: "stacked_bars",
      categories: ["HQ"],
      series: [
        { name: "Sales", values: [30] },
        { name: "Service", values: [10] },
      ],
    });
    const { container } = render(<StackedBars name="Offices" chart={data} />);
    expect(screen.getByText("40", { selector: "text" })).toBeTruthy();
    expect(screen.getByText("30", { selector: "text" })).toBeTruthy();
    expect(container.querySelectorAll(".ov-legend li")).toHaveLength(2);
    expect(screen.getByRole("img").getAttribute("aria-label")).toContain("Sales 30, Service 10");
  });

  it("pairs two series per category with money labelled in the currency", () => {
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
    render(<PairedBars name="Budget and spend" chart={data} />);
    expect(screen.getByText("BDT 1,000", { selector: "text" })).toBeTruthy();
    expect(screen.getByText("BDT 700", { selector: "text" })).toBeTruthy();
    expect(screen.getByRole("img").getAttribute("aria-label")).toContain("BDT 700.00");
  });

  it("draws columns and shortens large values", () => {
    const data = chart({
      type: "columns",
      unit: "money",
      currency: "BDT",
      categories: ["Sales", "Service"],
      series: [{ name: "Gross pay", values: [387500, 120000] }],
    });
    render(<ColumnsChart name="Payroll" chart={data} />);
    expect(screen.getByText("BDT 387.5K", { selector: "text" })).toBeTruthy();
    expect(screen.getByText("Sales", { selector: "text" })).toBeTruthy();
  });

  it("draws a line, leaves gaps for missing months and writes the last value", () => {
    const data = chart({
      type: "line",
      unit: "percent",
      categories: ["Jan", "Feb", "Mar", "Apr"],
      series: [{ name: "Rate", values: [90, null, 94, 96.5] }],
    });
    const { container } = render(<LineChart name="Attendance rate" chart={data} />);
    expect(container.querySelectorAll("polyline")).toHaveLength(2);
    expect(screen.getAllByText("96.5%", { selector: "text" }).length).toBeGreaterThan(0);
    expect(screen.getByText("Jan", { selector: "text" })).toBeTruthy();
    expect(screen.getByText("Apr", { selector: "text" })).toBeTruthy();
  });

  it("says so plainly when there is no data", () => {
    const data = chart({ categories: ["A"], series: [{ name: "x", values: [0] }] });
    expect(hasData(data)).toBe(false);
    for (const type of ["bars", "stacked_bars", "columns", "line", "paired_bars"] as const) {
      const { unmount } = render(<OverviewChartView name="Empty" chart={{ ...data, type }} />);
      expect(screen.getByText("No figures for this period.")).toBeTruthy();
      expect(screen.queryByRole("img")).toBeNull();
      unmount();
    }
    render(<Bars name="Nothing" chart={chart({})} />);
    expect(screen.getAllByText("No figures for this period.").length).toBeGreaterThan(0);
  });

  it("gives the sparkline a spoken summary and a table, and hides it without history", () => {
    const values = ["10", "12", null, "15", "14", "16", "18", "17", "19", "20", "22", "25"];
    render(<Sparkline name="Headcount" values={values} unit="count" />);
    expect(screen.getByRole("img").getAttribute("aria-label")).toBe(
      "Headcount, last 12 months: from 10 to 25, lowest 10, highest 25.",
    );
    const table = screen.getByRole("table", { name: "Headcount, data table" });
    expect(within(table).getByText("Latest month")).toBeTruthy();
    expect(within(table).getByText("No figure")).toBeTruthy();
  });

  it("renders nothing for a sparkline with no history", () => {
    const { container } = render(<Sparkline name="x" values={null} unit="count" />);
    expect(container.firstChild).toBeNull();
  });
});

describe("the wording of numbers", () => {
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

  it("writes +3 (+2.1%) with a marker and a verdict in words", () => {
    const up = changeOf(card({ change: "3", change_percent: "2.1" }), "month");
    expect(up.text).toBe("+3 (+2.1%) vs last month");
    expect(up.direction).toBe("up");
    expect(up.tone).toBe("good");
    expect(up.aria).toBe("Up 3 (2.1%) vs last month, better");
  });

  it("judges by what is good for the figure, not by the sign", () => {
    const worse = changeOf(card({ good: "down", change: "2", change_percent: "5" }), "quarter");
    expect(worse.tone).toBe("bad");
    expect(worse.aria).toContain("worse");
    const better = changeOf(card({ good: "down", change: "-2", change_percent: "-5" }), "year");
    expect(better.text).toBe("−2 (−5%) vs last year");
    expect(better.tone).toBe("good");
    expect(changeOf(card({ good: "none" }), "custom").tone).toBe("neutral");
  });

  it("handles no change, no comparison and points of a percentage", () => {
    expect(changeOf(card({ change: "0" }), "month").text).toBe("No change vs last month");
    expect(changeOf(card({ change: null }), "month").direction).toBe("none");
    const pts = changeOf(card({ unit: "percent", change: "1.2", change_percent: "4" }), "month");
    expect(pts.text).toBe("+1.2 pts vs last month");
  });

  it("shortens and keeps paths inside the app", () => {
    expect(shortValue(12400, "count")).toBe("12.4K");
    expect(shortValue(950, "count")).toBe("950");
    expect(shortValue(28.6, "percent")).toBe("28.6%");
    expect(safePath("/reports/employees?x=1")).toBe("/reports/employees?x=1");
    expect(safePath("https://evil.example")).toBe("/reports");
    expect(safePath("//evil.example")).toBe("/reports");
  });

  it("labels departments with their parents", () => {
    const options = pathOptions([
      { id: "a", name: "Sales", parent_id: null },
      { id: "b", name: "Service", parent_id: "a" },
    ]);
    expect(options.map((o) => o.label)).toEqual(["Sales", "Sales / Service"]);
  });
});

// --- the page -------------------------------------------------------------------------------

const me = (permissions: string[]): Me => ({
  ...ADMIN,
  user: { ...ADMIN.user, display_name: "Chairman" },
  employee: { id: "e1", employee_code: "E1", full_name: "Chairman", job_title: "Chairman" },
  permissions: Object.fromEntries(permissions.map((p) => [p, ["organization"]])),
  modules: [
    { key: "organization", features: ["organization.departments"] },
    { key: "people", features: ["people.directory"] },
    { key: "accounts", features: [] },
    { key: "notifications", features: ["notifications.in-app", "notifications.push"] },
    { key: "approvals", features: [] },
  ],
});

const BRANCH = "11111111-1111-4111-8111-111111111111";
const DEPT = "22222222-2222-4222-8222-222222222222";

const overviewBody = (over: Partial<CompanyOverview> = {}): CompanyOverview => ({
  period: { key: "month", label: "This month", from: "2031-03-01", to: "2031-03-31" },
  previous_period: { from: "2031-02-01", to: "2031-02-28" },
  filters_applied: { branch: null, department: null },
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

/** Answers the overview and remembers the query of each request. */
function overviewServer(body: CompanyOverview | ((url: URL) => CompanyOverview)) {
  const asked: URLSearchParams[] = [];
  server.use(
    http.get("*/api/v1/reports/overview", ({ request }) => {
      const url = new URL(request.url);
      asked.push(url.searchParams);
      return HttpResponse.json(typeof body === "function" ? body(url) : body);
    }),
  );
  return asked;
}

describe("the Company overview page", () => {
  it("opens on the overview with cards, change, links and sections by group", async () => {
    server.use(meHandler(me(["people.report.view", "payroll.cost.view"])), ...background());
    overviewServer(overviewBody());
    renderApp("/reports");
    const headcount = await screen.findByTestId("ov-card-headcount");
    expect(headcount.querySelector(".ov-card-value")?.textContent).toBe("34");
    expect(within(headcount).getByText("+3 (+9.7%) vs last month")).toBeTruthy();
    expect(
      within(headcount)
        .getByRole("link", { name: /Headcount: 34/ })
        .getAttribute("href"),
    ).toBe("/reports/employees?from=2031-03-01&to=2031-03-31");
    expect(within(headcount).getByRole("img", { name: /last 12 months/ })).toBeTruthy();
    const pay = screen.getByTestId("ov-card-payroll_cost");
    expect(within(pay).getByText("BDT 387.5K")).toBeTruthy();
    expect(within(pay).getByText("No earlier figure to compare")).toBeTruthy();
    expect(
      screen.getByRole("tab", { name: "Company overview" }).getAttribute("aria-selected"),
    ).toBe("true");
    expect(screen.getByRole("heading", { level: 2, name: "People" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "Time" })).toBeTruthy();
    expect(screen.queryByRole("heading", { level: 2, name: "Sales" })).toBeNull();
    const section = screen.getByTestId("ov-section-people-headcount");
    expect(within(section).getByText(/mostly in Sales/)).toBeTruthy();
    expect(
      within(section).getByRole("img", { name: /People by office and department/ }),
    ).toBeTruthy();
    expect(
      within(section).getByRole("link", {
        name: "See the full report: People by office and department",
      }),
    ).toBeTruthy();
  });

  it("says plainly when a section has no data", async () => {
    server.use(meHandler(me(["people.report.view"])), ...background());
    overviewServer(overviewBody());
    renderApp("/reports");
    const section = await screen.findByTestId("ov-section-time-attendance");
    expect(within(section).getByText("No figures for this period.")).toBeTruthy();
    expect(within(section).getByText("Nothing recorded.")).toBeTruthy();
  });

  it("shows only what the response holds: no sections, no cards", async () => {
    server.use(meHandler(me(["people.report.view"])), ...background());
    overviewServer(overviewBody({ sections: [] }));
    renderApp("/reports");
    await screen.findByTestId("ov-card-headcount");
    expect(screen.queryByTestId("ov-section-people-headcount")).toBeNull();
    expect(screen.queryByRole("heading", { level: 2, name: "People" })).toBeNull();
  });

  it("shows an empty state when nothing comes back", async () => {
    server.use(meHandler(me(["people.report.view"])), ...background());
    overviewServer(overviewBody({ cards: [], sections: [] }));
    renderApp("/reports");
    expect(await screen.findByText("Nothing to show yet")).toBeTruthy();
  });

  it("warns when part of the overview could not be loaded", async () => {
    server.use(meHandler(me(["people.report.view"])), ...background());
    overviewServer(overviewBody({ unavailable: ["sales"] }));
    renderApp("/reports");
    expect(await screen.findByText(/Some figures could not be loaded/)).toBeTruthy();
  });

  it("sends the period, and the link keeps what the server put in it", async () => {
    server.use(meHandler(me(["people.report.view"])), ...background());
    const asked = overviewServer((url) =>
      overviewBody({
        period: {
          key: (url.searchParams.get("period") ?? "month") as never,
          label: "This quarter",
          from: "2031-01-01",
          to: "2031-03-31",
        },
      }),
    );
    renderApp("/reports");
    await screen.findByTestId("ov-card-headcount");
    expect(asked[0]?.get("period")).toBe("month");
    fireEvent.click(screen.getByRole("radio", { name: "This quarter" }));
    await waitFor(() => expect(asked.at(-1)?.get("period")).toBe("quarter"));
    expect((await screen.findAllByText(/vs last quarter/)).length).toBeGreaterThan(0);
  });

  it("asks for a custom range only when both dates are valid", async () => {
    server.use(meHandler(me(["people.report.view"])), ...background());
    const asked = overviewServer(overviewBody());
    renderApp("/reports");
    await screen.findByTestId("ov-card-headcount");
    fireEvent.click(screen.getByRole("radio", { name: "Custom" }));
    expect(await screen.findByText("Choose both dates to see this period.")).toBeTruthy();
    const before = asked.length;
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2031-02-10" } });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2031-02-01" } });
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(asked.length).toBe(before);
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2031-02-20" } });
    await waitFor(() => expect(asked.at(-1)?.get("from")).toBe("2031-02-10"));
    expect(asked.at(-1)?.get("to")).toBe("2031-02-20");
    expect(asked.at(-1)?.get("period")).toBeNull();
  });

  it("offers only the offices and departments the response lists, and sends the choice", async () => {
    server.use(meHandler(me(["people.report.view"])), ...background());
    const asked = overviewServer(overviewBody());
    renderApp("/reports");
    await screen.findByTestId("ov-card-headcount");
    const office = screen.getByRole("combobox", { name: "Office" });
    fireEvent.focus(office);
    const names = (await screen.findAllByRole("option")).map((o) => o.textContent);
    expect(names).toEqual(["Dhaka Office", "China Head Office"]);
    fireEvent.click(screen.getByRole("option", { name: "Dhaka Office" }));
    await waitFor(() => expect(asked.at(-1)?.get("branch")).toBe(BRANCH));
    expect(asked.at(-1)?.get("department")).toBeNull();
  });

  it("starts from the filters in the address and clears them", async () => {
    server.use(meHandler(me(["people.report.view"])), ...background());
    const asked = overviewServer((url) =>
      overviewBody({
        filters_applied: {
          branch: url.searchParams.get("branch") ? { id: BRANCH, name: "Dhaka Office" } : null,
          department: null,
        },
      }),
    );
    renderApp(`/reports?branch=${BRANCH}&period=year`);
    await screen.findByTestId("ov-card-headcount");
    expect(asked[0]?.get("branch")).toBe(BRANCH);
    expect(asked[0]?.get("period")).toBe("year");
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    await waitFor(() => expect(asked.at(-1)?.get("branch")).toBeNull());
    expect(asked.at(-1)?.get("period")).toBe("month");
  });

  it("moves the report list to a second tab", async () => {
    server.use(
      meHandler(me(["people.report.view"])),
      ...background(),
      http.get("*/api/v1/reports", () =>
        HttpResponse.json({
          results: [
            {
              key: "people.employees",
              title: "Employees",
              description: "Headcount.",
              module: "people",
              module_name: "People",
              feature: "people.directory",
              permission: "people.report.view",
              path: "/reports/employees",
              filters: [],
              csv: true,
            },
          ],
        }),
      ),
    );
    overviewServer(overviewBody());
    renderApp("/reports");
    await screen.findByTestId("ov-card-headcount");
    fireEvent.click(screen.getByRole("tab", { name: "All reports" }));
    expect(await screen.findByRole("link", { name: "Open Employees" })).toBeTruthy();
  });

  it("falls back to the report list when the overview is not open", async () => {
    server.use(
      meHandler(me(["people.report.view"])),
      ...background(),
      http.get("*/api/v1/reports/overview", () =>
        HttpResponse.json(
          { error: { code: "PERMISSION_DENIED", message: "x", details: [], request_id: "r" } },
          { status: 403 },
        ),
      ),
      http.get("*/api/v1/reports", () => HttpResponse.json({ results: [] })),
    );
    renderApp("/reports");
    expect(await screen.findByText("No reports for you yet")).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "Company overview" })).toBeNull();
  });

  it("shows the Reports entry to a holder of the payroll totals right alone", async () => {
    server.use(meHandler(me(["payroll.cost.view"])), ...background());
    overviewServer(overviewBody());
    renderApp("/");
    expect(await screen.findByRole("link", { name: "Reports" })).toBeTruthy();
  });
});

describe("a time series of pairs", () => {
  it("is drawn as grouped columns with a legend, not twelve rows", () => {
    const months = Array.from({ length: 12 }, (_, i) => `M${i + 1}`);
    const data = chart({
      type: "paired_bars",
      unit: "money",
      currency: "BDT",
      categories: months,
      series: [
        { name: "Invoiced", values: months.map((_, i) => 1000 * (i + 1)) },
        { name: "Collected", values: months.map((_, i) => 500 * (i + 1)) },
      ],
    });
    const { container } = render(<OverviewChartView name="Sales by month" chart={data} />);
    expect(container.querySelector(".ov-columns")).not.toBeNull();
    expect(container.querySelectorAll(".ov-legend li")).toHaveLength(2);
  });
});
