/** Redesign slice 1 on Android: the personal panel and My to-dos on Home, the profile header. */
import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import { router } from "expo-router";
import { renderRouter } from "expo-router/testing-library";
import { AppState } from "react-native";

import { SessionManager } from "../src/session";
import { installAdmin } from "../test-support/adminServer";
import { FakeServer, memoryStorage, meBody } from "../test-support/fakeServer";
import { ENABLED_MODULES, installLeave, type LeaveFake } from "../test-support/leaveServer";

jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));
let mockManager: SessionManager;
jest.mock("../src/defaultSession", () => ({ createSessionManager: () => mockManager }));

const BASE = "https://orgflow.example.org";
let server: FakeServer;
let fake: LeaveFake;
let store: ReturnType<typeof memoryStorage>;

const EMPLOYEE = {
  id: "e1",
  employee_code: "E00001",
  full_name: "Ana Silva",
  job_title: "Analyst",
};
const MANAGER = { id: "e9", employee_code: "E00009", full_name: "Mina Chowdhury" };
const DETAIL = {
  ...EMPLOYEE,
  first_name: "Ana",
  last_name: "Silva",
  work_email: "ana@example.test",
  work_phone: "",
  status: "active",
  department: { id: "d1", name: "Engineering", code: "ENG" },
  branch: { id: "b1", name: "Dhaka Office", code: "DHK" },
  manager: MANAGER,
  joined_on: null,
  left_on: null,
  reports_count: 0,
};
const VIEW = { "people.employee.view": ["own"] };

async function app(permissions: Record<string, string[]> = VIEW, modules = ENABLED_MODULES) {
  server.me = meBody({ modules, permissions, employee: EMPLOYEE });
  store.data.set("server", BASE);
  mockManager = new SessionManager({
    fetch: server.fetch as unknown as typeof fetch,
    storage: store.storage,
  });
  await renderRouter("./app", { initialUrl: "/" });
  await screen.findByTestId("sign-in");
  await fireEvent.changeText(screen.getByTestId("email"), "ana@example.invalid");
  await fireEvent.changeText(screen.getByTestId("password"), "right password");
  await fireEvent.press(screen.getByTestId("sign-in"));
  await screen.findByTestId("home");
}

beforeEach(() => {
  jest.spyOn(AppState, "addEventListener").mockReturnValue({ remove: () => undefined } as never);
  server = new FakeServer();
  installAdmin(server);
  fake = installLeave(server);
  store = memoryStorage();
  server.routes.employees = () => [];
  server.employeeDetails = { e1: DETAIL, e9: { ...DETAIL, ...MANAGER } };
});

describe("home personal panel and to-dos", () => {
  it("shows department, branch, reports to and the code", async () => {
    await app();
    expect(await screen.findByText("Engineering")).toBeTruthy();
    expect(screen.getByText("Dhaka Office")).toBeTruthy();
    expect(screen.getByText("Mina Chowdhury")).toBeTruthy();
    expect(screen.getAllByText("E00001").length).toBeGreaterThan(0);
  });

  it("says kindly when nothing is waiting", async () => {
    await app();
    expect(await screen.findByTestId("home-todos-empty")).toBeTruthy();
  });

  it("lists approvals waiting with a count that opens the inbox", async () => {
    fake.inbox = [
      {
        id: "ar1",
        subject_module: "leave",
        subject_type: "leave.application",
        title: "Leave request",
        summary: "",
        status: "pending",
        current_level: 1,
        created_at: "2026-12-10T08:00:00Z",
        decided_at: null,
        requested_by: { id: "u9", name: "Mina" },
      },
    ];
    await app();
    const row = await screen.findByTestId("todo-approvals");
    expect(row.props.accessibilityLabel).toBe("1: Approvals waiting for you");
    expect(screen.queryByTestId("home-todos-empty")).toBeNull();
  });

  it("opens the manager's profile from the panel", async () => {
    await app();
    await act(async () => {
      fireEvent.press(await screen.findByTestId("home-manager-E00009"));
    });
    await waitFor(() => expect(screen.getByTestId("employee-detail")).toBeTruthy());
  });
});

describe("profile header", () => {
  it("shows the code and a reports-to link", async () => {
    await app();
    await act(async () => {
      router.push({ pathname: "/employee/[id]", params: { id: "e1" } } as never);
    });
    expect((await screen.findByTestId("profile-code")).props.children).toContain("E00001");
    expect(await screen.findByTestId("profile-reports-to")).toBeTruthy();
  });
});
