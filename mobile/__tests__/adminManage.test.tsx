/** The remaining administration areas on Android: organization settings, users, access levels,
 * modules, audit log and login history, all reached from the Administration section of Me. */
import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react-native";
import { router } from "expo-router";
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

/** Signs in, opens Me and then one administration area. */
async function openArea(testID: string) {
  await app();
  await signIn();
  await fireEvent.press(await screen.findByTestId("section-profile"));
  await fireEvent.press(await screen.findByTestId(testID));
}

const user = (id: string, email: string, name: string, extra: Record<string, unknown> = {}) => ({
  id,
  email,
  display_name: name,
  is_active: true,
  must_change_password: false,
  employee: null,
  last_login_at: "2026-12-13T08:00:00Z",
  created_at: "2026-01-02T00:00:00Z",
  ...extra,
});

beforeEach(() => {
  server = new FakeServer();
  fake = installAdmin(server);
  store = memoryStorage();
  server.me = meBody({ modules, permissions: {} });
  server.referenceData = {
    countries: [
      { code: "BD", name: "Bangladesh", calling_code: "+880" },
      { code: "IN", name: "India", calling_code: "+91" },
    ],
    currencies: [
      { code: "BDT", name: "Bangladeshi Taka" },
      { code: "USD", name: "US Dollar" },
    ],
    timezones: ["Asia/Dhaka", "Europe/London", "UTC"],
    languages: [
      { code: "en", name: "English" },
      { code: "bn", name: "Bangla" },
    ],
  };
  server.routes.employees = () => [];
  server.departments = [];
  server.branches = [];
});

describe("Administration section on Me", () => {
  it("lists only the areas the user may use", async () => {
    server.me = meBody({
      modules,
      permissions: { "accounts.user.view": all, "audit.log.view": all },
    });
    await app();
    await signIn();
    await fireEvent.press(await screen.findByTestId("section-profile"));
    await screen.findByTestId("section-administration");
    expect(screen.getByTestId("admin-users")).toBeTruthy();
    expect(screen.getByTestId("admin-audit")).toBeTruthy();
    expect(screen.queryByTestId("admin-organization")).toBeNull();
    expect(screen.queryByTestId("admin-roles")).toBeNull();
    expect(screen.queryByTestId("admin-modules")).toBeNull();
    expect(screen.queryByTestId("admin-logins")).toBeNull();
  });

  it("shows no Administration section to an ordinary user", async () => {
    await app();
    await signIn();
    await fireEvent.press(await screen.findByTestId("section-profile"));
    await screen.findByTestId("sign-out");
    expect(screen.queryByTestId("section-administration")).toBeNull();
  });
});

describe("organization settings", () => {
  beforeEach(() => {
    server.me = meBody({
      modules,
      permissions: {
        "organization.profile.view": all,
        "organization.profile.update": all,
        "organization.settings.manage": all,
      },
    });
    server.organization = {
      id: "o1",
      name: "Example",
      legal_name: "Example Ltd",
      email: "hello@example.invalid",
      phone: "+8801700000000",
      address: "Road 1",
      website: "https://example.invalid",
      country: "BD",
      base_currency: "BDT",
      timezone: "Asia/Dhaka",
      language: "en",
      weekly_off_days: ["friday"],
      updated_at: "2026-12-01T00:00:00Z",
    };
  });

  it("saves the profile and the settings chosen from searchable lists", async () => {
    await openArea("admin-organization");
    await screen.findByTestId("org-name");
    // The organization's own details carry autofill tokens (M4).
    expect(screen.getByTestId("org-email").props.autoComplete).toBe("email");
    expect(screen.getByTestId("org-address").props.autoComplete).toBe("street-address");
    await fireEvent.changeText(screen.getByTestId("org-name"), "Example Group");
    await fireEvent.changeText(screen.getByTestId("org-website"), "https://group.example.invalid");
    await fireEvent.changeText(screen.getByTestId("org-phone"), "01712345678");
    // Fixed lists are chosen, not typed.
    await fireEvent.press(screen.getByTestId("org-base-currency"));
    await fireEvent.press(await screen.findByTestId("picker-org-base-currency-option-USD"));
    await fireEvent.press(screen.getByTestId("org-timezone"));
    await fireEvent.press(await screen.findByTestId("picker-org-timezone-option-Europe/London"));
    await fireEvent.press(screen.getByTestId("org-language"));
    await fireEvent.press(await screen.findByTestId("picker-org-language-option-bn"));
    await fireEvent.press(screen.getByTestId("org-country"));
    await fireEvent.changeText(await screen.findByTestId("picker-org-country-search"), "Ind");
    await fireEvent.press(await screen.findByTestId("picker-org-country-option-IN"));
    // Days off: Friday off, Saturday on.
    await fireEvent.press(screen.getByTestId("weekday-saturday"));
    // A push message never shows notification text, so there is nothing to choose.
    expect(screen.queryByTestId("push-preview-title")).toBeNull();
    await fireEvent.press(screen.getByTestId("org-save"));

    expect(await screen.findByText("Organization saved")).toBeTruthy();
    const patch = fake.calls("PATCH", /\/organization$/);
    expect(patch).toHaveLength(1);
    expect(patch[0]?.body).toEqual({
      name: "Example Group",
      legal_name: "Example Ltd",
      email: "hello@example.invalid",
      phone: "+8801712345678",
      address: "Road 1",
      website: "https://group.example.invalid",
      country: "IN",
      base_currency: "USD",
      timezone: "Europe/London",
      language: "bn",
      weekly_off_days: ["friday", "saturday"],
    });
    // The session reloads /me so the rest of the app sees the new settings.
    expect(server.requests.filter((r) => r.path === "/api/v1/me").length).toBeGreaterThan(1);
  });

  it("shows a server message next to the field it concerns", async () => {
    await openArea("admin-organization");
    fake.fail.set(
      "PATCH /api/v1/organization",
      failure(400, "VALIDATION_ERROR", "Invalid", [
        { field: "website", code: "INVALID", message: "Enter a valid URL." },
      ]),
    );
    await fireEvent.press(await screen.findByTestId("org-save"));
    expect(await screen.findByText("Enter a valid URL.")).toBeTruthy();
  });

  it("shows the settings read-only without the settings permission", async () => {
    server.me = meBody({
      modules,
      permissions: {
        "organization.profile.view": all,
        "organization.profile.update": all,
      },
    });
    await openArea("admin-organization");
    await screen.findByTestId("org-name");
    expect(screen.getByText(/Only people who manage organization settings/)).toBeTruthy();
    await fireEvent.press(screen.getByTestId("org-save"));
    await waitFor(() => expect(fake.calls("PATCH", /\/organization$/)).toHaveLength(1));
    // Profile fields only: settings are not sent.
    expect(Object.keys(fake.calls("PATCH", /\/organization$/)[0]?.body as object).sort()).toEqual([
      "address",
      "email",
      "legal_name",
      "name",
      "phone",
      "website",
    ]);
    expect(screen.getByLabelText(/^Country: Bangladesh/)).toBeDisabled();
  });

  it("is read-only with only the view permission", async () => {
    server.me = meBody({
      modules,
      permissions: { "organization.profile.view": all, "people.employee.view": ["reports"] },
    });
    await openArea("admin-organization");
    await screen.findByText("Example Ltd");
    expect(screen.queryByTestId("org-save")).toBeNull();
    expect(screen.queryByTestId("org-name")).toBeNull();
  });
});

describe("users", () => {
  const perms = {
    "accounts.user.view": all,
    "accounts.user.create": all,
    "accounts.user.update": all,
    "accounts.user.activate": all,
    "accounts.user.reset_password": all,
    "accounts.user.link_employee": all,
    "accounts.user.assign_role": all,
    "accounts.session.revoke": all,
    "accounts.role.view": all,
  };
  beforeEach(() => {
    server.me = meBody({ modules, permissions: perms });
    fake.userRows = [
      user("u2", "omar@example.invalid", "Omar Khan"),
      user("u3", "sara@example.invalid", "Sara Lee", { is_active: false }),
      user("u4", "nima@example.invalid", "", { last_login_at: null }),
    ];
    for (const row of fake.userRows) fake.users[String(row.id)] = row;
  });

  it("searches and filters the accounts", async () => {
    await openArea("admin-users");
    expect(await screen.findByTestId("user-omar@example.invalid")).toBeTruthy();
    expect(screen.getByTestId("users-count")).toHaveTextContent("3 accounts");
    await fireEvent.press(screen.getByTestId("user-status-inactive"));
    await waitFor(() => expect(screen.queryByTestId("user-omar@example.invalid")).toBeNull());
    expect(screen.getByTestId("user-sara@example.invalid")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("user-status-all"));
    await fireEvent.changeText(screen.getByTestId("user-search"), "nima");
    await waitFor(() => expect(screen.queryByTestId("user-omar@example.invalid")).toBeNull());
    expect(screen.getByTestId("user-nima@example.invalid")).toBeTruthy();
    const last = fake.calls("GET", /\/users\?/).at(-1)?.path ?? "";
    expect(last).toContain("q=nima");
    await fireEvent.changeText(screen.getByTestId("user-search"), "zzz");
    expect(await screen.findByTestId("users-empty")).toBeTruthy();
  });

  it("loads more accounts a page at a time", async () => {
    fake.userRows = Array.from({ length: 30 }, (_, i) =>
      user(`p${i}`, `p${i}@example.invalid`, `Person ${i}`),
    );
    await openArea("admin-users");
    await screen.findByTestId("user-p0@example.invalid");
    expect(screen.queryByTestId("user-p29@example.invalid")).toBeNull();
    await fireEvent.press(screen.getByTestId("users-load-more"));
    expect(await screen.findByTestId("user-p29@example.invalid")).toBeTruthy();
    expect(screen.queryByTestId("users-load-more")).toBeNull();
  });

  it("hides the add button without the create permission", async () => {
    server.me = meBody({ modules, permissions: { "accounts.user.view": all } });
    await openArea("admin-users");
    await screen.findByTestId("user-omar@example.invalid");
    expect(screen.queryByTestId("add-user")).toBeNull();
  });

  it("creates an account, shows the one-time password once, then resets it", async () => {
    await openArea("admin-users");
    await fireEvent.press(await screen.findByTestId("add-user"));
    // The email is required.
    await fireEvent.press(await screen.findByTestId("user-create"));
    expect(await screen.findByText("Enter the email address.")).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("user-email"), "new@example.invalid");
    await fireEvent.changeText(screen.getByTestId("user-display-name"), "New Person");
    // A linked employee is optional; choose one.
    fake.search = [person("e9", "Eve Nine", "E00009")];
    await fireEvent.press(screen.getByTestId("user-employee"));
    await fireEvent.changeText(await screen.findByTestId("user-employee-picker-search"), "Eve");
    await fireEvent.press(await screen.findByTestId("user-employee-picker-option-e9"));
    await fireEvent.press(screen.getByTestId("user-create"));

    expect(await screen.findByTestId("user-created")).toBeTruthy();
    expect(screen.getByTestId("one-time-password-value")).toHaveTextContent("Tmp-pass-1");
    expect(fake.calls("POST", /\/users$/)[0]?.body).toEqual({
      email: "new@example.invalid",
      display_name: "New Person",
      employee_id: "e9",
    });

    await fireEvent.press(screen.getByTestId("user-created-close"));
    // The account page; the password is not shown again.
    expect(await screen.findByLabelText("Email: new@example.invalid")).toBeTruthy();
    expect(screen.queryByTestId("one-time-password")).toBeNull();
    await fireEvent.press(screen.getByTestId("reset-password"));
    await fireEvent.press(await screen.findByTestId("confirm-reset-user-confirm"));
    expect(await screen.findByTestId("one-time-password-value")).toHaveTextContent("Reset-pass-2");
    expect(fake.calls("POST", /\/reset-password$/)).toHaveLength(1);
    // Closing the card removes the password.
    await fireEvent.press(screen.getByTestId("one-time-password-close"));
    expect(screen.queryByTestId("one-time-password")).toBeNull();
  });

  it("says a setup link was sent when the server shows no password", async () => {
    fake.linkDelivery = true;
    await openArea("admin-users");
    await fireEvent.press(await screen.findByTestId("add-user"));
    await fireEvent.changeText(screen.getByTestId("user-email"), "new@example.invalid");
    await fireEvent.changeText(screen.getByTestId("user-display-name"), "New Person");
    await fireEvent.press(screen.getByTestId("user-create"));
    expect(await screen.findByTestId("user-created")).toBeTruthy();
    expect(screen.getByText("A setup link was sent to new@example.invalid.")).toBeTruthy();
    expect(screen.queryByTestId("one-time-password-value")).toBeNull();
    expect(screen.queryByTestId("one-time-password")).toBeNull();
  });

  it("shows a server error when the account cannot be created", async () => {
    await openArea("admin-users");
    await fireEvent.press(await screen.findByTestId("add-user"));
    await fireEvent.changeText(await screen.findByTestId("user-email"), "omar@example.invalid");
    fake.fail.set(
      "POST /api/v1/users",
      failure(400, "VALIDATION_ERROR", "Invalid", [
        { field: "email", code: "DUPLICATE", message: "An account with this email exists." },
      ]),
    );
    await fireEvent.press(screen.getByTestId("user-create"));
    expect(await screen.findByText("An account with this email exists.")).toBeTruthy();
    expect(screen.queryByTestId("user-created")).toBeNull();
  });

  it("deactivates and reactivates an account, signs it out and edits the name", async () => {
    await openArea("admin-users");
    await fireEvent.press(await screen.findByTestId("user-omar@example.invalid"));
    await screen.findByTestId("user-email-row");
    // Edit the display name.
    await fireEvent.press(screen.getByTestId("user-edit"));
    await fireEvent.changeText(screen.getByTestId("user-name-input"), "Omar K.");
    await fireEvent.press(screen.getByTestId("user-name-save"));
    expect(await screen.findByText("Display name saved")).toBeTruthy();
    expect(fake.calls("PATCH", /\/users\/u2$/)[0]?.body).toEqual({ display_name: "Omar K." });
    // Sign out everywhere.
    await fireEvent.press(screen.getByTestId("revoke-sessions"));
    expect(await screen.findByText("2 session(s) revoked.")).toBeTruthy();
    // Deactivate asks first.
    await fireEvent.press(screen.getByTestId("deactivate-user"));
    expect(fake.calls("POST", /\/deactivate$/)).toHaveLength(0);
    await fireEvent.press(await screen.findByTestId("confirm-deactivate-user-confirm"));
    expect(await screen.findByTestId("reactivate-user")).toBeTruthy();
    expect(fake.calls("POST", /\/users\/u2\/deactivate$/)).toHaveLength(1);
    await fireEvent.press(screen.getByTestId("reactivate-user"));
    expect(await screen.findByTestId("deactivate-user")).toBeTruthy();
  });

  it("does not offer reset or deactivate on the signed-in user's own account", async () => {
    fake.users.u1 = user("u1", "ana@example.invalid", "Ana");
    fake.userRows = [fake.users.u1];
    await openArea("admin-users");
    await fireEvent.press(await screen.findByTestId("user-ana@example.invalid"));
    await screen.findByTestId("user-email-row");
    expect(screen.queryByTestId("reset-password")).toBeNull();
    expect(screen.queryByTestId("deactivate-user")).toBeNull();
    expect(screen.queryByTestId("assign-level")).toBeNull();
  });

  it("does not offer reset, sign out or deactivate on an Owner or sensitive account (can_manage false)", async () => {
    fake.users.u2 = user("u2", "omar@example.invalid", "Omar Khan", { can_manage: false });
    fake.userRows = [fake.users.u2];
    await openArea("admin-users");
    await fireEvent.press(await screen.findByTestId("user-omar@example.invalid"));
    await screen.findByTestId("user-email-row");
    expect(screen.queryByTestId("reset-password")).toBeNull();
    expect(screen.queryByTestId("revoke-sessions")).toBeNull();
    expect(screen.queryByTestId("deactivate-user")).toBeNull();
  });

  it("does not offer link or unlink on the signed-in user's own account", async () => {
    fake.users.u1 = user("u1", "ana@example.invalid", "Ana");
    fake.userRows = [fake.users.u1];
    await openArea("admin-users");
    await fireEvent.press(await screen.findByTestId("user-ana@example.invalid"));
    await screen.findByTestId("user-email-row");
    expect(screen.queryByTestId("link-employee")).toBeNull();
    expect(screen.queryByTestId("unlink-employee")).toBeNull();
  });

  it("links and unlinks the employee", async () => {
    fake.search = [person("e9", "Eve Nine", "E00009")];
    await openArea("admin-users");
    await fireEvent.press(await screen.findByTestId("user-omar@example.invalid"));
    await fireEvent.press(await screen.findByTestId("link-employee"));
    await fireEvent.changeText(await screen.findByTestId("link-employee-picker-search"), "Eve");
    await fireEvent.press(await screen.findByTestId("link-employee-picker-option-e9"));
    await waitFor(() => expect(fake.calls("POST", /\/link-employee$/)).toHaveLength(1));
    expect(fake.calls("POST", /\/link-employee$/)[0]?.body).toEqual({ employee_id: "e9" });
  });

  it("unlinks an account that is linked to an employee", async () => {
    fake.users.u3 = {
      ...(fake.users.u3 as object),
      employee: { id: "e5", employee_code: "E00005", full_name: "Sara Lee" },
    };
    fake.userRows = [fake.users.u3 as Record<string, unknown>];
    await openArea("admin-users");
    await fireEvent.press(await screen.findByTestId("user-sara@example.invalid"));
    expect(await screen.findByTestId("linked-person")).toBeTruthy();
    expect(screen.queryByTestId("link-employee")).toBeNull();
    await fireEvent.press(screen.getByTestId("unlink-employee"));
    await waitFor(() => expect(fake.calls("POST", /\/link-employee$/)).toHaveLength(1));
    expect(fake.calls("POST", /\/link-employee$/)[0]?.body).toEqual({ employee_id: null });
  });

  it("reads every page: a permission after the first hundred can still be chosen", async () => {
    fake.permissions = Array.from({ length: 126 }, (_, i) => ({
      code: `m.thing${String(i).padStart(3, "0")}.view`,
      description: `Thing ${i}`,
      sensitive: false,
    }));
    await openArea("admin-users");
    await fireEvent.press(await screen.findByTestId("user-omar@example.invalid"));
    await fireEvent.press(await screen.findByTestId("effective-permission"));
    await fireEvent.changeText(await screen.findByTestId("picker-effective-search"), "thing125");
    await fireEvent.press(await screen.findByTestId("picker-effective-option-m.thing125.view"));
    expect(await screen.findByTestId("effective-result")).toBeTruthy();
    expect(fake.calls("GET", /\/permissions\?.*page=2/).length).toBeGreaterThan(0);
  });

  it("gives an access level and checks what the account can reach", async () => {
    fake.permissions = [
      { code: "people.employee.view", description: "View employees", sensitive: false },
    ];
    await openArea("admin-users");
    await fireEvent.press(await screen.findByTestId("user-omar@example.invalid"));
    await fireEvent.press(await screen.findByTestId("assign-level"));
    await fireEvent.press(await screen.findByTestId("picker-assign-option-r-hr"));
    await waitFor(() => expect(fake.calls("POST", /\/role-assignments$/)).toHaveLength(1));
    expect(fake.calls("POST", /\/role-assignments$/)[0]?.body).toEqual({
      user_id: "u2",
      role_id: "r-hr",
    });
    await fireEvent.press(screen.getByTestId("effective-permission"));
    await fireEvent.press(
      await screen.findByTestId("picker-effective-option-people.employee.view"),
    );
    expect(await screen.findByTestId("effective-result")).toHaveTextContent(
      "Own account, 2 employee(s) by own/reports",
    );
  });
});

const SCOPES = ["own", "reports", "department", "branch", "organization"];
const right = (
  code: string,
  label: string,
  moduleLabel: string,
  order: number,
  over: Record<string, unknown> = {},
) => ({
  code,
  module: code.split(".")[0],
  module_label: moduleLabel,
  label,
  description: `Description of ${label}.`,
  category: "business",
  sensitive: false,
  organization_only: false,
  allowed_scopes: SCOPES,
  group: moduleLabel,
  order,
  ...over,
});
const RIGHTS = [
  right("people.employee.view", "See employees", "People", 1),
  right("people.employee.create", "Add employees", "People", 2),
  right("people.employee.update", "Edit employees", "People", 3),
  right("people.employee.transfer", "Transfer employees", "People", 4),
  right("people.employee.view_personal", "See personal contact details", "People", 5, {
    sensitive: true,
  }),
  right("payroll.payslip.view", "See others' payslips", "Payroll", 6, { sensitive: true }),
  right("leave.application.view", "See leave applications", "Leave", 7),
  right("audit.log.view", "See the audit log", "Audit", 8, {
    organization_only: true,
    allowed_scopes: ["organization"],
  }),
];

describe("giving a level with a limit", () => {
  beforeEach(() => {
    server.me = meBody({
      modules,
      permissions: { "accounts.user.view": all, "accounts.user.assign_role": all },
    });
    server.branches = [
      { id: "b1", name: "Chittagong Sales Office", code: "CTG", city: "", is_active: true },
      { id: "b2", name: "Dhaka Office", code: "DHK", city: "", is_active: true },
    ];
    fake.userRows = [user("u2", "omar@example.invalid", "Omar Khan")];
    for (const row of fake.userRows) fake.users[String(row.id)] = row;
    fake.roles = [
      {
        id: "r-ctg",
        name: "HR Manager",
        description: "",
        is_system: false,
        is_active: true,
        grants: [{ permission: "leave.application.view", scope: "branch" }],
        active_holders: 0,
      },
      {
        id: "r-co",
        name: "Auditor",
        description: "",
        is_system: false,
        is_active: true,
        grants: [{ permission: "audit.log.view", scope: "organization" }],
        active_holders: 0,
      },
    ];
  });

  it("asks where a branch-scoped level applies and saves the chosen office as a target", async () => {
    await openArea("admin-users");
    await fireEvent.press(await screen.findByTestId("user-omar@example.invalid"));
    await fireEvent.press(await screen.findByTestId("assign-level"));
    await fireEvent.press(await screen.findByTestId("picker-assign-option-r-ctg"));
    expect(await screen.findByTestId("limit-line")).toHaveTextContent(
      "HR Manager for their own office or department",
    );
    expect(screen.queryByTestId("limit-all")).toBeNull();
    await fireEvent.press(screen.getByTestId("limit-branches"));
    expect(screen.getByTestId("limit-save").props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(screen.getByTestId("limit-field"));
    await fireEvent.press(await screen.findByTestId("picker-limit-option-b1"));
    expect(screen.getByTestId("limit-line")).toHaveTextContent(
      "HR Manager for Chittagong Sales Office only",
    );
    await fireEvent.press(screen.getByTestId("limit-save"));
    await waitFor(() => expect(fake.calls("POST", /\/targets$/)).toHaveLength(1));
    expect(fake.calls("POST", /\/role-assignments$/)[0]?.body).toEqual({
      user_id: "u2",
      role_id: "r-ctg",
    });
    expect(fake.calls("POST", /\/targets$/)[0]?.body).toEqual({
      targets: [{ kind: "branch", id: "b1" }],
    });
  });

  it("gives a company-wide level at once, without a limit", async () => {
    await openArea("admin-users");
    await fireEvent.press(await screen.findByTestId("user-omar@example.invalid"));
    await fireEvent.press(await screen.findByTestId("assign-level"));
    await fireEvent.press(await screen.findByTestId("picker-assign-option-r-co"));
    await waitFor(() => expect(fake.calls("POST", /\/role-assignments$/)).toHaveLength(1));
    expect(fake.calls("POST", /\/targets$/)).toHaveLength(0);
  });
});

describe("access levels", () => {
  const perms = { "accounts.role.view": all, "accounts.role.manage": all };
  beforeEach(() => {
    server.me = meBody({ modules, permissions: perms });
    fake.permissions = RIGHTS;
    fake.roles = [
      {
        id: "r-emp",
        name: "Employee",
        description: "Sees own record",
        is_system: false,
        is_active: true,
        grants: [{ permission: "people.employee.view", scope: "own" }],
        active_holders: 3,
      },
      {
        id: "r-admin",
        name: "Administrator",
        description: "",
        is_system: true,
        is_active: true,
        grants: [{ permission: "accounts.user.view", scope: "organization" }],
        active_holders: 1,
      },
      {
        id: "r-old",
        name: "Old level",
        description: "",
        is_system: false,
        is_active: false,
        grants: [],
        active_holders: 0,
      },
    ];
  });

  it("lists the access levels as cards with the number of people", async () => {
    await openArea("admin-roles");
    expect(await screen.findByTestId("role-count-Employee")).toHaveTextContent("3 people");
    expect(screen.getByTestId("role-count-Administrator")).toHaveTextContent("1 person");
    expect(screen.getByTestId("role-count-Old level")).toHaveTextContent("Nobody yet");
    expect(screen.getByText("System")).toBeTruthy();
  });

  it("shows the Owner level as a built-in card and a read-only page", async () => {
    fake.roles.push({
      id: "r-owner",
      name: "Owner",
      description: "Everything, across the whole organization.",
      is_system: true,
      system_key: "owner",
      is_active: true,
      grants: [{ permission: "payroll.salary.view", scope: "organization" }],
      active_holders: 2,
    });
    await openArea("admin-roles");
    expect(await screen.findByTestId("role-count-Owner")).toHaveTextContent("2 people");
    expect(screen.getByText("Built in")).toBeTruthy();
    expect(screen.getByText("Everything, across the whole organization.")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("role-Owner"));
    expect(await screen.findByTestId("role-summary")).toHaveTextContent(
      /Everything, across the whole organization\. This level cannot be edited/,
    );
    expect(screen.getByTestId("owner-holders")).toHaveTextContent("2 people");
    expect(screen.queryByTestId("role-save")).toBeNull();
    expect(screen.queryByTestId("role-name")).toBeNull();
  });

  it("creates an access level from the HR template", async () => {
    await openArea("admin-roles");
    await fireEvent.press(await screen.findByTestId("add-role"));
    await fireEvent.press(await screen.findByTestId("template-hr"));
    // The summary says what the template allows, in plain words.
    expect(screen.getByTestId("role-summary")).toHaveTextContent(
      /can see everyone and edit and transfer them and add new employees and see their personal email and phone/,
    );
    await fireEvent.press(screen.getByTestId("role-save"));
    expect(await screen.findByText("Enter a name for the access level.")).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("role-name"), "HR officer");
    await fireEvent.changeText(screen.getByTestId("role-description"), "Looks after people");
    // Add the audit log to the template.
    await fireEvent.press(await screen.findByTestId("perm-toggle-audit"));
    await fireEvent.press(await screen.findByTestId("check-audit.log.view"));
    await fireEvent.press(screen.getByTestId("role-save"));

    await waitFor(() => expect(fake.calls("POST", /\/roles$/)).toHaveLength(1));
    const body = fake.calls("POST", /\/roles$/)[0]?.body as {
      name: string;
      description: string;
      grants: { permission: string; scope: string }[];
    };
    expect(body.name).toBe("HR officer");
    expect(body.description).toBe("Looks after people");
    expect(body.grants).toEqual([
      { permission: "audit.log.view", scope: "organization" },
      { permission: "people.employee.create", scope: "organization" },
      { permission: "people.employee.transfer", scope: "organization" },
      { permission: "people.employee.update", scope: "organization" },
      { permission: "people.employee.view", scope: "organization" },
      { permission: "people.employee.view_personal", scope: "organization" },
    ]);
    // The new level opens as its own page.
    expect(await screen.findByDisplayValue("HR officer")).toBeTruthy();
  });

  it("lists every module and right the server knows, grouped, with a search", async () => {
    await openArea("admin-roles");
    await fireEvent.press(await screen.findByTestId("add-role"));
    for (const key of ["people", "payroll", "leave", "audit"])
      expect(await screen.findByTestId(`perm-group-${key}`)).toBeTruthy();
    await fireEvent.press(screen.getByTestId("perm-toggle-leave"));
    expect(screen.getByText("Description of See leave applications.")).toBeTruthy();
    // Searching opens the matching modules and hides the rest.
    await fireEvent.changeText(screen.getByTestId("perm-search"), "payslips");
    expect(screen.getByTestId("check-payroll.payslip.view")).toBeTruthy();
    expect(screen.queryByTestId("perm-group-people")).toBeNull();
    await fireEvent.changeText(screen.getByTestId("perm-search"), "zzz");
    expect(screen.getByText("No right matches your search.")).toBeTruthy();
  });

  it("saves a reach per right: leave at department, payslips at own", async () => {
    await openArea("admin-roles");
    await fireEvent.press(await screen.findByTestId("add-role"));
    await fireEvent.changeText(await screen.findByTestId("role-name"), "Mixed");
    await fireEvent.press(screen.getByTestId("perm-toggle-leave"));
    await fireEvent.press(screen.getByTestId("check-leave.application.view"));
    await fireEvent.press(screen.getByTestId("reach-leave.application.view"));
    await fireEvent.press(await screen.findByTestId("picker-reach-option-department"));
    // A right of the whole company only: one reach, fixed.
    await fireEvent.press(screen.getByTestId("perm-toggle-audit"));
    await fireEvent.press(screen.getByTestId("check-audit.log.view"));
    expect(screen.getByTestId("reach-audit.log.view").props.accessibilityState.disabled).toBe(true);
    // Select every right of a module at one reach.
    await fireEvent.press(screen.getByTestId("perm-toggle-people"));
    await fireEvent.press(screen.getByTestId("perm-bulk-people"));
    await fireEvent.press(await screen.findByTestId("picker-bulk-option-branch"));
    await fireEvent.press(screen.getByTestId("role-save"));
    await waitFor(() => expect(fake.calls("POST", /\/roles$/)).toHaveLength(1));
    const grants = (fake.calls("POST", /\/roles$/)[0]?.body as { grants: unknown[] }).grants;
    expect(grants).toContainEqual({ permission: "leave.application.view", scope: "department" });
    expect(grants).toContainEqual({ permission: "audit.log.view", scope: "organization" });
    expect(grants).toContainEqual({ permission: "people.employee.update", scope: "branch" });
    // The sensitive right is locked for a non-Owner, so the bulk action leaves it out.
    expect(grants).not.toContainEqual(
      expect.objectContaining({ permission: "people.employee.view_personal" }),
    );
  });

  it("locks a sensitive right for someone who is not an Owner", async () => {
    await openArea("admin-roles");
    await fireEvent.press(await screen.findByTestId("add-role"));
    await fireEvent.press(await screen.findByTestId("perm-toggle-payroll"));
    const box = await screen.findByTestId("check-payroll.payslip.view");
    await waitFor(() => expect(box.props.accessibilityState.disabled).toBe(true));
    expect(screen.getByText(/Only an Owner can give this/)).toBeTruthy();
  });

  it("explains a refused sensitive right", async () => {
    await openArea("admin-roles");
    await fireEvent.press(await screen.findByTestId("add-role"));
    await fireEvent.press(await screen.findByTestId("template-hr"));
    await fireEvent.changeText(screen.getByTestId("role-name"), "HR officer");
    fake.fail.set("POST /api/v1/roles", failure(403, "OWNER_REQUIRED", "Only an Owner"));
    await fireEvent.press(screen.getByTestId("role-save"));
    expect(await screen.findByText(/Only an Owner can give rights to payroll/)).toBeTruthy();
  });

  it("edits an access level and shows every right it holds", async () => {
    fake.roles[0] = {
      ...(fake.roles[0] as object),
      grants: [
        { permission: "people.employee.view", scope: "own" },
        { permission: "leave.application.view", scope: "branch" },
      ],
    };
    await openArea("admin-roles");
    await fireEvent.press(await screen.findByTestId("role-Employee"));
    await screen.findByDisplayValue("Employee");
    await fireEvent.press(screen.getByTestId("perm-toggle-people"));
    await fireEvent.press(screen.getByTestId("reach-people.employee.view"));
    await fireEvent.press(await screen.findByTestId("picker-reach-option-department"));
    await fireEvent.press(screen.getByTestId("check-people.employee.update"));
    await fireEvent.press(screen.getByTestId("role-save"));
    expect(await screen.findByText("Access level saved")).toBeTruthy();
    expect(fake.calls("PATCH", /\/roles\/r-emp$/)[0]?.body).toEqual({
      name: "Employee",
      description: "Sees own record",
      grants: [
        { permission: "leave.application.view", scope: "branch" },
        { permission: "people.employee.update", scope: "department" },
        { permission: "people.employee.view", scope: "department" },
      ],
    });
  });

  it("shows a built-in access level read-only", async () => {
    await openArea("admin-roles");
    await fireEvent.press(await screen.findByTestId("role-Administrator"));
    expect(await screen.findByText(/This access level is built in/)).toBeTruthy();
    expect(screen.queryByTestId("role-save")).toBeNull();
    expect(screen.queryByTestId("role-delete")).toBeNull();
    expect(screen.getByText("accounts.user.view · organization")).toBeTruthy();
  });

  it("deactivates after a confirmation and deletes an access level", async () => {
    await openArea("admin-roles");
    await fireEvent.press(await screen.findByTestId("role-Employee"));
    await fireEvent.press(await screen.findByTestId("role-deactivate"));
    expect(fake.calls("POST", /deactivate$/)).toHaveLength(0);
    await fireEvent.press(await screen.findByTestId("confirm-role-deactivate-confirm"));
    expect(await screen.findByTestId("role-reactivate")).toBeTruthy();
    expect(fake.calls("POST", /\/roles\/r-emp\/deactivate$/)).toHaveLength(1);
    await fireEvent.press(screen.getByTestId("role-delete"));
    await fireEvent.press(await screen.findByTestId("confirm-role-delete-confirm"));
    await waitFor(() => expect(fake.calls("DELETE", /\/roles\/r-emp$/)).toHaveLength(1));
    // Back on the list, which no longer shows it.
    await waitFor(() => expect(screen.queryByTestId("role-Employee")).toBeNull());
  });

  it("is view-only without the manage permission", async () => {
    server.me = meBody({ modules, permissions: { "accounts.role.view": all } });
    await openArea("admin-roles");
    await screen.findByTestId("role-Employee");
    expect(screen.queryByTestId("add-role")).toBeNull();
    await fireEvent.press(screen.getByTestId("role-Employee"));
    expect(
      await screen.findByText(/You can view this access level but not change it/),
    ).toBeTruthy();
    expect(screen.queryByTestId("role-save")).toBeNull();
  });
});

describe("modules", () => {
  const feature = (key: string, name: string, setting: boolean, enabled = setting) => ({
    key,
    name,
    enabled,
    setting,
    configurable: true,
    default_enabled: true,
    requires_features: [],
    enable_blockers: [],
    disable_blockers: [],
  });
  const mod = (key: string, name: string, extra: Record<string, unknown> = {}) => ({
    key,
    kind: "optional",
    name,
    description: `${name} description`,
    available: true,
    enabled: false,
    configurable: true,
    requires: [],
    optional: [],
    enable_blockers: [],
    disable_blockers: [],
    features: [],
    ...extra,
  });
  beforeEach(() => {
    server.me = meBody({ modules, permissions: { "modules.config.manage": all } });
    fake.modules = [
      mod("dummy_a", "Dummy A", { features: [feature("dummy_a.reports", "Reports", false)] }),
      mod("dummy_b", "Dummy B", {
        enabled: true,
        features: [feature("dummy_b.export", "Export", true)],
      }),
      mod("dummy_c", "Dummy C", { enable_blockers: ["Turn on Dummy A first."] }),
      mod("leave", "Leave", { available: false }),
      mod("people", "People", { kind: "core", enabled: true, configurable: false }),
    ];
  });

  it("turns a module on and off, and reloads the session", async () => {
    await openArea("admin-modules");
    const on = await screen.findByTestId("module-switch-dummy_a");
    expect(on.props.value).toBe(false);
    await fireEvent(on, "valueChange", true);
    expect(await screen.findByText("Module turned on")).toBeTruthy();
    expect(fake.calls("POST", /\/modules\/dummy_a\/enable$/)).toHaveLength(1);
    await waitFor(() => expect(screen.getByTestId("module-switch-dummy_a").props.value).toBe(true));
    expect(server.requests.filter((r) => r.path === "/api/v1/me").length).toBeGreaterThan(1);
    await fireEvent(screen.getByTestId("module-switch-dummy_b"), "valueChange", false);
    expect(await screen.findByText("Module turned off")).toBeTruthy();
    expect(fake.calls("POST", /\/modules\/dummy_b\/disable$/)).toHaveLength(1);
  });

  it("turns a feature on and off", async () => {
    await openArea("admin-modules");
    await fireEvent(
      await screen.findByTestId("feature-switch-dummy_a.reports"),
      "valueChange",
      true,
    );
    expect(await screen.findByText("Feature turned on")).toBeTruthy();
    expect(fake.calls("POST", /\/features\/dummy_a\.reports\/enable$/)).toHaveLength(1);
    await fireEvent(screen.getByTestId("feature-switch-dummy_b.export"), "valueChange", false);
    expect(await screen.findByText("Feature turned off")).toBeTruthy();
  });

  it("explains why a module cannot be turned on, and does not call the server", async () => {
    await openArea("admin-modules");
    await screen.findByTestId("module-switch-dummy_c");
    expect(screen.getByTestId("module-blocker-dummy_c")).toHaveTextContent(
      "Turn on Dummy A first.",
    );
    await fireEvent(screen.getByTestId("module-switch-dummy_c"), "valueChange", true);
    expect(fake.calls("POST", /dummy_c\/enable$/)).toHaveLength(0);
  });

  it("shows the server's reason when a change is refused", async () => {
    await openArea("admin-modules");
    fake.fail.set(
      "POST /api/v1/modules/dummy_a/enable",
      failure(409, "DEPENDENCY_VIOLATION", "Dummy A needs people to be on."),
    );
    await fireEvent(await screen.findByTestId("module-switch-dummy_a"), "valueChange", true);
    expect(await screen.findByText("Dummy A needs people to be on.")).toBeTruthy();
    expect(screen.getByTestId("module-switch-dummy_a").props.value).toBe(false);
  });

  it("shows always-on and unavailable modules without a switch", async () => {
    await openArea("admin-modules");
    await screen.findByTestId("module-people");
    expect(screen.getByText("Always on")).toBeTruthy();
    expect(screen.queryByTestId("module-switch-people")).toBeNull();
    expect(screen.queryByTestId("module-switch-leave")).toBeNull();
    expect(within(screen.getByTestId("module-leave")).getByText("Leave")).toBeTruthy();
  });
});

describe("audit log and login history", () => {
  const entry = (i: number, extra: Record<string, unknown> = {}) => ({
    id: `a${i}`,
    at: "2026-12-13T08:30:00Z",
    actor_type: "user",
    actor_user_id: "u2",
    module: "people",
    action: "employee.create",
    entity_type: "people.employee",
    entity_id: `e${i}`,
    changes: { first_name: { old: null, new: `Person${i}` } },
    context: {},
    severity: "info",
    request_id: null,
    ip: null,
    ...extra,
  });
  beforeEach(() => {
    server.me = meBody({
      modules,
      permissions: {
        "audit.log.view": all,
        "audit.login_history.view": all,
        "accounts.user.view": all,
      },
    });
    fake.userRows = [user("u2", "omar@example.invalid", "Omar Khan")];
    // Names are looked up by id as the entries appear, not preloaded (M14).
    fake.users = { u2: user("u2", "omar@example.invalid", "Omar Khan") };
  });

  it("shows readable sentences and expands the changes", async () => {
    fake.auditRows = [entry(1), entry(2, { action: "employee.update", entity_id: "e2" })];
    await openArea("admin-audit");
    const row = await screen.findByTestId("audit-entry-a1");
    expect(within(row).getByText("Omar Khan added employee Person1")).toBeTruthy();
    await fireEvent.press(row);
    expect(await screen.findByText("first name: — → Person1")).toBeTruthy();
    await fireEvent.press(row);
    expect(screen.queryByText("first name: — → Person1")).toBeNull();
  });

  it("looks names up by id for the entries on screen instead of preloading the directory (M14)", async () => {
    fake.auditRows = [entry(1), entry(2, { action: "employee.update", entity_id: "e2" })];
    await openArea("admin-audit");
    await screen.findByText("Omar Khan added employee Person1");
    const paths = server.requests.map((r) => r.path);
    expect(paths.filter((p) => p === "/api/v1/users/u2")).toHaveLength(1);
    expect(paths.some((p) => p.startsWith("/api/v1/users?") || p === "/api/v1/users")).toBe(false);
    expect(paths.some((p) => p.startsWith("/api/v1/employees"))).toBe(false);
  });

  it("filters by record, action and security entries", async () => {
    fake.auditRows = [
      entry(1),
      entry(2, {
        action: "role.create",
        entity_type: "accounts.role",
        entity_id: "r1",
        changes: { name: { old: null, new: "HR" } },
      }),
      entry(3, {
        action: "user.reset_password",
        entity_type: "accounts.user",
        entity_id: "u2",
        severity: "security",
        changes: {},
      }),
    ];
    await openArea("admin-audit");
    await screen.findByTestId("audit-entry-a1");
    expect(screen.queryByTestId("audit-filter-action")).toBeNull();
    // Record type.
    await fireEvent.press(screen.getByTestId("audit-filter-entity"));
    await fireEvent.press(await screen.findByTestId("picker-audit-entity-option-accounts.role"));
    await waitFor(() => expect(screen.queryByTestId("audit-entry-a1")).toBeNull());
    expect(screen.getByTestId("audit-entry-a2")).toBeTruthy();
    expect(fake.calls("GET", /audit-entries/).at(-1)?.path).toContain("entity_type=accounts.role");
    // Action within the record type.
    await fireEvent.press(screen.getByTestId("audit-filter-action"));
    await fireEvent.press(await screen.findByTestId("picker-audit-action-option-role.delete"));
    expect(await screen.findByTestId("audit-empty")).toBeTruthy();
    expect(fake.calls("GET", /audit-entries/).at(-1)?.path).toContain("action=role.delete");
    // Clearing the record type clears the action too.
    await fireEvent.press(screen.getByTestId("audit-filter-entity"));
    await fireEvent.press(await screen.findByTestId("picker-audit-entity-option-clear"));
    expect(await screen.findByTestId("audit-entry-a1")).toBeTruthy();
    expect(screen.queryByTestId("audit-filter-action")).toBeNull();
    // Security entries only.
    await fireEvent(screen.getByTestId("audit-security-only"), "valueChange", true);
    await waitFor(() => expect(screen.queryByTestId("audit-entry-a1")).toBeNull());
    expect(screen.getByTestId("audit-entry-a3")).toBeTruthy();
    expect(fake.calls("GET", /audit-entries/).at(-1)?.path).toContain("severity=security");
  });

  it("loads more entries with the cursor", async () => {
    fake.auditRows = Array.from({ length: 60 }, (_, i) => entry(i));
    await openArea("admin-audit");
    await screen.findByTestId("audit-entry-a0");
    expect(screen.queryByTestId("audit-entry-a59")).toBeNull();
    await fireEvent.press(screen.getByTestId("audit-load-more"));
    expect(await screen.findByTestId("audit-entry-a59")).toBeTruthy();
    expect(fake.calls("GET", /audit-entries/).at(-1)?.path).toContain("cursor=50");
    expect(screen.queryByTestId("audit-load-more")).toBeNull();
  });

  it("filters the login history by outcome", async () => {
    fake.loginRows = [
      {
        id: 1,
        at: "2026-12-13T08:00:00Z",
        user_id: "u2",
        ip: "10.0.0.1",
        channel: "mobile",
        outcome: "success",
        reason: "",
        user_agent: "",
      },
      {
        id: 2,
        at: "2026-12-13T07:00:00Z",
        user_id: null,
        ip: "10.0.0.2",
        channel: "web",
        outcome: "failure",
        reason: "invalid_credentials",
        user_agent: "",
      },
    ];
    await openArea("admin-logins");
    const first = await screen.findByTestId("login-event-1");
    expect(within(first).getByText("Omar Khan")).toBeTruthy();
    expect(within(first).getByText("Mobile · 10.0.0.1")).toBeTruthy();
    expect(screen.getByTestId("login-event-2")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("login-filter-outcome"));
    await fireEvent.press(await screen.findByTestId("picker-login-outcome-option-failure"));
    await waitFor(() => expect(screen.queryByTestId("login-event-1")).toBeNull());
    expect(
      within(screen.getByTestId("login-event-2")).getByText("Invalid credentials"),
    ).toBeTruthy();
    expect(fake.calls("GET", /login-events/).at(-1)?.path).toContain("outcome=failure");
  });
});

describe("direct links", () => {
  it("does not open an area without the permission", async () => {
    server.me = meBody({ modules, permissions: { "accounts.user.view": all } });
    await app();
    await signIn();
    await screen.findByTestId("section-profile");
    await act(async () => router.push("/admin/modules"));
    expect(await screen.findByTestId("not-allowed")).toBeTruthy();
    expect(fake.calls("GET", /\/modules$/)).toHaveLength(0);
  });
});

describe("background jobs", () => {
  const job = (id: string, extra: Record<string, unknown> = {}) => ({
    id,
    task: "files.purge_unlinked",
    module: "files",
    args: {},
    attempts: 2,
    max_attempts: 2,
    last_error: "OperationalError: the database went away",
    created_at: "2026-12-13T03:40:00Z",
    finished_at: "2026-12-13T03:41:00Z",
    ...extra,
  });

  it("is listed for people who may view failed jobs, with the error and a retry", async () => {
    server.me = meBody({
      modules,
      permissions: { "jobs.failed.view": all, "jobs.failed.retry": all },
    });
    fake.failedJobs = [job("j1"), job("j2", { task: "x.unknown", last_error: "ValueError: bad" })];
    await openArea("admin-jobs");
    const row = await screen.findByTestId("job-j1");
    expect(within(row).getByText("Remove unattached uploads")).toBeTruthy();
    expect(within(row).getByText(/the database went away/)).toBeTruthy();
    expect(within(row).getByText(/2 of 2 tries/)).toBeTruthy();
    expect(within(screen.getByTestId("job-j2")).getByText("x.unknown")).toBeTruthy();

    await fireEvent.press(screen.getByTestId("job-retry-j1"));
    expect(await screen.findByText("The job is queued again")).toBeTruthy();
    await waitFor(() => expect(screen.queryByTestId("job-j1")).toBeNull());
    expect(fake.calls("POST", /\/jobs\/failed\/j1\/retry$/)).toHaveLength(1);
    expect(screen.getByTestId("job-j2")).toBeTruthy();
  });

  it("shows no retry without the retry permission, and says when nothing failed", async () => {
    server.me = meBody({ modules, permissions: { "jobs.failed.view": all } });
    fake.failedJobs = [job("j1")];
    await openArea("admin-jobs");
    await screen.findByTestId("job-j1");
    expect(screen.queryByTestId("job-retry-j1")).toBeNull();
  });

  it("shows an empty state when no job failed", async () => {
    server.me = meBody({ modules, permissions: { "jobs.failed.view": all } });
    await openArea("admin-jobs");
    expect(await screen.findByTestId("jobs-empty")).toBeTruthy();
  });

  it("does not list the area without the view permission", async () => {
    server.me = meBody({ modules, permissions: { "accounts.user.view": all } });
    await app();
    await signIn();
    await fireEvent.press(await screen.findByTestId("section-profile"));
    await screen.findByTestId("section-administration");
    expect(screen.queryByTestId("admin-jobs")).toBeNull();
  });
});
