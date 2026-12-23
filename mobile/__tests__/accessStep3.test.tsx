/** Access step 3 on Android: ready-made levels, copy a level, people with a level, everything a
 * person can do. */
import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import { fireEvent, screen, waitFor, within } from "@testing-library/react-native";
import { renderRouter } from "expo-router/testing-library";

import { SessionManager } from "../src/session";
import { installAdmin, type AdminFake } from "../test-support/adminServer";
import { FakeServer, memoryStorage, meBody } from "../test-support/fakeServer";

jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));

let mockManager: SessionManager;
jest.mock("../src/defaultSession", () => ({ createSessionManager: () => mockManager }));

const BASE = "https://orgflow.example.org";
let server: FakeServer;
let fake: AdminFake;
let store: ReturnType<typeof memoryStorage>;

const modules = [
  { key: "people", features: ["people.directory"] },
  { key: "organization", features: [] },
];
const all = ["organization"];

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

async function openArea(testID: string) {
  await app();
  await signIn();
  await fireEvent.press(await screen.findByTestId("section-profile"));
  await fireEvent.press(await screen.findByTestId(testID));
}

const role = (id: string, name: string, holders = 0) => ({
  id,
  name,
  description: `${name} description`,
  is_system: false,
  system_key: null,
  is_active: true,
  grants: [{ permission: "people.employee.view", scope: "reports" }],
  active_holders: holders,
});

beforeEach(() => {
  server = new FakeServer();
  fake = installAdmin(server);
  store = memoryStorage();
  server.me = meBody({
    modules,
    permissions: {
      "accounts.role.view": all,
      "accounts.role.manage": all,
      "accounts.user.view": all,
    },
  });
  server.routes.employees = () => [];
  server.departments = [];
  server.branches = [];
  fake.roles = [role("r-lm", "Line Manager", 2)];
  fake.permissions = [];
  fake.templates = [
    {
      key: "auditor",
      name: "Auditor",
      description: "Reads everything and changes nothing.",
      grants: [{ permission: "people.employee.view", scope: "organization" }],
      sensitive: false,
      exists: false,
    },
    {
      key: "payroll_officer",
      name: "Payroll Officer",
      description: "Runs payroll.",
      grants: [{ permission: "payroll.run.view", scope: "organization" }],
      sensitive: true,
      exists: false,
    },
  ];
});

describe("ready-made levels", () => {
  it("adds an Auditor from the template", async () => {
    await openArea("admin-roles");
    await fireEvent.press(await screen.findByTestId("add-ready-made"));
    expect(await screen.findByText("Payroll Officer")).toBeTruthy();
    await fireEvent.press(await screen.findByText("Auditor"));
    const name = await screen.findByTestId("template-name");
    expect(name.props.value).toBe("Auditor");
    await fireEvent.changeText(name, "Auditor DHK");
    await fireEvent.press(screen.getByTestId("confirm-template-confirm"));
    await waitFor(() => expect(fake.calls("POST", /\/roles\/from-template$/)).toHaveLength(1));
    expect(fake.calls("POST", /\/roles\/from-template$/)[0]?.body).toEqual({
      template: "auditor",
      name: "Auditor DHK",
    });
    await screen.findByTestId("role-name");
  });

  it("does not offer the ready-made levels to someone who cannot manage levels", async () => {
    server.me = meBody({ modules, permissions: { "accounts.role.view": all } });
    await openArea("admin-roles");
    await screen.findByTestId("role-Line Manager");
    expect(screen.queryByTestId("add-ready-made")).toBeNull();
  });
});

describe("copying a level and people with it", () => {
  it("copies a level with a name of the person's choice", async () => {
    fake.holders["r-lm"] = [];
    await openArea("admin-roles");
    await fireEvent.press(await screen.findByTestId("role-Line Manager"));
    await fireEvent.press(await screen.findByTestId("role-copy"));
    const name = await screen.findByTestId("copy-name");
    expect(name.props.value).toBe("Copy of Line Manager");
    await fireEvent.changeText(name, "Line Manager CTG");
    await fireEvent.press(screen.getByTestId("confirm-role-copy-confirm"));
    await waitFor(() => expect(fake.calls("POST", /\/roles\/r-lm\/copy$/)).toHaveLength(1));
    expect(fake.calls("POST", /\/roles\/r-lm\/copy$/)[0]?.body).toEqual({
      name: "Line Manager CTG",
    });
    await waitFor(() =>
      expect(screen.getByTestId("role-name").props.value).toBe("Line Manager CTG"),
    );
  });

  it("lists the people with the level, their limits and who gave it", async () => {
    fake.holders["r-lm"] = [
      {
        assignment_id: "a1",
        user_id: "u5",
        display_name: "Nadia Rahman",
        email: "nadia@example.invalid",
        is_active: true,
        employee: {
          id: "e5",
          employee_code: "E00005",
          full_name: "Nadia Rahman",
          branch: "Chittagong Sales Office",
          department: "Sales",
        },
        limits: [
          { kind: "branch", id: "b2", name: "Chittagong Sales Office", include_descendants: true },
        ],
        assigned_at: "2026-12-01T10:00:00Z",
        assigned_by: "Admin",
      },
      {
        assignment_id: "a2",
        user_id: "u6",
        display_name: "Hidden Person",
        email: "hidden@example.invalid",
        is_active: false,
        employee: null,
        limits: [],
        assigned_at: "2026-12-02T10:00:00Z",
        assigned_by: null,
      },
    ];
    await openArea("admin-roles");
    await fireEvent.press(await screen.findByTestId("role-Line Manager"));
    const row = await screen.findByTestId("holder-nadia@example.invalid");
    expect(within(row).getByText(/Limited to Chittagong Sales Office/)).toBeTruthy();
    expect(within(row).getByText(/E00005 · nadia@example.invalid/)).toBeTruthy();
    expect(within(row).getByText(/by Admin/)).toBeTruthy();
    const hidden = screen.getByTestId("holder-hidden@example.invalid");
    expect(within(hidden).getByText(/No limit set/)).toBeTruthy();
    expect(within(hidden).getByText(/Account is off/)).toBeTruthy();
  });

  it("says so when nobody holds the level", async () => {
    await openArea("admin-roles");
    await fireEvent.press(await screen.findByTestId("role-Line Manager"));
    expect(await screen.findByTestId("level-people-empty")).toBeTruthy();
  });
});

describe("everything a person can do", () => {
  it("groups the rights by area and names every source", async () => {
    fake.users.u9 = {
      id: "u9",
      email: "x@example.invalid",
      display_name: "Xavier",
      is_active: true,
      must_change_password: false,
      employee: null,
      last_login_at: null,
      created_at: "2026-01-02T00:00:00Z",
    };
    fake.overview.u9 = {
      user_id: "u9",
      permissions: [
        {
          code: "people.employee.view",
          label: "See employees",
          description: "See employee records.",
          module: "people",
          module_label: "People",
          sensitive: false,
          reach: "department",
          module_enabled: true,
          order: 1,
          sources: [
            {
              role_id: "r1",
              role_name: "Department Head",
              system_key: null,
              scope: "department",
              limits: [{ kind: "department", id: "d1", name: "Sales", include_descendants: true }],
            },
            {
              role_id: "r2",
              role_name: "Line Manager",
              system_key: null,
              scope: "reports",
              limits: [],
            },
          ],
        },
        {
          code: "payroll.run.view",
          label: "See payroll runs",
          description: "See payroll runs.",
          module: "payroll",
          module_label: "Payroll",
          sensitive: true,
          reach: "organization",
          module_enabled: false,
          order: 2,
          sources: [
            {
              role_id: "r3",
              role_name: "Payroll Officer",
              system_key: null,
              scope: "organization",
              limits: [],
            },
          ],
        },
      ],
      implicit: [
        { key: "approves_reports", text: "Approves requests of the people who report to them." },
      ],
    };
    fake.userRows = [fake.users.u9 as never];
    await openArea("admin-users");
    await fireEvent.press(await screen.findByTestId("user-x@example.invalid"));
    const view = await screen.findByTestId("access-people.employee.view");
    expect(
      within(view).getByText(
        "From: Department Head (department), limited to Sales; Line Manager (reports)",
      ),
    ).toBeTruthy();
    expect(screen.getByTestId("access-group-payroll")).toBeTruthy();
    expect(
      within(screen.getByTestId("access-payroll.run.view")).getByText(/module is switched off/),
    ).toBeTruthy();
    expect(screen.getByText("Approves requests of the people who report to them.")).toBeTruthy();
  });
});
