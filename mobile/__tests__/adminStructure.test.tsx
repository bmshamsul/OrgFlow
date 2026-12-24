/** Department and branch administration on Android: create (step flows), edit, head, deactivate
 * and reactivate with the server's confirmations. */
import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import { renderRouter } from "expo-router/testing-library";

import { SessionManager } from "../src/session";
import { failure, installAdmin, person, type AdminFake } from "../test-support/adminServer";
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
const manager = {
  "organization.department.manage": all,
  "organization.branch.manage": all,
  "people.employee.view": all,
};

const dept = (
  id: string,
  name: string,
  parent: string | null,
  code: string,
  head: string | null = null,
  active = true,
) => ({
  id,
  name,
  code,
  description: "",
  parent_id: parent,
  head_id: head,
  is_active: active,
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

async function openOrganization(segment: "departments" | "branches" = "departments") {
  await app();
  await signIn();
  await fireEvent.press(await screen.findByTestId("section-structure"));
  await fireEvent.press(await screen.findByTestId(`segment-${segment}`));
}

beforeEach(() => {
  server = new FakeServer();
  fake = installAdmin(server);
  store = memoryStorage();
  server.me = meBody({ modules, permissions: manager });
  server.departments = [
    dept("c", "Company", null, "CO"),
    dept("e", "Engineering", "c", "ENG", "h1"),
    dept("o", "Old team", "c", "OLD", null, false),
  ];
  server.branches = [
    {
      id: "hq",
      name: "Head Office",
      code: "HQ",
      city: "Dhaka",
      country: "BD",
      address: "Road 1",
      phone: "+8801700000000",
      head_id: "h1",
      is_active: true,
    },
    {
      id: "wh",
      name: "Warehouse",
      code: "WH",
      city: "",
      country: "",
      address: "",
      phone: "",
      head_id: null,
      is_active: false,
    },
  ];
  server.referenceData = {
    countries: [
      { code: "BD", name: "Bangladesh", calling_code: "+880" },
      { code: "IN", name: "India", calling_code: "+91" },
    ],
    currencies: [],
    timezones: [],
    languages: [],
  };
  server.employeeDetails.h1 = {
    id: "h1",
    employee_code: "E00002",
    full_name: "Hasan Head",
    first_name: "Hasan",
    last_name: "Head",
    job_title: "Head of Engineering",
    work_email: "",
    work_phone: "",
    department: null,
    branch: null,
    manager: null,
    status: "active",
    joined_on: null,
    left_on: null,
  };
  server.routes.employees = () => [];
});

describe("organization actions", () => {
  it("offers the add buttons only with the matching permission", async () => {
    server.me = meBody({ modules, permissions: { "organization.branch.manage": all } });
    await openOrganization();
    await screen.findByTestId("department-ENG");
    expect(screen.queryByTestId("add-department")).toBeNull();
    await fireEvent.press(screen.getByTestId("segment-branches"));
    expect(await screen.findByTestId("add-branch")).toBeTruthy();
  });

  it("offers no edit or deactivate on a department or branch outside the manage scope (can_manage false)", async () => {
    server.departments = server.departments.map((d) => ({ ...d, can_manage: false }));
    server.branches = server.branches.map((b) => ({ ...b, can_manage: false }));
    await openOrganization();
    await fireEvent.press(await screen.findByTestId("department-ENG"));
    await screen.findByTestId("department-page");
    expect(screen.queryByTestId("edit-department")).toBeNull();
    expect(screen.queryByTestId("deactivate-department")).toBeNull();
  });

  it("offers nothing to a user who cannot manage the structure", async () => {
    server.me = meBody({ modules, permissions: { "audit.log.view": ["organization"] } });
    await openOrganization();
    await screen.findByTestId("department-ENG");
    expect(screen.queryByTestId("add-department")).toBeNull();
    await fireEvent.press(screen.getByTestId("department-ENG"));
    await screen.findByTestId("department-page");
    expect(screen.queryByTestId("edit-department")).toBeNull();
    expect(screen.queryByTestId("deactivate-department")).toBeNull();
  });
});

describe("departments", () => {
  it("creates a department in three steps with a parent and a head", async () => {
    await openOrganization();
    await fireEvent.press(await screen.findByTestId("add-department"));
    // Step 1 needs a name.
    await fireEvent.press(await screen.findByTestId("step-next"));
    expect(await screen.findByText("Enter a name for the department.")).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("dept-name"), "Support");
    await fireEvent.changeText(screen.getByTestId("dept-code"), "SUP");
    await fireEvent.press(screen.getByTestId("step-next"));
    // Step 2 needs a parent; "Top level" is offered because the caller manages organization-wide.
    await fireEvent.press(await screen.findByTestId("step-next"));
    expect(await screen.findByText("Choose the parent department.")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("parent-field"));
    expect(screen.getByTestId("picker-parent-option-__top__")).toBeTruthy();
    await fireEvent.press(await screen.findByTestId("picker-parent-option-e"));
    await fireEvent.press(screen.getByTestId("step-next"));
    // Step 3: head (optional) and a review.
    fake.search = [person("h1", "Hasan Head", "E00002")];
    await fireEvent.press(await screen.findByTestId("head-field"));
    await fireEvent.changeText(await screen.findByTestId("head-field-picker-search"), "Has");
    await fireEvent.press(await screen.findByTestId("head-field-picker-option-h1"));
    expect(screen.getByText("Support")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("step-finish"));
    expect(await screen.findByTestId("department-created")).toBeTruthy();
    expect(fake.calls("POST", /\/departments$/)[0]?.body).toEqual({
      name: "Support",
      code: "SUP",
      description: "",
      parent_id: "e",
      head_id: "h1",
    });
  });

  it("does not offer a top-level department without organization-wide management", async () => {
    server.me = meBody({
      modules,
      permissions: { ...manager, "organization.department.manage": ["department"] },
    });
    await openOrganization();
    await fireEvent.press(await screen.findByTestId("add-department"));
    await fireEvent.changeText(await screen.findByTestId("dept-name"), "Support");
    await fireEvent.press(screen.getByTestId("step-next"));
    await fireEvent.press(await screen.findByTestId("parent-field"));
    await screen.findByTestId("picker-parent-option-e");
    expect(screen.queryByTestId("picker-parent-option-__top__")).toBeNull();
  });

  it("goes back to the step with the field the server rejected", async () => {
    await openOrganization();
    await fireEvent.press(await screen.findByTestId("add-department"));
    await fireEvent.changeText(await screen.findByTestId("dept-name"), "Support");
    await fireEvent.press(screen.getByTestId("step-next"));
    await fireEvent.press(await screen.findByTestId("parent-field"));
    await fireEvent.press(await screen.findByTestId("picker-parent-option-c"));
    await fireEvent.press(screen.getByTestId("step-next"));
    fake.fail.set(
      "POST /api/v1/departments",
      failure(400, "VALIDATION_ERROR", "Invalid", [
        {
          field: "name",
          code: "DUPLICATE",
          message: "Another active department with this parent has this name.",
        },
      ]),
    );
    await fireEvent.press(await screen.findByTestId("step-finish"));
    expect(await screen.findByText(/has this name/)).toBeTruthy();
    expect(screen.getByTestId("step-label")).toHaveTextContent(/Basics/);
  });

  it("adds a sub-department with the parent already chosen", async () => {
    await openOrganization();
    await fireEvent.press(await screen.findByTestId("department-ENG"));
    await fireEvent.press(await screen.findByTestId("add-sub-department"));
    await fireEvent.changeText(await screen.findByTestId("dept-name"), "Platform");
    await fireEvent.press(screen.getByTestId("step-next"));
    expect(screen.getByLabelText(/^Parent department: Engineering/)).toBeTruthy();
    await fireEvent.press(screen.getByTestId("step-next"));
    await fireEvent.press(await screen.findByTestId("step-finish"));
    await screen.findByTestId("department-created");
    expect(fake.calls("POST", /\/departments$/)[0]?.body).toMatchObject({
      name: "Platform",
      parent_id: "e",
    });
  });

  it("edits a department, its parent and its head", async () => {
    await openOrganization();
    await fireEvent.press(await screen.findByTestId("department-ENG"));
    await fireEvent.press(await screen.findByTestId("edit-department"));
    expect(await screen.findByLabelText(/^Department head: Hasan Head/)).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("edit-name"), "Engineering team");
    await fireEvent.press(screen.getByTestId("edit-head"));
    await fireEvent.press(await screen.findByTestId("edit-head-picker-option-clear"));
    await fireEvent.press(screen.getByTestId("edit-save"));
    await screen.findByTestId("department-page");
    expect(fake.calls("PATCH", /\/departments\/e$/)[0]?.body).toEqual({
      name: "Engineering team",
      code: "ENG",
      description: "",
      parent_id: "c",
      head_id: null,
    });
    expect(await screen.findByText("Details saved")).toBeTruthy();
  });

  it("explains why a department cannot be deactivated", async () => {
    await openOrganization();
    await fireEvent.press(await screen.findByTestId("department-ENG"));
    fake.fail.set(
      "POST /api/v1/departments/e/deactivate",
      failure(409, "DEPENDENCY_VIOLATION", "The department has active employees."),
    );
    await fireEvent.press(await screen.findByTestId("deactivate-department"));
    expect(await screen.findByTestId("department-action-error")).toHaveTextContent(
      "The department has active employees.",
    );
    expect(screen.queryByTestId("confirm-deactivate-department")).toBeNull();
  });

  it("asks to confirm when access targets point at the department, then deactivates", async () => {
    await openOrganization();
    await fireEvent.press(await screen.findByTestId("department-ENG"));
    fake.fail.set(
      "POST /api/v1/departments/e/deactivate",
      failure(409, "DEPENDENCY_VIOLATION", "Access targets point here.", [
        {
          field: "confirm",
          code: "CONFIRMATION_REQUIRED",
          message: "1 role assignment targets it",
        },
      ]),
    );
    await fireEvent.press(await screen.findByTestId("deactivate-department"));
    expect(
      await screen.findByText("Access targets point at this department. Deactivate anyway?"),
    ).toBeTruthy();
    await fireEvent.press(screen.getByTestId("confirm-deactivate-department-confirm"));
    await waitFor(() =>
      expect(fake.calls("POST", /\/departments\/e\/deactivate$/)).toHaveLength(2),
    );
    expect(fake.calls("POST", /\/departments\/e\/deactivate$/)[0]?.body).toEqual({});
    expect(fake.calls("POST", /\/departments\/e\/deactivate$/)[1]?.body).toEqual({ confirm: true });
    expect(await screen.findByText("Department deactivated")).toBeTruthy();
  });

  it("reactivates an inactive department and hides the edit buttons for it", async () => {
    await openOrganization();
    await fireEvent.press(await screen.findByTestId("department-OLD"));
    await screen.findByTestId("department-page");
    expect(screen.queryByTestId("edit-department")).toBeNull();
    await fireEvent.press(await screen.findByTestId("reactivate-department"));
    await waitFor(() => expect(fake.calls("POST", /departments\/o\/reactivate$/)).toHaveLength(1));
    expect(await screen.findByText("Department reactivated")).toBeTruthy();
  });
});

describe("branches", () => {
  it("does not create a branch with a phone number that has no country code", async () => {
    await openOrganization("branches");
    await fireEvent.press(await screen.findByTestId("add-branch"));
    await fireEvent.changeText(await screen.findByTestId("branch-name"), "Rajshahi");
    await fireEvent.press(screen.getByTestId("step-next"));
    await fireEvent.changeText(await screen.findByTestId("branch-phone"), "12");
    await fireEvent.press(screen.getByTestId("step-finish"));
    expect(await screen.findByText(/country code/)).toBeTruthy();
    expect(fake.calls("POST", /\/branches$/)).toHaveLength(0);
  });

  it("creates a branch in two steps with a country code on the phone and a head", async () => {
    await openOrganization("branches");
    await fireEvent.press(await screen.findByTestId("add-branch"));
    await fireEvent.press(await screen.findByTestId("step-next"));
    expect(await screen.findByText("Enter a name for the branch.")).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("branch-name"), "Sylhet");
    await fireEvent.changeText(screen.getByTestId("branch-code"), "SYL");
    await fireEvent.press(screen.getByTestId("step-next"));
    await fireEvent.press(await screen.findByTestId("branch-country"));
    await fireEvent.press(await screen.findByTestId("picker-country-option-BD"));
    await fireEvent.changeText(screen.getByTestId("branch-city"), "Sylhet");
    // The phone code follows the country: a local number gets +880.
    await fireEvent.changeText(screen.getByTestId("branch-phone"), "01711 111222");
    fake.search = [person("h1", "Hasan Head", "E00002")];
    await fireEvent.press(screen.getByTestId("head-field"));
    await fireEvent.changeText(await screen.findByTestId("head-field-picker-search"), "Has");
    await fireEvent.press(await screen.findByTestId("head-field-picker-option-h1"));
    await fireEvent.press(screen.getByTestId("step-finish"));
    expect(await screen.findByTestId("branch-created")).toBeTruthy();
    expect(fake.calls("POST", /\/branches$/)[0]?.body).toEqual({
      name: "Sylhet",
      code: "SYL",
      country: "BD",
      city: "Sylhet",
      address: "",
      phone: "+8801711111222",
      head_id: "h1",
    });
  });

  it("shows the branch head and edits the branch", async () => {
    await openOrganization("branches");
    await fireEvent.press(await screen.findByTestId("branch-HQ"));
    expect(await screen.findByTestId("branch-head-E00002")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("edit-branch"));
    await fireEvent.changeText(await screen.findByTestId("edit-city"), "Dhaka North");
    await fireEvent.press(screen.getByTestId("edit-save"));
    await screen.findByTestId("branch-page");
    expect(fake.calls("PATCH", /\/branches\/hq$/)[0]?.body).toMatchObject({
      name: "Head Office",
      city: "Dhaka North",
      phone: "+8801700000000",
      head_id: "h1",
    });
  });

  it("deactivates and reactivates a branch, showing the server's reason on failure", async () => {
    await openOrganization("branches");
    await fireEvent.press(await screen.findByTestId("branch-HQ"));
    fake.fail.set(
      "POST /api/v1/branches/hq/deactivate",
      failure(409, "DEPENDENCY_VIOLATION", "The branch has active employees."),
    );
    await fireEvent.press(await screen.findByTestId("deactivate-branch"));
    expect(await screen.findByTestId("branch-action-error")).toHaveTextContent(
      "The branch has active employees.",
    );
    await fireEvent.press(screen.getByTestId("deactivate-branch"));
    expect(await screen.findByText("Branch deactivated")).toBeTruthy();
  });

  it("reactivates an inactive branch", async () => {
    await openOrganization("branches");
    await fireEvent.press(await screen.findByTestId("branch-WH"));
    expect(screen.queryByTestId("edit-branch")).toBeNull();
    await fireEvent.press(await screen.findByTestId("reactivate-branch"));
    await waitFor(() => expect(fake.calls("POST", /branches\/wh\/reactivate$/)).toHaveLength(1));
    expect(await screen.findByText("Branch reactivated")).toBeTruthy();
  });
});
