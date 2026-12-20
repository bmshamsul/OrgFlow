/** Home dashboard, org chart, department and branch pages, profile tabs and searchable pickers
 * (DESIGN.md revision 2). */
import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import { fireEvent, screen, waitFor, within } from "@testing-library/react-native";
import { renderRouter } from "expo-router/testing-library";

import { SessionManager } from "../src/session";
import { FakeServer, memoryStorage, meBody, type Recorded } from "../test-support/fakeServer";

jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));

let mockManager: SessionManager;
jest.mock("../src/defaultSession", () => ({ createSessionManager: () => mockManager }));

const BASE = "https://orgflow.example.org";
let server: FakeServer;
let store: ReturnType<typeof memoryStorage>;
const modules = [
  { key: "people", features: ["people.directory"] },
  { key: "organization", features: [] },
];
const VIEW = { "people.employee.view": ["organization"] };

type Person = Record<string, unknown>;
const person = (id: string, code: string, name: string, extra: Person = {}): Person => ({
  id,
  employee_code: code,
  full_name: name,
  first_name: name.split(" ")[0],
  last_name: name.split(" ")[1] ?? "",
  job_title: "",
  work_email: "",
  work_phone: "",
  status: "active",
  department: null,
  branch: null,
  manager: null,
  joined_on: null,
  left_on: null,
  reports_count: 0,
  ...extra,
});
const ref = (p: Person) => ({ id: p.id, employee_code: p.employee_code, full_name: p.full_name });

const dept = (
  id: string,
  name: string,
  parent: string | null,
  code: string,
  head: string | null = null,
) => ({
  id,
  name,
  code,
  description: "",
  parent_id: parent,
  head_id: head,
  is_active: true,
});

function app() {
  store.data.set("server", BASE);
  mockManager = new SessionManager({
    fetch: server.fetch as unknown as typeof fetch,
    storage: store.storage,
  });
  return renderRouter("./app", { initialUrl: "/" });
}

async function signIn() {
  await screen.findByTestId("sign-in");
  await fireEvent.changeText(screen.getByTestId("email"), "ana@example.invalid");
  await fireEvent.changeText(screen.getByTestId("password"), "right password");
  await fireEvent.press(screen.getByTestId("sign-in"));
}

const query = (r: Recorded) => new URLSearchParams(r.path.split("?")[1] ?? "");

beforeEach(() => {
  server = new FakeServer();
  store = memoryStorage();
});

describe("Home dashboard", () => {
  const summary = {
    active: 42,
    inactive: 3,
    joined_this_month: 4,
    left_last_90_days: 2,
    without_manager: 1,
    by_department: [
      { id: "d1", name: "Engineering", count: 12 },
      { id: "d2", name: "Sales", count: 9 },
      { id: "d3", name: "Support", count: 7 },
      { id: "d4", name: "Finance", count: 5 },
      { id: "d5", name: "Operations", count: 4 },
      { id: "d6", name: "Legal", count: 3 },
      { id: null, name: "", count: 2 },
    ],
    by_branch: [],
    hires_by_month: Array.from({ length: 12 }, (_, i) => ({
      month: `2026-${String(i + 1).padStart(2, "0")}`,
      count: i,
    })),
    leavers_by_month: [],
    anniversaries: [
      {
        employee: { id: "p9", employee_code: "E9", full_name: "Mina Das" },
        date: "2026-12-20",
        years: 3,
      },
    ],
  };

  it("shows the headline numbers, the top five departments with Others, hires and anniversaries", async () => {
    server.me = meBody({ modules, permissions: VIEW });
    server.summary = summary;
    await app();
    await signIn();
    const facts = await screen.findByTestId("home-facts");
    expect(within(facts).getByLabelText("Headcount: 42")).toBeTruthy();
    expect(within(facts).getByLabelText("New this month: 4")).toBeTruthy();
    expect(within(facts).getByLabelText("Left in 90 days: 2")).toBeTruthy();

    const chart = screen.getByTestId("chart-departments");
    expect(within(chart).getByLabelText("Engineering: 12")).toBeTruthy();
    expect(within(chart).getByLabelText("Operations: 4")).toBeTruthy();
    expect(within(chart).queryByLabelText("Legal: 3")).toBeNull();
    // Legal (3) and the unassigned people (2) are folded into Others.
    expect(within(chart).getByLabelText("Others: 5")).toBeTruthy();

    expect(
      screen.getByLabelText(/New hires per month, last 12 months\. Jan 0, Feb 1/),
    ).toBeTruthy();
    expect(screen.getByText("66 in the last 12 months")).toBeTruthy();
    const anniversary = screen.getByTestId("anniversary-E9");
    expect(anniversary).toHaveTextContent(/Mina Das/);
    expect(anniversary).toHaveTextContent(/3 years · 20 Dec/);
    expect(screen.getByTestId("shortcut-org-chart")).toBeTruthy();
  });

  it("opens the department page from a bar", async () => {
    server.me = meBody({ modules, permissions: VIEW });
    server.summary = summary;
    server.departments = [dept("d1", "Engineering", null, "ENG")];
    server.routes.employees = () => [];
    await app();
    await signIn();
    await fireEvent.press(await screen.findByTestId("bar-department-d1"));
    expect(await screen.findByTestId("department-page")).toBeTruthy();
  });

  it("shows no workforce numbers to people without people.employee.view", async () => {
    server.me = meBody({ modules });
    server.summary = summary;
    await app();
    await signIn();
    expect(await screen.findByTestId("home-you")).toBeTruthy();
    expect(screen.queryByTestId("home-facts")).toBeNull();
    expect(screen.queryByTestId("shortcut-org-chart")).toBeNull();
    expect(server.requests.some((r) => r.path === "/api/v1/employees/summary")).toBe(false);
  });

  it("says so when the numbers cannot be loaded", async () => {
    server.me = meBody({ modules, permissions: VIEW });
    server.summary = null; // the fake answers 403
    await app();
    await signIn();
    expect(await screen.findByTestId("summary-failed")).toBeTruthy();
  });
});

describe("Org chart", () => {
  const ceo = person("c", "E1", "Chloe Boss", { job_title: "CEO", reports_count: 2 });
  const vp = person("v", "E2", "Victor Lead", {
    job_title: "VP",
    manager: ref(ceo),
    reports_count: 1,
  });
  const cto = person("t", "E3", "Tara Tech", { job_title: "CTO", manager: ref(ceo) });
  const dev = person("d", "E4", "Dev Ops", { job_title: "Engineer", manager: ref(vp) });

  function chart() {
    server.me = meBody({
      modules,
      permissions: VIEW,
      employee: { id: "d", employee_code: "E4", full_name: "Dev Ops", job_title: "Engineer" },
    });
    server.routes.employees = (r) => {
      const manager = query(r).get("manager");
      if (manager === "top") return [ceo];
      if (manager === "c") return [vp, cto];
      if (manager === "v") return [dev];
      return [];
    };
    server.employeeDetails = { c: ceo, v: vp, t: cto, d: dev };
    server.summary = null;
  }

  it("starts at the top and loads reports when the chevron is pressed", async () => {
    chart();
    await app();
    await signIn();
    await fireEvent.press(await screen.findByTestId("shortcut-org-chart"));
    expect(await screen.findByTestId("org-chart")).toBeTruthy();
    const card = await screen.findByTestId("orgchart-E1");
    expect(card).toHaveTextContent(/Chloe Boss/);
    expect(card).toHaveTextContent(/CEO/);
    expect(card).toHaveTextContent(/2 reports/);
    expect(screen.queryByTestId("orgchart-E2")).toBeNull();

    await fireEvent.press(screen.getByTestId("orgchart-toggle-E1"));
    expect(await screen.findByTestId("orgchart-E2")).toBeTruthy();
    expect(screen.getByTestId("orgchart-E3")).toBeTruthy();
    expect(server.requests.some((r) => r.path.includes("manager=c"))).toBe(true);
    // A person without reports has no chevron.
    expect(screen.queryByTestId("orgchart-toggle-E3")).toBeNull();

    await fireEvent.press(screen.getByTestId("orgchart-toggle-E1"));
    expect(screen.queryByTestId("orgchart-E2")).toBeNull();
  });

  it("opens the profile from a card", async () => {
    chart();
    await app();
    await signIn();
    await fireEvent.press(await screen.findByTestId("shortcut-org-chart"));
    await fireEvent.press(await screen.findByTestId("orgchart-E1"));
    expect(await screen.findByTestId("employee-detail")).toBeTruthy();
  });

  it("expands the path to the signed-in person with Show my place", async () => {
    chart();
    await app();
    await signIn();
    await fireEvent.press(await screen.findByTestId("shortcut-org-chart"));
    await screen.findByTestId("orgchart-E1");
    await fireEvent.press(screen.getByTestId("org-chart-my-place"));
    expect(await screen.findByTestId("orgchart-E4")).toBeTruthy();
    expect(screen.getByTestId("orgchart-E2")).toBeTruthy();
    expect(screen.getByTestId("orgchart-E3")).toBeTruthy();
  });

  it("is also reachable from the Organization tab", async () => {
    chart();
    await app();
    await signIn();
    await fireEvent.press(await screen.findByTestId("section-structure"));
    await fireEvent.press(await screen.findByTestId("org-chart-link"));
    expect(await screen.findByTestId("orgchart-E1")).toBeTruthy();
  });
});

describe("Department and branch pages", () => {
  const head = person("h", "E5", "Hana Head", { job_title: "Director" });
  const member = person("m", "E6", "Mo Member", { job_title: "Engineer" });

  it("opens from the Organization tab and shows the head, sub-departments and people", async () => {
    server.me = meBody({ modules, permissions: VIEW });
    server.departments = [
      dept("c", "Company", null, "CO"),
      dept("e", "Engineering", "c", "ENG", "h"),
      dept("b", "Backend", "e", "BE"),
    ];
    server.employeeDetails = { h: head };
    server.routes.employees = (r) => {
      const q = query(r);
      return q.get("department") === "e" ? [head, member] : [];
    };
    await app();
    await signIn();
    await fireEvent.press(await screen.findByTestId("section-structure"));
    await fireEvent.press(await screen.findByTestId("department-ENG"));
    expect(await screen.findByTestId("department-page")).toBeTruthy();
    expect(await screen.findByTestId("department-head-E5")).toHaveTextContent(/Hana Head/);
    expect(screen.getByTestId("subdepartment-BE")).toBeTruthy();
    expect(await screen.findByTestId("department-person-E6")).toBeTruthy();
    expect(screen.getByText("People (2)")).toBeTruthy();
    const call = server.requests.find((r) => query(r).get("department") === "e");
    expect(query(call as Recorded).get("include_sub_departments")).toBe("true");

    // Not a dead end: the sub-department opens its own page.
    await fireEvent.press(screen.getByTestId("subdepartment-BE"));
    await waitFor(() => expect(screen.getAllByText("Backend").length).toBeGreaterThan(0));
  });

  it("shows a branch with its people and the country name", async () => {
    server.me = meBody({ modules, permissions: VIEW });
    server.branches = [
      {
        id: "hq",
        name: "Head Office",
        code: "HQ",
        city: "Dhaka",
        country: "BD",
        address: "1 Main Road",
        phone: "",
        is_active: true,
      },
    ];
    server.routes.employees = (r) => (query(r).get("branch") === "hq" ? [member] : []);
    await app();
    await signIn();
    await fireEvent.press(await screen.findByTestId("section-structure"));
    await fireEvent.press(screen.getByTestId("segment-branches"));
    await fireEvent.press(await screen.findByTestId("branch-HQ"));
    expect(await screen.findByTestId("branch-page")).toBeTruthy();
    expect(await screen.findByTestId("branch-person-E6")).toBeTruthy();
    expect(await screen.findByText(/Dhaka, Bangladesh/)).toBeTruthy();
  });

  it("explains that people are hidden when the caller cannot view the directory", async () => {
    server.me = meBody({ modules, permissions: { "audit.log.view": ["organization"] } });
    server.departments = [dept("e", "Engineering", null, "ENG")];
    await app();
    await signIn();
    await fireEvent.press(await screen.findByTestId("section-structure"));
    expect(screen.queryByTestId("org-chart-link")).toBeNull();
    await fireEvent.press(await screen.findByTestId("department-ENG"));
    expect(
      await screen.findByText("The people list is not available to your account."),
    ).toBeTruthy();
  });
});

describe("Employee profile tabs", () => {
  it("separates Job and Contact and links to the department page", async () => {
    server.me = meBody({ modules, permissions: VIEW });
    const pia = person("p1", "E7", "Pia Rao", {
      job_title: "Lead",
      work_email: "pia@example.invalid",
      work_phone: "+880 1700 000000",
      department: { id: "e", name: "Engineering" },
      joined_on: "2024-03-18",
      reports_count: 0,
    });
    server.employeeDetails = { p1: pia };
    server.departments = [dept("e", "Engineering", null, "ENG")];
    server.routes.employees = (r) => (r.path.includes("manager=") ? [] : [pia]);
    await app();
    await signIn();
    await fireEvent.press(await screen.findByTestId("section-directory"));
    await fireEvent.press(await screen.findByTestId("employee-E7"));
    expect(await screen.findByText("Employee code")).toBeTruthy();
    expect(screen.getByText("18 Mar 2024")).toBeTruthy();
    expect(screen.queryByTestId("contact-email")).toBeNull();

    await fireEvent.press(screen.getByTestId("tab-contact"));
    expect(screen.getByTestId("contact-email")).toHaveTextContent(/pia@example.invalid/);
    expect(screen.queryByText("Employee code")).toBeNull();

    await fireEvent.press(screen.getByTestId("tab-job"));
    await fireEvent.press(screen.getByTestId("profile-department"));
    expect(await screen.findByTestId("department-page")).toBeTruthy();
  });
});

describe("People filters and the searchable picker", () => {
  const departments = [
    "Accounts",
    "Administration",
    "Design",
    "Engineering",
    "Finance",
    "Legal",
    "Marketing",
    "Operations",
    "Sales",
  ].map((name, i) => dept(`d${i}`, name, null, name.slice(0, 3).toUpperCase()));

  it("filters the choices as you type and applies the chosen department", async () => {
    server.me = meBody({ modules, permissions: VIEW });
    server.departments = departments;
    server.branches = [
      {
        id: "hq",
        name: "Head Office",
        code: "HQ",
        city: "",
        country: "",
        address: "",
        phone: "",
        is_active: true,
      },
    ];
    server.routes.employees = () => [person("p1", "E1", "Ana One")];
    await app();
    await signIn();
    await fireEvent.press(await screen.findByTestId("section-directory"));
    await screen.findByTestId("employee-E1");

    await fireEvent.press(screen.getByTestId("filter-department"));
    const search = await screen.findByTestId("picker-department-search");
    expect(screen.getByTestId("picker-department-option-clear")).toBeTruthy();
    expect(screen.getByTestId("picker-department-option-d0")).toBeTruthy();
    await fireEvent.changeText(search, "eng");
    expect(screen.getByTestId("picker-department-option-d3")).toBeTruthy();
    expect(screen.queryByTestId("picker-department-option-d0")).toBeNull();
    await fireEvent.changeText(search, "zzz");
    expect(screen.getByTestId("picker-department-empty")).toBeTruthy();
    await fireEvent.changeText(search, "eng");

    await fireEvent.press(screen.getByTestId("picker-department-option-d3"));
    await waitFor(() =>
      expect(
        server.requests.some(
          (r) =>
            query(r).get("department") === "d3" &&
            query(r).get("include_sub_departments") === "true",
        ),
      ).toBe(true),
    );
    // The chip now reads the department's name, and a clear action appears.
    expect(screen.getByTestId("filter-department")).toHaveTextContent("Engineering");
    expect(screen.queryByTestId("picker-department")).toBeNull();

    await fireEvent.press(screen.getByTestId("filter-clear"));
    expect(screen.getByTestId("filter-department")).toHaveTextContent("Department");
  });

  it("offers a short list without a search field and filters by branch", async () => {
    server.me = meBody({ modules, permissions: VIEW });
    server.departments = departments;
    server.branches = [
      {
        id: "hq",
        name: "Head Office",
        code: "HQ",
        city: "",
        country: "",
        address: "",
        phone: "",
        is_active: true,
      },
    ];
    server.routes.employees = () => [person("p1", "E1", "Ana One")];
    await app();
    await signIn();
    await fireEvent.press(await screen.findByTestId("section-directory"));
    await screen.findByTestId("employee-E1");
    await fireEvent.press(screen.getByTestId("filter-branch"));
    expect(await screen.findByTestId("picker-branch-option-hq")).toBeTruthy();
    expect(screen.queryByTestId("picker-branch-search")).toBeNull();
    await fireEvent.press(screen.getByTestId("picker-branch-option-hq"));
    await waitFor(() =>
      expect(server.requests.some((r) => query(r).get("branch") === "hq")).toBe(true),
    );
  });
});
