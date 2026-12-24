/** People administration on Android: add employee (three steps), edit, transfer, deactivate and the
 * Access tab. The server is the fake in test-support; assertions read the requests it received. */
import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import { fireEvent, screen, waitFor, within } from "@testing-library/react-native";
import { renderRouter } from "expo-router/testing-library";

import { SessionManager } from "../src/session";
import {
  employeeBody,
  failure,
  installAdmin,
  person,
  type AdminFake,
} from "../test-support/adminServer";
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
const admin = {
  "people.employee.view": all,
  "people.employee.create": all,
  "people.employee.update": all,
  "people.employee.transfer": all,
  "people.employee.deactivate": all,
  "organization.branch.manage": all,
  "organization.department.manage": all,
  "accounts.user.view": all,
  "accounts.user.create": all,
  "accounts.user.assign_role": all,
  "accounts.user.reset_password": all,
  "accounts.user.activate": all,
};

const head = person("h1", "Hasan Head", "E00002", { job_title: "Head of Sales" });
const peer = person("p2", "Parveen Peer", "E00003", { job_title: "Analyst" });
const suggestion = (employee: object, reason: string) => ({ employee, reason });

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

async function choose(field: string, picker: string, option: string) {
  await fireEvent.press(await screen.findByTestId(field));
  await fireEvent.press(await screen.findByTestId(`${picker}-option-${option}`));
}

beforeEach(() => {
  profileRoles = [];
  server = new FakeServer();
  fake = installAdmin(server);
  store = memoryStorage();
  server.me = meBody({ modules, permissions: admin });
  server.departments = [
    {
      id: "d1",
      name: "Sales",
      code: "SAL",
      description: "",
      parent_id: null,
      head_id: "h1",
      is_active: true,
    },
    {
      id: "d2",
      name: "Finance",
      code: "FIN",
      description: "",
      parent_id: null,
      head_id: null,
      is_active: true,
    },
  ];
  server.branches = [
    {
      id: "b1",
      name: "Head Office",
      code: "HQ",
      city: "Dhaka",
      country: "BD",
      address: "",
      phone: "",
      head_id: null,
      is_active: true,
    },
    {
      id: "b2",
      name: "Chittagong",
      code: "CTG",
      city: "Chittagong",
      country: "BD",
      address: "",
      phone: "",
      head_id: null,
      is_active: true,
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
  fake.suggestions["d1|b2"] = {
    line: [suggestion(head, "branch_head"), suggestion(peer, "team_manager")],
    dotted_line: [suggestion(head, "department_head")],
    recommended: { manager_id: "h1", dotted_line_manager_id: "h1" },
  };
  fake.suggestions["d1|b1"] = {
    line: [suggestion(head, "department_head_here")],
    dotted_line: [suggestion(head, "department_head")],
    recommended: null,
  };
  fake.suggestions["d2|b2"] = {
    line: [suggestion(peer, "team_manager")],
    dotted_line: [],
    recommended: { manager_id: "p2", dotted_line_manager_id: null },
  };
});

async function openCreate() {
  await app();
  await signIn();
  await fireEvent.press(await screen.findByTestId("section-directory"));
  await fireEvent.press(await screen.findByTestId("add-employee"));
  await screen.findByTestId("employee-create");
}

async function fillPersonal() {
  await fireEvent.changeText(screen.getByTestId("first-name"), "Rafi");
  await fireEvent.changeText(screen.getByTestId("last-name"), "Khan");
  await fireEvent.changeText(screen.getByTestId("personal-email"), "rafi.home@example.invalid");
  await fireEvent.press(screen.getByTestId("personal-phone-code"));
  await fireEvent.press(await screen.findByTestId("personal-phone-picker-option-BD"));
  await fireEvent.changeText(screen.getByTestId("personal-phone"), "01712 345678");
}

describe("add employee", () => {
  it("shows the add button only with people.employee.create", async () => {
    server.me = meBody({ modules, permissions: { "people.employee.view": all } });
    await app();
    await signIn();
    await fireEvent.press(await screen.findByTestId("section-directory"));
    await screen.findByTestId("directory-search");
    expect(screen.queryByTestId("add-employee")).toBeNull();
  });

  it("collects the personal contact first, omits the automatic code and fills the reporting line", async () => {
    await openCreate();
    await fillPersonal();
    await fireEvent.press(screen.getByTestId("step-next"));

    // Step 2: the next code is previewed and not sent.
    expect(await screen.findByTestId("code-preview")).toHaveTextContent("E00061");
    expect(screen.getByTestId("step-label")).toHaveTextContent(/Job and placement/);
    await choose("branch-field", "picker-branch", "b2");
    await choose("department-field", "picker-department", "d1");
    // The recommended manager and dotted-line manager are filled in, with no choice by the user.
    await waitFor(() => expect(screen.getByLabelText(/^Reports to: Hasan Head/)).toBeTruthy());
    expect(screen.getByLabelText(/^Dotted-line manager: Hasan Head/)).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("work-email"), "rafi@example.invalid");
    await fireEvent.press(screen.getByTestId("step-next"));

    // Step 3: account on, default level "Employee", email from the work email.
    expect(await screen.findByTestId("access-email")).toHaveProp("value", "rafi@example.invalid");
    await fireEvent.press(screen.getByTestId("step-finish"));

    expect(await screen.findByTestId("employee-created")).toBeTruthy();
    const create = fake.calls("POST", /^\/api\/v1\/employees$/)[0]?.body as Record<string, unknown>;
    expect(create).toMatchObject({
      first_name: "Rafi",
      last_name: "Khan",
      personal_email: "rafi.home@example.invalid",
      personal_phone: "+8801712345678",
      work_email: "rafi@example.invalid",
      department_id: "d1",
      branch_id: "b2",
      manager_id: "h1",
      dotted_line_manager_id: "h1",
    });
    expect("employee_code" in create && create.employee_code !== undefined).toBe(false);
    expect(fake.calls("POST", /\/users$/)[0]?.body).toMatchObject({
      email: "rafi@example.invalid",
      employee_id: "new1",
    });
    expect(fake.calls("POST", /\/role-assignments$/)[0]?.body).toMatchObject({ role_id: "r-emp" });
    // The password is shown once.
    expect(screen.getByTestId("one-time-password-value")).toHaveTextContent("Tmp-pass-1");
  });

  it("sends a typed code when the user enters one", async () => {
    server.me = meBody({ modules, permissions: { ...admin, "accounts.user.create": undefined } });
    await openCreate();
    await fillPersonal();
    await fireEvent.press(screen.getByTestId("step-next"));
    await fireEvent.press(await screen.findByTestId("code-manual"));
    await fireEvent.changeText(screen.getByTestId("employee-code"), "X-9");
    await choose("branch-field", "picker-branch", "b1");
    await choose("department-field", "picker-department", "d2");
    // Two steps only: no account permission, so the second step finishes.
    expect(screen.getByTestId("step-label")).toHaveTextContent(/Step 2 of 2/);
    await fireEvent.press(screen.getByTestId("step-finish"));
    await screen.findByTestId("employee-created");
    expect(fake.calls("POST", /^\/api\/v1\/employees$/)[0]?.body).toMatchObject({
      employee_code: "X-9",
    });
    expect(fake.calls("POST", /\/users$/)).toHaveLength(0);
  });

  it("never overwrites a manager the user chose when the placement changes", async () => {
    await openCreate();
    await fillPersonal();
    await fireEvent.press(screen.getByTestId("step-next"));
    await choose("branch-field", "picker-branch", "b2");
    await choose("department-field", "picker-department", "d1");
    await waitFor(() => expect(screen.getByLabelText(/^Reports to: Hasan Head/)).toBeTruthy());
    // The user picks the other suggestion, then moves to Head Office, which recommends nobody.
    await choose("manager-field", "manager-field-picker", "p2");
    expect(screen.getByLabelText(/^Reports to: Parveen Peer/)).toBeTruthy();
    await choose("branch-field", "picker-branch", "b1");
    // The untouched dotted-line manager follows the new recommendation (none) ...
    await waitFor(() => expect(screen.getByLabelText(/^Dotted-line manager: None/)).toBeTruthy());
    // ... and the manager the user chose stays.
    expect(screen.getByLabelText(/^Reports to: Parveen Peer/)).toBeTruthy();
  });

  it("lists suggestions with their reason first", async () => {
    await openCreate();
    await fillPersonal();
    await fireEvent.press(screen.getByTestId("step-next"));
    await choose("branch-field", "picker-branch", "b2");
    await choose("department-field", "picker-department", "d1");
    await fireEvent.press(await screen.findByTestId("manager-field"));
    const row = await screen.findByTestId("manager-field-picker-option-h1");
    expect(within(row).getByText(/Head of the branch/)).toBeTruthy();
    expect(screen.getByText("Suggested")).toBeTruthy();
  });

  it("adds a job title, a branch and a department inline", async () => {
    await openCreate();
    await fillPersonal();
    await fireEvent.press(screen.getByTestId("step-next"));

    // A new job title is typed in the picker and offered as "Add ...".
    await fireEvent.press(await screen.findByTestId("job-title"));
    await fireEvent.changeText(
      screen.getByTestId("job-title-picker-search"),
      "Regional Sales Manager",
    );
    expect(screen.getByLabelText('Add "Regional Sales Manager" as a new job title')).toBeTruthy();
    await fireEvent.press(screen.getByTestId("job-title-picker-create"));
    expect(screen.getByLabelText(/^Job title: Regional Sales Manager/)).toBeTruthy();

    // A branch that does not exist yet.
    await fireEvent.press(screen.getByTestId("branch-field"));
    await fireEvent.changeText(screen.getByTestId("picker-branch-search"), "Sylhet");
    await fireEvent.press(screen.getByTestId("picker-branch-create"));
    expect(screen.getByTestId("quick-name")).toHaveProp("value", "Sylhet");
    await fireEvent.press(screen.getByTestId("quick-save"));
    await waitFor(() => expect(fake.calls("POST", /\/branches$/)).toHaveLength(1));
    expect(fake.calls("POST", /\/branches$/)[0]?.body).toMatchObject({ name: "Sylhet" });
    await waitFor(() =>
      expect(screen.getByLabelText(/^Branch: Sylhet|Branch: Choose/)).toBeTruthy(),
    );

    // A department needs a parent.
    await fireEvent.press(screen.getByTestId("department-field"));
    await fireEvent.changeText(screen.getByTestId("picker-department-search"), "Marketing");
    await fireEvent.press(screen.getByTestId("picker-department-create"));
    await fireEvent.press(screen.getByTestId("quick-save"));
    expect(await screen.findByText("Choose the parent department.")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("quick-parent"));
    await fireEvent.press(await screen.findByTestId("quick-parent-picker-option-d1"));
    await fireEvent.press(screen.getByTestId("quick-save"));
    await waitFor(() => expect(fake.calls("POST", /\/departments$/)).toHaveLength(1));
    expect(fake.calls("POST", /\/departments$/)[0]?.body).toMatchObject({
      name: "Marketing",
      parent_id: "d1",
    });
  });

  it("hides the inline add rows without the structure permissions", async () => {
    server.me = meBody({
      modules,
      permissions: {
        ...admin,
        "organization.branch.manage": undefined,
        "organization.department.manage": undefined,
      },
    });
    await openCreate();
    await fillPersonal();
    await fireEvent.press(screen.getByTestId("step-next"));
    await fireEvent.press(await screen.findByTestId("branch-field"));
    await fireEvent.changeText(screen.getByTestId("picker-branch-search"), "Sylhet");
    expect(screen.queryByTestId("picker-branch-create")).toBeNull();
  });

  it("returns to the step that holds the field the server rejected", async () => {
    await openCreate();
    await fillPersonal();
    await fireEvent.press(screen.getByTestId("step-next"));
    await choose("branch-field", "picker-branch", "b1");
    await choose("department-field", "picker-department", "d2");
    await fireEvent.press(screen.getByTestId("step-next"));
    fake.fail.set(
      "POST /api/v1/employees",
      failure(400, "VALIDATION_ERROR", "Invalid", [
        { field: "personal_email", code: "INVALID", message: "Enter a valid email address." },
      ]),
    );
    await fireEvent.press(await screen.findByTestId("step-finish"));
    expect(await screen.findByText("Enter a valid email address.")).toBeTruthy();
    expect(screen.getByTestId("step-label")).toHaveTextContent(/Personal/);
  });

  it("asks for the required fields before moving on", async () => {
    await openCreate();
    await fireEvent.press(screen.getByTestId("step-next"));
    expect(await screen.findByText("Enter a first name.")).toBeTruthy();
    // The server requires the first name only.
    expect(screen.queryByText("Enter a last name.")).toBeNull();
    expect(screen.getByTestId("step-label")).toHaveTextContent(/Step 1 of/);
    expect(fake.calls("POST", /employees/)).toHaveLength(0);
  });

  it("does not move on with a malformed email, then moves on once it is fixed", async () => {
    await openCreate();
    await fireEvent.changeText(screen.getByTestId("first-name"), "Rafi");
    await fireEvent.changeText(screen.getByTestId("personal-email"), "nobody");
    await fireEvent.press(screen.getByTestId("step-next"));
    expect(await screen.findByText("Enter a valid email address.")).toBeTruthy();
    expect(screen.getByTestId("step-label")).toHaveTextContent(/Step 1 of/);
    await fireEvent.changeText(screen.getByTestId("personal-email"), "rafi@example.invalid");
    expect(screen.queryByText("Enter a valid email address.")).toBeNull();
    await fireEvent.press(screen.getByTestId("step-next"));
    expect(await screen.findByTestId("code-preview")).toBeTruthy();
  });

  it("needs a branch and a department on step 2 and names both", async () => {
    await openCreate();
    await fireEvent.changeText(screen.getByTestId("first-name"), "Rafi");
    await fireEvent.press(screen.getByTestId("step-next"));
    await screen.findByTestId("code-preview");
    await fireEvent.press(screen.getByTestId("step-next"));
    expect(await screen.findByText("Choose a branch.")).toBeTruthy();
    expect(screen.getByText("Choose a department.")).toBeTruthy();
    expect(screen.getByTestId("step-label")).toHaveTextContent(/Step 2 of/);
  });

  it("limits the step list: forward only up to the first invalid step", async () => {
    await openCreate();
    // Step 1 is empty: pressing step 2 stays on step 1 and shows what is missing.
    await fireEvent.press(screen.getByTestId("step-dot-2"));
    expect(await screen.findByText("Enter a first name.")).toBeTruthy();
    expect(screen.getByTestId("step-label")).toHaveTextContent(/Step 1 of/);
    await fireEvent.changeText(screen.getByTestId("first-name"), "Rafi");
    await fireEvent.press(screen.getByTestId("step-dot-2"));
    expect(await screen.findByTestId("code-preview")).toBeTruthy();
    // Step 3 is not reachable while step 2 has no placement.
    await fireEvent.press(screen.getByTestId("step-dot-3"));
    expect(await screen.findByText("Choose a branch.")).toBeTruthy();
    expect(screen.getByTestId("step-label")).toHaveTextContent(/Step 2 of/);
  });
});

const detailPerms = { ...admin, "people.employee.view_personal": all };

let profileRoles: unknown[] = [];

async function openProfile(extra: Record<string, unknown> = {}) {
  server.me = meBody({ modules, permissions: detailPerms, roles: profileRoles });
  const body = employeeBody({
    personal_email: "ana.home@example.invalid",
    personal_phone: "+8801712345678",
    user_id: null,
    ...extra,
  });
  server.employeeDetails.e1 = body;
  server.routes.employees = (r) =>
    r.path.includes("manager=") ? [] : [body as Record<string, unknown>];
  await app();
  await signIn();
  await fireEvent.press(await screen.findByTestId("section-directory"));
  await fireEvent.press(await screen.findByTestId("employee-E00060"));
  await screen.findByTestId("employee-detail");
}

describe("employee profile actions", () => {
  it("edits the job and sends a new job title typed in the picker", async () => {
    await openProfile();
    await fireEvent.press(await screen.findByTestId("edit-job"));
    await fireEvent.press(await screen.findByTestId("job-title"));
    await fireEvent.changeText(
      screen.getByTestId("job-title-picker-search"),
      "Chief Sales Officer",
    );
    await fireEvent.press(screen.getByTestId("job-title-picker-create"));
    await fireEvent.press(screen.getByTestId("edit-save"));
    await screen.findByTestId("employee-detail");
    expect(fake.calls("PATCH", /\/employees\/e1$/)[0]?.body).toMatchObject({
      employee_code: "E00060",
      job_title: "Chief Sales Officer",
      joined_on: "2024-03-18",
    });
    expect(await screen.findByText("Employee saved")).toBeTruthy();
  });

  it("edits the personal contact only when the server returned it", async () => {
    await openProfile();
    await fireEvent.press(await screen.findByTestId("tab-contact"));
    expect(screen.getByTestId("personal-email")).toHaveTextContent(/ana\.home@example\.invalid/);
    expect(screen.getByTestId("personal-phone")).toHaveTextContent(/\+880 1712345678/);
    await fireEvent.press(screen.getByTestId("edit-personal"));
    await fireEvent.changeText(
      await screen.findByTestId("edit-personal-email"),
      "new.home@example.invalid",
    );
    await fireEvent.press(screen.getByTestId("edit-save"));
    await screen.findByTestId("employee-detail");
    expect(fake.calls("PATCH", /\/employees\/e1$/)[0]?.body).toMatchObject({
      first_name: "Ana",
      personal_email: "new.home@example.invalid",
      personal_phone: "+8801712345678",
    });
  });

  it("does not show or send personal fields the caller may not see", async () => {
    server.me = meBody({ modules, permissions: admin });
    server.employeeDetails.e1 = employeeBody();
    server.routes.employees = (r) => (r.path.includes("manager=") ? [] : [employeeBody()]);
    await app();
    await signIn();
    await fireEvent.press(await screen.findByTestId("section-directory"));
    await fireEvent.press(await screen.findByTestId("employee-E00060"));
    await fireEvent.press(await screen.findByTestId("tab-contact"));
    expect(screen.queryByTestId("personal-email")).toBeNull();
    await fireEvent.press(screen.getByTestId("edit-personal"));
    await screen.findByTestId("edit-first-name");
    expect(screen.queryByTestId("edit-personal-email")).toBeNull();
    await fireEvent.press(screen.getByTestId("edit-save"));
    await screen.findByTestId("employee-detail");
    const sent = fake.calls("PATCH", /\/employees\/e1$/)[0]?.body as Record<string, unknown>;
    expect(sent).not.toHaveProperty("personal_email");
    expect(sent).not.toHaveProperty("personal_phone");
  });

  it("hides the actions without the permissions", async () => {
    server.me = meBody({ modules, permissions: { "people.employee.view": all } });
    server.employeeDetails.e1 = employeeBody();
    server.routes.employees = (r) => (r.path.includes("manager=") ? [] : [employeeBody()]);
    await app();
    await signIn();
    await fireEvent.press(await screen.findByTestId("section-directory"));
    await fireEvent.press(await screen.findByTestId("employee-E00060"));
    await screen.findByTestId("employee-detail");
    expect(screen.queryByTestId("edit-job")).toBeNull();
    expect(screen.queryByTestId("transfer")).toBeNull();
    expect(screen.queryByTestId("deactivate-employee")).toBeNull();
    expect(screen.queryByTestId("tab-access")).toBeNull();
  });

  it("changes the reporting line with a dotted-line manager", async () => {
    await openProfile();
    await fireEvent.press(await screen.findByTestId("edit-reporting"));
    await fireEvent.press(await screen.findByTestId("dotted-field"));
    await fireEvent.press(await screen.findByTestId("dotted-field-picker-option-h1"));
    await fireEvent.press(screen.getByTestId("edit-save"));
    await screen.findByTestId("employee-detail");
    expect(fake.calls("PATCH", /\/employees\/e1$/)[0]?.body).toEqual({
      dotted_line_manager_id: "h1",
    });
    const asked = server.requests.find((r) => r.path.includes("manager-suggestions"));
    expect(asked?.path).toContain("employee=e1");
  });

  it("transfers to another department and saves the suggested manager", async () => {
    await openProfile({ branch: { id: "b2", name: "Chittagong" }, manager: null });
    await fireEvent.press(await screen.findByTestId("transfer"));
    await fireEvent.press(await screen.findByTestId("department-field"));
    await fireEvent.press(await screen.findByTestId("picker-department-option-d2"));
    await waitFor(() => expect(screen.getByLabelText(/^Reports to: Parveen Peer/)).toBeTruthy());
    await fireEvent.press(screen.getByTestId("edit-save"));
    await screen.findByTestId("employee-detail");
    expect(fake.calls("POST", /\/employees\/e1\/transfer$/)[0]?.body).toEqual({
      department_id: "d2",
    });
    expect(fake.calls("PATCH", /\/employees\/e1$/)[0]?.body).toEqual({ manager_id: "p2" });
    expect(await screen.findByText("Employee transferred")).toBeTruthy();
  });

  it("offers no edit, transfer or deactivate when the server says the person is out of reach", async () => {
    await openProfile({ can_update: false, can_transfer: false, can_deactivate: false });
    expect(screen.queryByTestId("edit-job")).toBeNull();
    expect(screen.queryByTestId("transfer")).toBeNull();
    expect(screen.queryByTestId("deactivate-employee")).toBeNull();
  });

  it("offers only the actions the server allows", async () => {
    await openProfile({ can_transfer: false, can_deactivate: false });
    expect(await screen.findByTestId("edit-job")).toBeTruthy();
    expect(screen.queryByTestId("transfer")).toBeNull();
    expect(screen.queryByTestId("deactivate-employee")).toBeNull();
  });

  it("deactivates with a leaving date, asking for a replacement manager when there are reports", async () => {
    await openProfile({ reports_count: 2 });
    await fireEvent.press(await screen.findByTestId("deactivate-employee"));
    // Reports exist: the replacement manager is asked for at once, and confirming needs one.
    await screen.findByTestId("replacement-field");
    expect(screen.getByTestId("confirm-deactivate-confirm")).toBeDisabled();
    fake.search = [person("r9", "Rina Replacement", "E00009")];
    await fireEvent.press(screen.getByTestId("replacement-field"));
    await fireEvent.changeText(
      await screen.findByTestId("replacement-field-picker-search"),
      "Rina",
    );
    await fireEvent.press(await screen.findByTestId("replacement-field-picker-option-r9"));
    await fireEvent.press(screen.getByTestId("left-on"));
    await fireEvent.press(await screen.findByTestId("left-on-today"));
    await fireEvent.press(screen.getByTestId("confirm-deactivate-confirm"));
    await waitFor(() => expect(fake.calls("POST", /\/deactivate$/)).toHaveLength(1));
    const body = fake.calls("POST", /\/employees\/e1\/deactivate$/)[0]?.body as Record<
      string,
      unknown
    >;
    expect(body.replacement_manager_id).toBe("r9");
    expect(body.left_on).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(await screen.findByText("Employee deactivated")).toBeTruthy();
  });

  it("asks for a replacement when the server says the person has reports", async () => {
    await openProfile();
    fake.fail.set(
      "POST /api/v1/employees/e1/deactivate",
      failure(409, "DEPENDENCY_VIOLATION", "The employee has direct reports."),
    );
    await fireEvent.press(await screen.findByTestId("deactivate-employee"));
    expect(screen.queryByTestId("replacement-field")).toBeNull();
    await fireEvent.press(screen.getByTestId("confirm-deactivate-confirm"));
    expect(await screen.findByTestId("replacement-field")).toBeTruthy();
    expect(screen.getByTestId("confirm-deactivate-error")).toHaveTextContent(
      "The employee has direct reports.",
    );
  });

  it("reactivates an inactive employee", async () => {
    await openProfile({ status: "inactive", left_on: "2026-12-01" });
    expect(screen.queryByTestId("edit-job")).toBeNull();
    await fireEvent.press(await screen.findByTestId("reactivate-employee"));
    await waitFor(() => expect(fake.calls("POST", /\/reactivate$/)).toHaveLength(1));
    expect(await screen.findByText("Employee reactivated")).toBeTruthy();
  });
});

describe("Access tab", () => {
  it("gives access to an employee without an account and shows the password once", async () => {
    await openProfile();
    await fireEvent.press(await screen.findByTestId("tab-access"));
    expect(await screen.findByTestId("cannot-sign-in")).toBeTruthy();
    expect(screen.getByTestId("access-email")).toHaveProp("value", "ana@example.invalid");
    // Not disabled: pressing it names what is missing (H3).
    await fireEvent.press(screen.getByTestId("give-access"));
    expect(await screen.findByTestId("give-access-missing")).toHaveTextContent(
      "Choose an access level.",
    );
    await fireEvent.press(screen.getByTestId("access-level-add"));
    await fireEvent.press(await screen.findByTestId("picker-level-option-r-hr"));
    await fireEvent.press(screen.getByTestId("give-access"));
    expect(await screen.findByTestId("one-time-password-value")).toHaveTextContent("Tmp-pass-1");
    expect(fake.calls("POST", /\/users$/)[0]?.body).toMatchObject({ employee_id: "e1" });
    expect(fake.calls("POST", /\/role-assignments$/)[0]?.body).toMatchObject({ role_id: "r-hr" });
    await fireEvent.press(screen.getByTestId("one-time-password-close"));
    expect(screen.queryByTestId("one-time-password")).toBeNull();
  });

  it("resets the password of an existing account and deactivates it", async () => {
    fake.users.u7 = {
      id: "u7",
      email: "ana@example.invalid",
      display_name: "Ana",
      is_active: true,
      must_change_password: false,
      employee: null,
      last_login_at: null,
      created_at: "2026-12-01T00:00:00Z",
    };
    fake.assignments = [
      {
        id: "a1",
        user_id: "u7",
        role: { id: "r-emp", name: "Employee", is_system: false },
        targets: [],
        created_at: "2026-12-01T00:00:00Z",
      },
    ];
    await openProfile({ user_id: "u7" });
    await fireEvent.press(await screen.findByTestId("tab-access"));
    expect(await screen.findByTestId("account-email")).toHaveTextContent(/ana@example\.invalid/);
    expect(await screen.findByTestId("assignment-Employee")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("reset-password"));
    await fireEvent.press(await screen.findByTestId("confirm-reset-confirm"));
    expect(await screen.findByTestId("one-time-password-value")).toHaveTextContent("Reset-pass-2");
    await fireEvent.press(screen.getByTestId("deactivate-account"));
    await fireEvent.press(await screen.findByTestId("confirm-deactivate-account-confirm"));
    await waitFor(() => expect(fake.calls("POST", /users\/u7\/deactivate$/)).toHaveLength(1));
    await fireEvent.press(screen.getByTestId("assignment-remove-Employee"));
    await waitFor(() => expect(fake.calls("DELETE", /role-assignments\/a1$/)).toHaveLength(1));
  });
});

describe("Access tab and the Owner level", () => {
  const ownerRole = {
    id: "r-owner",
    name: "Owner",
    description: "Everything, across the whole organization.",
    is_system: true,
    system_key: "owner",
    is_active: true,
    grants: [],
    active_holders: 1,
  };
  const ownerRef = { id: "r-owner", name: "Owner", is_system: true, system_key: "owner" };

  async function openAccess(meRoles: unknown[]) {
    fake.roles.push(ownerRole);
    fake.users.u7 = {
      id: "u7",
      email: "ana@example.invalid",
      display_name: "Ana",
      is_active: true,
      must_change_password: false,
      employee: null,
      last_login_at: null,
      created_at: "2026-12-01T00:00:00Z",
    };
    fake.assignments = [
      {
        id: "a-owner",
        user_id: "u7",
        role: ownerRef,
        targets: [],
        created_at: "2026-12-01T00:00:00Z",
      },
    ];
    profileRoles = meRoles;
    await openProfile({ user_id: "u7" });
    await fireEvent.press(await screen.findByTestId("tab-access"));
    await screen.findByTestId("assignment-Owner");
  }

  it("offers the Owner level only to an Owner and lets only an Owner remove it", async () => {
    await openAccess([]);
    expect(screen.getByText("Everything, across the whole organization.")).toBeTruthy();
    expect(screen.queryByTestId("assignment-remove-Owner")).toBeNull();
    expect(screen.queryByTestId("target-add-Owner")).toBeNull();
    await fireEvent.press(screen.getByTestId("assign-level"));
    expect(await screen.findByTestId("picker-assign-option-r-emp")).toBeTruthy();
    expect(screen.queryByTestId("picker-assign-option-r-owner")).toBeNull();
  });

  it("offers Add target on an ordinary level but not on a built-in one", async () => {
    await openAccess([ownerRef]);
    fake.assignments.push(
      {
        id: "a-admin",
        user_id: "u7",
        role: { id: "r-adm", name: "Administrator", is_system: true, system_key: "administrator" },
        targets: [],
        created_at: "2026-12-01T00:00:00Z",
      },
      {
        id: "a-plain",
        user_id: "u7",
        role: { id: "r-plain", name: "Helper", is_system: false, system_key: null },
        targets: [],
        created_at: "2026-12-01T00:00:00Z",
      },
    );
    await fireEvent.press(screen.getByTestId("tab-job"));
    await fireEvent.press(await screen.findByTestId("tab-access"));
    await screen.findByTestId("assignment-Helper");
    expect(screen.getByTestId("target-add-Helper")).toBeTruthy();
    expect(screen.queryByTestId("target-add-Administrator")).toBeNull();
  });

  it("shows the Owner level in the picker to an Owner", async () => {
    await openAccess([ownerRef]);
    expect(screen.getByTestId("assignment-remove-Owner")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("assign-level"));
    expect(await screen.findByTestId("picker-assign-option-r-owner")).toBeTruthy();
  });
});
