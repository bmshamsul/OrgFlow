/** Permission UI audit (2026-12-22): a control is shown only when the server would accept the
 * action. Employee, account, department and branch bodies carry `can_*` flags, scoped HR and pay
 * buttons use the person's own scope, and Home asks only for what the signed-in person may read. */
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import {
  ADMIN,
  APPLY,
  background,
  csrf,
  meHandler,
  page,
  renderApp,
  server,
  startMockServer,
  withLeave,
} from "./test-utils";

startMockServer();

const employee = (over: Record<string, unknown> = {}) => ({
  id: "e2",
  employee_code: "E200",
  first_name: "Nadia",
  last_name: "Khan",
  full_name: "Nadia Khan",
  job_title: "Engineer",
  work_email: "nadia@example.invalid",
  work_phone: "",
  department: { id: "d1", name: "Sales" },
  branch: { id: "b1", name: "Dhaka" },
  manager: null,
  dotted_line_manager: null,
  status: "active",
  joined_on: null,
  left_on: null,
  reports_count: 0,
  can_update: false,
  can_transfer: false,
  can_deactivate: false,
  ...over,
});

const viewer = {
  ...ADMIN,
  modules: [...ADMIN.modules, { key: "people", features: [] }],
  permissions: {
    ...ADMIN.permissions,
    "people.employee.view": ["organization"],
    "people.employee.update": ["department"],
    "people.employee.transfer": ["department"],
    "people.employee.deactivate": ["department"],
  },
};

describe("employee profile actions follow the server flags", () => {
  const setup = (body: Record<string, unknown>) =>
    server.use(
      meHandler(viewer),
      csrf,
      http.get("*/api/v1/employees", () => page([])),
      http.get("*/api/v1/employees/e2", () => HttpResponse.json(body)),
    );

  it("shows no Edit, Transfer or Deactivate when the person is outside the write scopes", async () => {
    setup(employee());
    renderApp("/employees/e2");
    await screen.findByRole("heading", { name: "Nadia Khan" });
    expect(screen.queryByRole("button", { name: /^Edit/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Transfer/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "More actions" })).toBeNull();
  });

  it("shows them when the server allows each one", async () => {
    setup(employee({ can_update: true, can_transfer: true, can_deactivate: true }));
    renderApp("/employees/e2");
    await screen.findByRole("heading", { name: "Nadia Khan" });
    expect((await screen.findAllByRole("button", { name: /^Edit/ })).length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: /Transfer/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    expect(await screen.findByRole("menuitem", { name: /Deactivate/ })).toBeTruthy();
  });

  it("offers only what is allowed", async () => {
    setup(employee({ can_deactivate: true }));
    renderApp("/employees/e2");
    await screen.findByRole("heading", { name: "Nadia Khan" });
    expect(screen.getByRole("button", { name: "More actions" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Transfer/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Edit/ })).toBeNull();
  });
});

describe("account actions follow can_manage", () => {
  const account = (can_manage: boolean) => ({
    id: "u9",
    email: "owner@example.invalid",
    display_name: "Sham",
    is_active: true,
    must_change_password: false,
    employee: null,
    last_login_at: null,
    created_at: "2026-01-01T00:00:00Z",
    can_manage,
  });
  const admin = {
    ...ADMIN,
    permissions: {
      ...ADMIN.permissions,
      "accounts.user.activate": ["organization"],
      "accounts.user.reset_password": ["organization"],
      "accounts.session.revoke": ["organization"],
      "accounts.user.link_employee": ["organization"],
    },
  };
  const setup = (body: Record<string, unknown>) =>
    server.use(
      meHandler(admin),
      csrf,
      http.get("*/api/v1/users/u9", () => HttpResponse.json(body)),
      http.get("*/api/v1/role-assignments", () => page([])),
      http.get("*/api/v1/roles", () => page([])),
      http.get("*/api/v1/departments", () => page([])),
      http.get("*/api/v1/branches", () => page([])),
    );

  it("hides reset, sign out and deactivate on an Owner or sensitive account", async () => {
    setup(account(false));
    renderApp("/users/u9");
    await screen.findByRole("heading", { name: "Sham" });
    expect(screen.queryByRole("button", { name: "More actions" })).toBeNull();
  });

  it("shows the actions menu on an ordinary account", async () => {
    setup(account(true));
    renderApp("/users/u9");
    await screen.findByRole("heading", { name: "Sham" });
    fireEvent.click(await screen.findByRole("button", { name: "More actions" }));
    expect(await screen.findByRole("menuitem", { name: /Reset password/ })).toBeTruthy();
  });

  it("offers no link or unlink on your own account", async () => {
    server.use(
      meHandler({ ...admin, user: { ...admin.user, id: "u9" } }),
      csrf,
      http.get("*/api/v1/users/u9", () =>
        HttpResponse.json({
          ...account(true),
          employee: { id: "e1", employee_code: "E1", full_name: "Asha Rahman" },
        }),
      ),
      http.get("*/api/v1/role-assignments", () => page([])),
      http.get("*/api/v1/roles", () => page([])),
      http.get("*/api/v1/departments", () => page([])),
      http.get("*/api/v1/branches", () => page([])),
    );
    renderApp("/users/u9");
    await screen.findByRole("heading", { name: "Sham" });
    expect(await screen.findByText("Asha Rahman")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Unlink/ })).toBeNull();
  });
});

describe("departments and branches follow can_manage", () => {
  const manager = {
    ...ADMIN,
    permissions: {
      ...ADMIN.permissions,
      "organization.department.manage": ["department"],
      "organization.branch.manage": ["branch"],
    },
  };
  const department = (id: string, name: string, can_manage: boolean) => ({
    id,
    name,
    code: "",
    description: "",
    parent_id: null,
    head_id: null,
    is_active: true,
    can_manage,
  });
  const branch = (id: string, name: string, can_manage: boolean) => ({
    id,
    name,
    code: "",
    city: "",
    country: "",
    address: "",
    phone: "",
    head_id: null,
    is_active: true,
    can_manage,
  });

  it("puts a row menu only on the departments the caller manages", async () => {
    server.use(
      meHandler(manager),
      csrf,
      http.get("*/api/v1/departments", () =>
        page([department("d1", "Engineering", true), department("d2", "Finance", false)]),
      ),
    );
    renderApp("/departments");
    await screen.findByText("Finance");
    expect(screen.getByRole("button", { name: "Actions for Engineering" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Actions for Finance" })).toBeNull();
  });

  it("does the same for branches", async () => {
    server.use(
      meHandler(manager),
      csrf,
      http.get("*/api/v1/branches", () =>
        page([branch("b1", "Dhaka", true), branch("b2", "Chittagong", false)]),
      ),
    );
    renderApp("/branches");
    await screen.findByText("Chittagong");
    expect(screen.getByRole("button", { name: "Actions for Dhaka" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Actions for Chittagong" })).toBeNull();
  });
});

describe("Home asks only for what the person may read", () => {
  it("does not read the own employee record or leave balances without those rights", async () => {
    const asked: string[] = [];
    const me = withLeave({ "leave.application.view": ["own"] });
    server.use(
      meHandler(me),
      ...background(),
      http.get("*/api/v1/employees/e1", () => {
        asked.push("employee");
        return new HttpResponse(null, { status: 403 });
      }),
      http.get("*/api/v1/leave/me/balances", () => {
        asked.push("balances");
        return new HttpResponse(null, { status: 403 });
      }),
    );
    renderApp("/");
    await screen.findByTestId("home-personal");
    await new Promise((r) => setTimeout(r, 150));
    expect(asked).toEqual([]);
  });

  it("reads the leave balances once the person may apply for leave", async () => {
    const asked: string[] = [];
    server.use(
      meHandler(withLeave({ ...APPLY })),
      ...background(),
      http.get("*/api/v1/leave/me/balances", () => {
        asked.push("balances");
        return HttpResponse.json([]);
      }),
    );
    renderApp("/");
    await waitFor(() => expect(asked).toEqual(["balances"]));
  });
});

describe("the permissions list is read only by someone who loaded the levels", () => {
  it("makes no /permissions request on Add employee for a person without access levels", async () => {
    const asked: string[] = [];
    const hr = {
      ...ADMIN,
      modules: [...ADMIN.modules, { key: "people", features: [] }],
      permissions: {
        ...ADMIN.permissions,
        "people.employee.view": ["organization"],
        "people.employee.create": ["organization"],
      },
    };
    server.use(
      meHandler(hr),
      csrf,
      http.get("*/api/v1/departments", () => page([])),
      http.get("*/api/v1/branches", () => page([])),
      http.get("*/api/v1/permissions", () => {
        asked.push("permissions");
        return new HttpResponse(null, { status: 403 });
      }),
    );
    renderApp("/employees/new");
    await screen.findByRole("heading", { name: /Add employee/ });
    await new Promise((r) => setTimeout(r, 150));
    expect(asked).toEqual([]);
  });
});
