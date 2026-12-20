/** Read-only organization, departments, branches and reporting lines on Android (ORG-01, ORG-03,
 * ORG-04, ORG-06), and the email reset request (DR-18 a). */
import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import { fireEvent, screen } from "@testing-library/react-native";
import { Linking } from "react-native";
import { renderRouter } from "expo-router/testing-library";

import { departmentTree } from "../src/departmentTree";
import { SessionManager } from "../src/session";
import { FakeServer, SYSTEM_INFO, memoryStorage, meBody } from "../test-support/fakeServer";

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
const dept = (id: string, name: string, parent: string | null, code = id) => ({
  id,
  name,
  code,
  description: "",
  parent_id: parent,
  head_id: null,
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

beforeEach(() => {
  server = new FakeServer();
  store = memoryStorage();
});

describe("department tree", () => {
  it("orders parents before children with depth, and keeps orphans at the top", () => {
    const rows = [
      dept("b", "Backend", "e"),
      dept("e", "Engineering", "c"),
      dept("c", "Company", null),
      dept("o", "Orphan", "missing"),
    ];
    expect(departmentTree(rows).map((r) => [r.department.name, r.depth])).toEqual([
      ["Company", 0],
      ["Engineering", 1],
      ["Backend", 2],
      ["Orphan", 0],
    ]);
  });
});

describe("organization and structure screens", () => {
  it("shows departments and branches to a signed-in user whose rights reach beyond their own record", async () => {
    server.me = meBody({ modules, permissions: { "audit.log.view": ["organization"] } });
    server.departments = [dept("c", "Company", null, "CO"), dept("e", "Engineering", "c", "ENG")];
    server.branches = [
      { id: "h", name: "Head Office", code: "HQ", city: "Dhaka", is_active: true },
    ];
    await app();
    await signIn();
    await fireEvent.press(await screen.findByTestId("section-structure"));
    expect(await screen.findByTestId("department-ENG")).toBeTruthy();
    expect(screen.queryByTestId("section-organization")).toBeNull();
    await fireEvent.press(screen.getByTestId("segment-branches"));
    expect(await screen.findByTestId("branch-HQ")).toHaveTextContent(/Head Office/);
  });

  it("shows the organization profile only with organization.profile.view", async () => {
    server.me = meBody({
      modules,
      permissions: {
        "organization.profile.view": ["organization"],
        "audit.log.view": ["organization"],
      },
    });
    server.organization = {
      id: "o",
      name: "Example Ltd",
      legal_name: "Example Limited",
      email: "",
      phone: "",
      address: "",
      website: "",
      country: "BD",
      base_currency: "BDT",
      timezone: "Asia/Dhaka",
      language: "en",
      weekly_off_days: ["friday"],
      updated_at: "2026-12-12T00:00:00Z",
    };
    await app();
    await signIn();
    await fireEvent.press(await screen.findByTestId("section-structure"));
    await fireEvent.press(await screen.findByTestId("section-organization"));
    expect(await screen.findByText("Example Limited")).toBeTruthy();
    expect(screen.getByText("Asia/Dhaka")).toBeTruthy();
    // Fixed values read as names, not codes.
    expect(await screen.findByText("Bangladesh")).toBeTruthy();
    expect(screen.getByText("Bangladeshi Taka (BDT)")).toBeTruthy();
  });

  it("lists the direct reports the caller may see on an employee", async () => {
    server.me = meBody({ modules, permissions: { "people.employee.view": ["organization"] } });
    const person = (id: string, code: string, name: string) => ({
      id,
      employee_code: code,
      full_name: name,
      first_name: name,
      last_name: "",
      job_title: "",
      work_email: "",
      work_phone: "",
      status: "active",
      department: null,
      branch: null,
      manager: null,
      joined_on: null,
      left_on: null,
    });
    server.routes.employees = (r) =>
      r.path.includes("manager=boss")
        ? [person("r1", "E10", "Rafi")]
        : [person("boss", "E1", "Boss")];
    server.override = (r) =>
      r.path === "/api/v1/employees/boss"
        ? { status: 200, body: person("boss", "E1", "Boss") }
        : undefined;
    await app();
    await signIn();
    await fireEvent.press(await screen.findByTestId("section-directory"));
    await fireEvent.press(await screen.findByTestId("employee-E1"));
    expect(await screen.findByTestId("report-E10")).toHaveTextContent(/Rafi/);
  });
});

describe("Organization and Me tabs", () => {
  it("collapses and expands a department with sub-departments", async () => {
    server.me = meBody({ modules, permissions: { "audit.log.view": ["organization"] } });
    server.departments = [dept("c", "Company", null, "CO"), dept("e", "Engineering", "c", "ENG")];
    await app();
    await signIn();
    await fireEvent.press(await screen.findByTestId("section-structure"));
    expect(await screen.findByTestId("department-ENG")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("department-toggle-CO"));
    expect(screen.queryByTestId("department-ENG")).toBeNull();
    await fireEvent.press(screen.getByTestId("department-toggle-CO"));
    expect(screen.getByTestId("department-ENG")).toBeTruthy();
  });

  it("shows roles, the server address and versions on Me", async () => {
    server.me = meBody({ roles: [{ id: "r1", name: "Department Head", is_system: false }] });
    await app();
    await signIn();
    await fireEvent.press(await screen.findByTestId("section-profile"));
    expect(await screen.findByText("Department Head")).toBeTruthy();
    expect(screen.getByTestId("section-server")).toHaveTextContent(/orgflow\.example\.org/);
    expect(screen.getByTestId("section-server")).toHaveTextContent(/0\.1\.0/);
    expect(screen.getByTestId("sign-out-all")).toBeTruthy();
  });
});

describe("employee profile quick actions", () => {
  it("offers Email and Call only when the values exist, and opens them with the system", async () => {
    server.me = meBody({ modules, permissions: { "people.employee.view": ["organization"] } });
    const person = (email: string, phone: string) => ({
      id: "p1",
      employee_code: "E7",
      full_name: "Pia Rao",
      first_name: "Pia",
      last_name: "Rao",
      job_title: "Lead",
      work_email: email,
      work_phone: phone,
      status: "active",
      department: { id: "d", name: "Engineering" },
      branch: null,
      manager: null,
      joined_on: null,
      left_on: null,
    });
    server.routes.employees = (r) =>
      r.path.includes("manager=") ? [] : [person("pia@example.invalid", "")];
    server.override = (r) =>
      r.path === "/api/v1/employees/p1"
        ? { status: 200, body: person("pia@example.invalid", "") }
        : undefined;
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined as never);
    await app();
    await signIn();
    await fireEvent.press(await screen.findByTestId("section-directory"));
    await fireEvent.press(await screen.findByTestId("employee-E7"));
    await fireEvent.press(await screen.findByTestId("action-email"));
    expect(open).toHaveBeenCalledWith("mailto:pia@example.invalid");
    expect(screen.queryByTestId("action-call")).toBeNull();
    expect(screen.getByTestId("no-reports")).toBeTruthy();
    open.mockRestore();
  });
});

describe("password reset by email", () => {
  it("is offered only when the server has email, and never says whether the account exists", async () => {
    await app();
    await screen.findByTestId("sign-in");
    expect(screen.queryByTestId("forgot-password")).toBeNull();
  });

  it("sends the request and shows the neutral answer", async () => {
    server.info = { ...SYSTEM_INFO, auth_methods: ["session", "token", "password_reset_email"] };
    await app();
    await fireEvent.press(await screen.findByTestId("forgot-password"));
    expect(await screen.findByText("Enter your email address first.")).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("email"), "ana@example.invalid");
    await fireEvent.press(screen.getByTestId("forgot-password"));
    expect(await screen.findByTestId("reset-sent")).toBeTruthy();
    const sent = server.requests.filter((r) => r.path === "/api/v1/auth/password/reset-request");
    expect(sent).toHaveLength(1);
    expect(sent[0]?.body).toEqual({ email: "ana@example.invalid" });
  });
});
