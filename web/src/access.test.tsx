import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import type { Me } from "@orgflow/api-client";

import { ADMIN, csrf, meHandler, renderApp, server, startMockServer } from "./test-utils";

startMockServer();

const ALL = ["own", "reports", "department", "branch", "organization"];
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
  allowed_scopes: ALL,
  group: moduleLabel,
  order,
  ...over,
});

const PERMISSIONS = [
  right("people.employee.view", "See employees", "People", 1),
  right("people.employee.create", "Add employees", "People", 2),
  right("leave.application.view", "See leave applications", "Leave", 3),
  right("payroll.payslip.view", "See others' payslips", "Payroll", 4, { sensitive: true }),
  right("audit.log.view", "See the audit log", "Audit", 5, {
    organization_only: true,
    allowed_scopes: ["organization"],
  }),
];

const manager: Me = {
  ...ADMIN,
  permissions: { ...ADMIN.permissions, "accounts.role.manage": ["organization"] },
};
const owner: Me = {
  ...manager,
  roles: [{ id: "r-owner", name: "Owner", is_system: true, system_key: "owner" }],
};

const common = [
  http.get("*/api/v1/permissions", () =>
    HttpResponse.json({ count: PERMISSIONS.length, results: PERMISSIONS }),
  ),
];

const reachOf = (name: string) =>
  screen.getByRole("combobox", { name: `Reach of ${name}` }) as HTMLSelectElement;
const boxOf = (name: string) =>
  screen.getByRole("checkbox", { name, hidden: true }) as HTMLInputElement;

describe("the access-level editor", () => {
  it("lists every module and right, with descriptions and a reach per right", async () => {
    server.use(meHandler(owner), ...common);
    renderApp("/roles/new");
    for (const heading of ["People", "Leave", "Payroll", "Audit"])
      expect(await screen.findByText(heading, { selector: ".perm-group-title" })).toBeTruthy();
    expect(screen.getByText(/Description of See leave applications\./)).toBeTruthy();
    expect(screen.getAllByRole("checkbox", { hidden: true }).length).toBeGreaterThanOrEqual(
      PERMISSIONS.length,
    );
    // a right the level does not give has no reach yet
    expect(reachOf("See leave applications").value).toBe("");
  });

  it("saves each right with its own reach and keeps organization-only rights whole-company", async () => {
    type Body = { grants: { permission: string; scope: string }[] };
    let body = null as Body | null;
    server.use(
      meHandler(owner),
      csrf,
      ...common,
      http.post("*/api/v1/roles", async ({ request }) => {
        body = (await request.json()) as typeof body;
        return HttpResponse.json(
          {
            id: "r9",
            name: "Mixed",
            description: "",
            is_system: false,
            system_key: null,
            is_active: true,
            active_holders: 0,
            grants: body?.grants ?? [],
          },
          { status: 201 },
        );
      }),
    );
    renderApp("/roles/new");
    await screen.findByText("Leave", { selector: ".perm-group-title" });
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Mixed" } });
    fireEvent.click(boxOf("See leave applications"));
    fireEvent.change(reachOf("See leave applications"), { target: { value: "department" } });
    fireEvent.click(boxOf("See others' payslips"));
    fireEvent.change(reachOf("See others' payslips"), { target: { value: "own" } });
    fireEvent.click(boxOf("See the audit log"));
    // the audit log can only be held for the whole company
    const audit = reachOf("See the audit log");
    expect(audit.value).toBe("organization");
    expect(audit.disabled).toBe(true);
    expect(within(audit).getAllByRole("option")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Create access level" }));
    await waitFor(() => expect(body).not.toBeNull());
    expect(body?.grants).toEqual([
      { permission: "audit.log.view", scope: "organization" },
      { permission: "leave.application.view", scope: "department" },
      { permission: "payroll.payslip.view", scope: "own" },
    ]);
  });

  it("offers a bulk reach per module and a search over labels and descriptions", async () => {
    server.use(meHandler(owner), ...common);
    renderApp("/roles/new");
    await screen.findByText("People", { selector: ".perm-group-title" });
    fireEvent.change(screen.getByLabelText("Select every right of People at one reach"), {
      target: { value: "branch" },
    });
    expect(reachOf("See employees").value).toBe("branch");
    expect(reachOf("Add employees").value).toBe("branch");
    fireEvent.change(screen.getByRole("searchbox", { name: "Search rights" }), {
      target: { value: "payslips" },
    });
    expect(screen.queryByText("People", { selector: ".perm-group-title" })).toBeNull();
    expect(screen.getByText("Payroll", { selector: ".perm-group-title" })).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox", { name: "Search rights" }), {
      target: { value: "zzz" },
    });
    expect(screen.getByText("No right matches your search.")).toBeTruthy();
  });

  it("locks a sensitive right for someone who is not an Owner, but shows every right a level holds", async () => {
    server.use(
      meHandler(manager),
      ...common,
      http.get("*/api/v1/roles/:id", () =>
        HttpResponse.json({
          id: "r5",
          name: "HR Manager CTG",
          description: "",
          is_system: false,
          system_key: null,
          is_active: true,
          active_holders: 1,
          grants: [
            { permission: "leave.application.view", scope: "branch" },
            { permission: "payroll.payslip.view", scope: "branch" },
          ],
        }),
      ),
    );
    renderApp("/roles/r5");
    await screen.findByText("Leave", { selector: ".perm-group-title" });
    expect(reachOf("See leave applications").value).toBe("branch");
    // held sensitive right: shown, can be narrowed but not widened by a non-Owner
    const options = within(reachOf("See others' payslips")).getAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual([
      "Only their own",
      "People who report to them",
      "Their department",
      "Their office (branch)",
    ]);
    expect(screen.getByText("2 rights given in all.")).toBeTruthy();
  });

  it("does not let a non-Owner tick a sensitive right the level does not hold", async () => {
    server.use(meHandler(manager), ...common);
    renderApp("/roles/new");
    await screen.findByText("Payroll", { selector: ".perm-group-title" });
    expect(boxOf("See others' payslips").disabled).toBe(true);
    expect(screen.getAllByText(/Only an Owner can give this/).length).toBeGreaterThan(0);
  });
});

describe("assigning a level with a limit", () => {
  const assigner: Me = {
    ...ADMIN,
    permissions: {
      ...ADMIN.permissions,
      "accounts.user.assign_role": ["organization"],
      "accounts.user.update": ["organization"],
    },
  };
  const level = (id: string, name: string, grants: { permission: string; scope: string }[]) => ({
    id,
    name,
    description: "",
    is_system: false,
    system_key: null,
    is_active: true,
    active_holders: 0,
    grants,
  });
  const HR = level("r-hr", "HR Manager", [
    { permission: "leave.application.view", scope: "branch" },
  ]);
  const COMPANY = level("r-co", "Auditor", [
    { permission: "audit.log.view", scope: "organization" },
  ]);
  const branch = (id: string, name: string) => ({
    id,
    name,
    code: name.slice(0, 3).toUpperCase(),
    city: "",
    is_active: true,
  });
  const setup = (posts: { assignment?: unknown; targets?: unknown }) =>
    server.use(
      meHandler(assigner),
      csrf,
      ...common,
      http.get("*/api/v1/roles", () => HttpResponse.json({ count: 2, results: [HR, COMPANY] })),
      http.get("*/api/v1/departments", () => HttpResponse.json({ count: 0, results: [] })),
      http.get("*/api/v1/branches", () =>
        HttpResponse.json({
          count: 2,
          results: [branch("b1", "Chittagong Sales Office"), branch("b2", "Dhaka Office")],
        }),
      ),
      http.get("*/api/v1/role-assignments", () => HttpResponse.json({ count: 0, results: [] })),
      http.get("*/api/v1/users/u9", () =>
        HttpResponse.json({
          id: "u9",
          email: "x@example.invalid",
          display_name: "Xavier",
          is_active: true,
          must_change_password: false,
          employee: null,
          last_login_at: null,
        }),
      ),
      http.post("*/api/v1/role-assignments", async ({ request }) => {
        posts.assignment = await request.json();
        return HttpResponse.json({ id: "a1", role: HR, targets: [] }, { status: 201 });
      }),
      http.post("*/api/v1/role-assignments/a1/targets", async ({ request }) => {
        posts.targets = await request.json();
        return HttpResponse.json({ id: "a1", role: HR, targets: [] }, { status: 201 });
      }),
    );

  it("limits a branch-scoped level to the chosen office and says so in one line", async () => {
    const posts: { assignment?: unknown; targets?: unknown } = {};
    setup(posts);
    renderApp("/users/u9");
    const combo = await screen.findByRole("combobox", { name: "Access level" });
    fireEvent.click(combo);
    fireEvent.click(await screen.findByRole("option", { name: /HR Manager/ }));
    expect(await screen.findByText("HR Manager for their own office or department")).toBeTruthy();
    expect(screen.queryByRole("radio", { name: "The whole company" })).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "These offices" }));
    const assign = screen.getByRole("button", { name: "Give access level" });
    expect((assign as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(assign);
    expect(
      (await screen.findByText("Choose at least one office or department for the limit.")).closest(
        "[role=alert]",
      ),
    ).toBeTruthy();
    expect(posts.assignment).toBeUndefined();
    fireEvent.click(screen.getByRole("checkbox", { name: "Chittagong Sales Office" }));
    expect(screen.getByText("HR Manager for Chittagong Sales Office only")).toBeTruthy();
    fireEvent.click(assign);
    await waitFor(() => expect(posts.targets).toBeTruthy());
    expect(posts.assignment).toEqual({ user_id: "u9", role_id: "r-hr" });
    expect(posts.targets).toEqual({ targets: [{ kind: "branch", id: "b1" }] });
  });

  it("offers the whole company only for a level that grants it, and sends no targets", async () => {
    const posts: { assignment?: unknown; targets?: unknown } = {};
    setup(posts);
    renderApp("/users/u9");
    fireEvent.click(await screen.findByRole("combobox", { name: "Access level" }));
    fireEvent.click(await screen.findByRole("option", { name: /Auditor/ }));
    const all = await screen.findByRole("radio", { name: "The whole company" });
    expect((all as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByRole("radio", { name: "These offices" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Give access level" }));
    await waitFor(() => expect(posts.assignment).toBeTruthy());
    expect(posts.targets).toBeUndefined();
  });
});
