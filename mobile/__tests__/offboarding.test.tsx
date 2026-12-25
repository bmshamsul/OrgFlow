/** Exits and final settlements on Android (delivery B): the Exit tab of a profile, the list and
 * review of settlements for approvers, and the employee's own statement. The server is a small fake
 * layered on the admin fake; assertions read the requests it received. */
import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import { router } from "expo-router";
import { renderRouter } from "expo-router/testing-library";
import { AppState } from "react-native";

import { routeForLink } from "../src/features";
import { hrAccess } from "../src/hr/access";
import { payrollAccess } from "../src/payroll/access";
import { SessionManager } from "../src/session";
import { installAdmin } from "../test-support/adminServer";
import { FakeServer, memoryStorage, meBody, type Recorded } from "../test-support/fakeServer";

jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));
jest.mock("expo-document-picker", () => ({ getDocumentAsync: jest.fn() }));
jest.mock("expo-sharing", () => ({
  isAvailableAsync: jest.fn(async () => true),
  shareAsync: jest.fn(async () => undefined),
}));

let mockManager: SessionManager;
jest.mock("../src/defaultSession", () => ({ createSessionManager: () => mockManager }));

const BASE = "https://orgflow.example.org";
const ALL = ["organization"];
const ORG = {
  name: "Example",
  timezone: "UTC",
  language: "en",
  base_currency: "BDT",
  weekly_off_days: [],
};
const MODULES = [
  { key: "people", features: ["people.directory"] },
  { key: "organization", features: [] },
  { key: "hr", features: ["hr.profiles", "hr.onboarding", "hr.exits"] },
  { key: "payroll", features: ["payroll.structures", "payroll.runs", "payroll.settlements"] },
];
const EMPLOYEE = {
  id: "e1",
  employee_code: "E00001",
  full_name: "Ana Silva",
  job_title: "Analyst",
};
const DETAIL = {
  id: "e5",
  employee_code: "E00005",
  first_name: "Ben",
  last_name: "Okoye",
  full_name: "Ben Okoye",
  status: "active",
  job_title: "Analyst",
  department: null,
  branch: null,
  manager: null,
  work_email: "",
  work_phone: "",
  joined_on: "2026-01-01",
};
const EXIT = {
  id: "x1",
  employee: { id: "e5", employee_code: "E00005", full_name: "Ben Okoye" },
  status: "planned",
  exit_type: { key: "resignation", name: "Resignation" },
  notice_given_on: "2031-02-01",
  last_working_day: "2031-03-31",
  rehire_eligible: true,
  deactivate_account: true,
  settlement_status: "submitted",
  can_see_private: false,
};
const SETTLEMENT = {
  id: "s1",
  employee: { id: "e5", employee_code: "E00005", full_name: "Ben Okoye" },
  status: "submitted",
  exit_type: { key: "resignation", name: "Resignation" },
  last_working_day: "2031-02-14",
  currency: "BDT",
  gross: "29166.67",
  deductions: "1866.67",
  net: "27300.00",
  paid_on: null,
  paid_method: "",
  paid_reference: "",
  decision_note: "",
  lines: [
    {
      code: "BASIC",
      name: "Basic salary",
      kind: "earning",
      amount: "18666.67",
      basis: "Basic 40,000.00 x 14/30 (14 days of 30 days, to 2031-02-14)",
    },
    {
      code: "NOTICE",
      name: "Notice shortfall",
      kind: "deduction",
      amount: "1866.67",
      basis: "Notice: 30 days required, 13 given, 17 short x 1,333.33",
    },
    {
      code: "PF_EMPLOYEE",
      name: "Provident fund (employee part)",
      kind: "info",
      amount: "4000.00",
      basis: "Contributions of the finalized runs (paid through the fund)",
    },
  ],
  warnings: [],
  can_approve: true,
  parties: { prepared_by: "Rina Pay", submitted_by: "Rina Pay", approved_by: "", paid_by: "" },
};

type Json = Record<string, unknown>;
let server: FakeServer;
let store: ReturnType<typeof memoryStorage>;
let exit: Json | null;
let settlement: Json;
let mine: Json | null;

const failure = (status: number) => ({
  status,
  body: { error: { code: "NOT_FOUND", message: "none", details: [], request_id: "r" } },
});
const calls = (method: string, pattern: RegExp): Recorded[] =>
  server.requests.filter((r) => r.method === method && pattern.test(r.path));

function install() {
  const previous = server.override;
  server.override = (r) => {
    const path = r.path.split("?")[0] ?? "";
    if (r.method === "GET" && path === "/api/v1/hr/employees/e5/exit")
      return { status: 200, body: exit ?? { id: null, status: "none", can_see_private: false } };
    if (r.method === "GET" && path === "/api/v1/hr/employees/e5/onboarding")
      return { status: 200, body: [] };
    if (r.method === "GET" && path === "/api/v1/payroll/settlements")
      return { status: 200, body: [settlement] };
    if (r.method === "GET" && path === "/api/v1/payroll/settlements/s1")
      return { status: 200, body: settlement };
    if (r.method === "POST" && path === "/api/v1/payroll/settlements/s1/approve") {
      settlement = { ...settlement, status: "approved", can_approve: false };
      return { status: 200, body: settlement };
    }
    if (r.method === "POST" && path === "/api/v1/payroll/settlements/s1/reject") {
      settlement = { ...settlement, status: "draft", can_approve: false };
      return { status: 200, body: settlement };
    }
    if (r.method === "GET" && path === "/api/v1/payroll/me/settlement")
      return mine ? { status: 200, body: mine } : failure(404);
    return previous?.(r);
  };
}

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

beforeEach(() => {
  jest.spyOn(AppState, "addEventListener").mockReturnValue({ remove: () => undefined } as never);
  server = new FakeServer();
  installAdmin(server);
  install();
  store = memoryStorage();
  server.routes.employees = () => [];
  server.employeeDetails.e5 = { ...DETAIL };
  exit = { ...EXIT };
  settlement = { ...SETTLEMENT };
  mine = null;
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe("access and links", () => {
  it("offers the settlement list to preparers and approvers only", () => {
    const of = (permissions: Record<string, string[]>) =>
      payrollAccess(meBody({ modules: MODULES, permissions }) as never);
    expect(of({ "payroll.settlement.manage": ALL }).settlements).toBe(true);
    expect(of({ "payroll.salary.approve": ALL }).settlements).toBe(true);
    expect(of({ "payroll.run.view": ALL }).settlements).toBe(false);
    const off = payrollAccess(
      meBody({
        modules: [{ key: "payroll", features: ["payroll.runs"] }],
        permissions: { "payroll.salary.approve": ALL },
      }) as never,
    );
    expect(off.settlements).toBe(false);
  });

  it("shows the Exit tab only to a holder of hr.exit.manage with the feature on", () => {
    const hr = (permissions: Record<string, string[]>, modules = MODULES) =>
      hrAccess(meBody({ modules, permissions }) as never);
    expect(hr({ "hr.exit.manage": ALL }).exits).toBe(true);
    expect(hr({ "hr.onboarding.view": ALL }).exits).toBe(false);
    expect(hr({ "hr.exit.manage": ALL }, [{ key: "hr", features: ["hr.profiles"] }]).exits).toBe(
      false,
    );
  });

  it("opens the settlement notifications", () => {
    expect(routeForLink("/payroll/my-settlement")).toBe("/payroll/my-settlement");
    expect(routeForLink("/payroll/settlements/s1")).toBe("/payroll/settlement/s1");
  });
});

describe("the Exit tab", () => {
  const profile = { "hr.exit.manage": ALL, "hr.onboarding.view": ALL, "people.employee.view": ALL };

  it("shows the dates, hides the private text and names the settlement status", async () => {
    asUser(profile);
    await app();
    await go("/employee/e5");
    await fireEvent.press(await screen.findByTestId("tab-exit"));
    expect(await screen.findByTestId("exit-details")).toBeTruthy();
    expect(screen.getByText("Resignation")).toBeTruthy();
    expect(screen.getByText("The reason and the interview notes are private.")).toBeTruthy();
    expect(screen.getByText("Waiting for approval")).toBeTruthy();
    expect(screen.queryByText("Moving abroad")).toBeNull();
  });

  it("shows the private reason when the server sends it", async () => {
    asUser({ ...profile, "hr.private.view": ALL });
    exit = { ...EXIT, can_see_private: true, reason: "Moving abroad", interview_notes: "Liked it" };
    await app();
    await go("/employee/e5");
    await fireEvent.press(await screen.findByTestId("tab-exit"));
    expect(await screen.findByText("Moving abroad")).toBeTruthy();
    expect(screen.getByText("Liked it")).toBeTruthy();
  });

  it("says no exit is recorded when the server has none", async () => {
    asUser(profile);
    exit = null;
    await app();
    await go("/employee/e5");
    await fireEvent.press(await screen.findByTestId("tab-exit"));
    expect(await screen.findByTestId("exit-empty")).toBeTruthy();
  });

  it("has no Exit tab without the permission", async () => {
    asUser({ "people.employee.view": ALL, "hr.onboarding.view": ALL });
    await app();
    await go("/employee/e5");
    await screen.findByTestId("tab-job");
    expect(screen.queryByTestId("tab-exit")).toBeNull();
  });
});

describe("final settlements", () => {
  it("lists settlements and lets an approver approve one", async () => {
    asUser({ "payroll.salary.approve": ALL, "people.employee.view": ALL });
    await app();
    await go("/payroll/settlements");
    await fireEvent.press(await screen.findByTestId("stl-s1"));
    expect(await screen.findByTestId("settlement-detail")).toBeTruthy();
    expect(await screen.findByText(/Basic 40,000.00 x 14\/30/)).toBeTruthy();
    expect(screen.getByText(/30 days required, 13 given, 17 short/)).toBeTruthy();
    expect(screen.getByText("Not part of the payment")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("stl-approve"));
    await waitFor(() => expect(calls("POST", /settlements\/s1\/approve$/)).toHaveLength(1));
  });

  it("sends a settlement back only with a reason", async () => {
    asUser({ "payroll.salary.approve": ALL, "people.employee.view": ALL });
    await app();
    await go("/payroll/settlement/s1");
    await fireEvent.press(await screen.findByTestId("stl-reject"));
    await fireEvent.changeText(screen.getByTestId("stl-reject-note"), "Check the notice");
    await fireEvent.press(screen.getByTestId("stl-reject-dialog-confirm"));
    await waitFor(() => expect(calls("POST", /settlements\/s1\/reject$/)).toHaveLength(1));
    expect((calls("POST", /reject$/)[0]?.body as Json).note).toBe("Check the notice");
  });

  it("offers no Approve when the server says the person may not approve", async () => {
    asUser({ "payroll.settlement.manage": ALL, "people.employee.view": ALL });
    settlement = { ...SETTLEMENT, can_approve: false };
    await app();
    await go("/payroll/settlement/s1");
    await screen.findByTestId("settlement-detail");
    expect(screen.queryByTestId("stl-approve")).toBeNull();
  });

  it("refuses the list without either right", async () => {
    asUser({ "payroll.run.view": ALL });
    await app();
    await go("/payroll/settlements");
    expect(await screen.findByTestId("not-allowed")).toBeTruthy();
  });

  it("shows an employee their own approved statement", async () => {
    asUser({});
    mine = { ...SETTLEMENT, status: "approved", can_approve: false };
    await app();
    await go("/payroll/my-settlement");
    expect(await screen.findByTestId("settlement-detail")).toBeTruthy();
    expect(screen.getByTestId("settlement-net").props.children).toContain("27,300.00");
    expect(screen.queryByTestId("stl-approve")).toBeNull();
  });

  it("says there is no statement when the server has none", async () => {
    asUser({});
    await app();
    await go("/payroll/my-settlement");
    expect(await screen.findByTestId("my-settlement-empty")).toBeTruthy();
  });
});
