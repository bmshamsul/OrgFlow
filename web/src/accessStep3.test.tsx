import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import type { Me } from "@orgflow/api-client";

import { ADMIN, csrf, meHandler, renderApp, server, startMockServer } from "./test-utils";

startMockServer();

const manager: Me = {
  ...ADMIN,
  permissions: { ...ADMIN.permissions, "accounts.role.manage": ["organization"] },
};
const owner: Me = {
  ...manager,
  roles: [{ id: "r-owner", name: "Owner", is_system: true, system_key: "owner" }],
};

const TEMPLATES = [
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
    grants: [
      { permission: "payroll.run.view", scope: "organization" },
      { permission: "payroll.run.process", scope: "organization" },
    ],
    sensitive: true,
    exists: false,
  },
];

const ROLE = {
  id: "r7",
  name: "Line Manager",
  description: "Their reports.",
  is_system: false,
  system_key: null,
  is_active: true,
  active_holders: 2,
  grants: [{ permission: "people.employee.view", scope: "reports" }],
};

const base = [
  csrf,
  http.get("*/api/v1/permissions", () => HttpResponse.json({ count: 0, results: [] })),
  http.get("*/api/v1/roles", () =>
    HttpResponse.json({ count: 1, page: 1, page_size: 100, results: [ROLE] }),
  ),
  http.get("*/api/v1/roles/templates", () => HttpResponse.json({ results: TEMPLATES })),
];

describe("ready-made levels", () => {
  it("adds an Auditor from the template and opens it", async () => {
    let sent: unknown = null;
    server.use(
      meHandler(manager),
      ...base,
      http.post("*/api/v1/roles/from-template", async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json({ ...ROLE, id: "r8", name: "Auditor" }, { status: 201 });
      }),
      http.get("*/api/v1/roles/r8", () =>
        HttpResponse.json({ ...ROLE, id: "r8", name: "Auditor" }),
      ),
      http.get("*/api/v1/roles/r8/holders", () =>
        HttpResponse.json({ count: 0, page: 1, page_size: 20, results: [] }),
      ),
    );
    renderApp("/roles");
    fireEvent.click(await screen.findByRole("button", { name: "Add a ready-made level" }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("Payroll Officer")).toBeTruthy();
    // a level that gives pay access is for an Owner only
    expect(
      (
        within(dialog).getByRole("button", {
          name: "Add this level: Payroll Officer",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    fireEvent.click(within(dialog).getByRole("button", { name: "Add this level: Auditor" }));
    fireEvent.click(await within(dialog).findByRole("button", { name: "Add this level" }));
    await waitFor(() => expect(sent).toEqual({ template: "auditor", name: "Auditor" }));
    expect(await screen.findByRole("heading", { name: "Auditor" })).toBeTruthy();
  });

  it("lets an Owner choose the sensitive templates", async () => {
    server.use(meHandler(owner), ...base);
    renderApp("/roles");
    fireEvent.click(await screen.findByRole("button", { name: "Add a ready-made level" }));
    const dialog = await screen.findByRole("dialog");
    const button = await within(dialog).findByRole("button", {
      name: "Add this level: Payroll Officer",
    });
    expect((button as HTMLButtonElement).disabled).toBe(false);
  });

  it("offers no ready-made levels to someone who cannot manage levels", async () => {
    server.use(meHandler(ADMIN), ...base);
    renderApp("/roles");
    await screen.findByText("Line Manager");
    expect(screen.queryByRole("button", { name: "Add a ready-made level" })).toBeNull();
  });
});

describe("copying a level and seeing who holds it", () => {
  const open = [
    meHandler(manager),
    ...base,
    http.get("*/api/v1/roles/r7", () => HttpResponse.json(ROLE)),
    http.get("*/api/v1/roles/r7/holders", () =>
      HttpResponse.json({
        count: 2,
        page: 1,
        page_size: 20,
        results: [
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
              {
                kind: "branch",
                id: "b2",
                name: "Chittagong Sales Office",
                include_descendants: true,
              },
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
        ],
      }),
    ),
  ];

  it("copies a level with a name of the person's choice", async () => {
    let sent: unknown = null;
    server.use(
      ...open,
      http.post("*/api/v1/roles/r7/copy", async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json({ ...ROLE, id: "r9", name: "Line Manager CTG" }, { status: 201 });
      }),
      http.get("*/api/v1/roles/r9", () =>
        HttpResponse.json({ ...ROLE, id: "r9", name: "Line Manager CTG" }),
      ),
      http.get("*/api/v1/roles/r9/holders", () =>
        HttpResponse.json({ count: 0, page: 1, page_size: 20, results: [] }),
      ),
    );
    renderApp("/roles/r7");
    fireEvent.click(await screen.findByRole("button", { name: "More actions" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Copy this level" }));
    const dialog = await screen.findByRole("dialog");
    const name = within(dialog).getByLabelText("Name of the copy") as HTMLInputElement;
    expect(name.value).toBe("Copy of Line Manager");
    fireEvent.change(name, { target: { value: "Line Manager CTG" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Make a copy" }));
    await waitFor(() => expect(sent).toEqual({ name: "Line Manager CTG" }));
    expect(await screen.findByRole("heading", { name: "Line Manager CTG" })).toBeTruthy();
  });

  it("shows the people with the level, their limit and a link to their access", async () => {
    server.use(...open);
    renderApp("/roles/r7?tab=people");
    const link = await screen.findByRole("link", { name: "Nadia Rahman" });
    expect(link.getAttribute("href")).toBe("/employees/e5?tab=access");
    expect(screen.getByText("Limited to Chittagong Sales Office")).toBeTruthy();
    expect(screen.getByText("E00005 · nadia@example.invalid")).toBeTruthy();
    // a person the viewer may not see in the directory is shown by account only
    expect(
      screen.getByRole("link", { name: "Open access of Hidden Person" }).getAttribute("href"),
    ).toBe("/users/u6");
    expect(screen.getByText("Account is off")).toBeTruthy();
    expect(screen.getByText("No limit set")).toBeTruthy();
  });

  it("does not offer a copy of a built-in level", async () => {
    server.use(
      meHandler(manager),
      ...base,
      http.get("*/api/v1/roles/r1", () =>
        HttpResponse.json({ ...ROLE, id: "r1", name: "Administrator", is_system: true }),
      ),
    );
    renderApp("/roles/r1");
    await screen.findByText(/built in and managed by OrgFlow/);
    expect(screen.queryByRole("button", { name: "More actions" })).toBeNull();
  });
});

describe("everything a person can do", () => {
  it("groups the rights by area and names every level they come from", async () => {
    const user = {
      id: "u9",
      email: "x@example.invalid",
      display_name: "Xavier",
      is_active: true,
      must_change_password: false,
      employee: null,
      last_login_at: null,
    };
    server.use(
      meHandler(ADMIN),
      csrf,
      http.get("*/api/v1/users/u9", () => HttpResponse.json(user)),
      http.get("*/api/v1/role-assignments", () => HttpResponse.json({ count: 0, results: [] })),
      http.get("*/api/v1/departments", () => HttpResponse.json({ count: 0, results: [] })),
      http.get("*/api/v1/branches", () => HttpResponse.json({ count: 0, results: [] })),
      http.get("*/api/v1/permissions", () => HttpResponse.json({ count: 0, results: [] })),
      http.get("*/api/v1/users/u9/access-overview", () =>
        HttpResponse.json({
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
                  limits: [
                    { kind: "department", id: "d1", name: "Sales", include_descendants: true },
                  ],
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
            {
              key: "approves_reports",
              text: "Approves requests of the people who report to them.",
            },
          ],
        }),
      ),
    );
    renderApp("/users/u9");
    const heading = await screen.findByRole("heading", { name: "Everything they can do" });
    const section = heading.closest("section") as HTMLElement;
    expect(await within(section).findByRole("heading", { name: "People" })).toBeTruthy();
    expect(within(section).getByRole("heading", { name: "Payroll" })).toBeTruthy();
    expect(
      within(section).getByText(
        "From: Department Head (department), limited to Sales; Line Manager (reports)",
      ),
    ).toBeTruthy();
    expect(within(section).getByText("From: Payroll Officer (organization)")).toBeTruthy();
    expect(within(section).getByText("Sensitive")).toBeTruthy();
    expect(within(section).getByText(/module is switched off/)).toBeTruthy();
    expect(
      within(section).getByText("Approves requests of the people who report to them."),
    ).toBeTruthy();
  });
});

describe("copying a level that holds a sensitive right", () => {
  const SENSITIVE = {
    ...ROLE,
    id: "r5",
    name: "Payroll Officer",
    grants: [{ permission: "payroll.run.view", scope: "organization" }],
  };
  const right = {
    code: "payroll.run.view",
    module: "payroll",
    module_label: "Payroll",
    label: "See payroll runs",
    description: "See payroll runs.",
    category: "business",
    sensitive: true,
    organization_only: false,
    allowed_scopes: ["own", "organization"],
    group: "Payroll",
    order: 1,
  };
  const open = (me: Me) => [
    meHandler(me),
    csrf,
    http.get("*/api/v1/permissions", () =>
      HttpResponse.json({ count: 1, page: 1, page_size: 100, results: [right] }),
    ),
    http.get("*/api/v1/roles/r5", () => HttpResponse.json(SENSITIVE)),
    http.get("*/api/v1/roles/r5/holders", () =>
      HttpResponse.json({ count: 0, page: 1, page_size: 20, results: [] }),
    ),
  ];

  it("offers no copy to someone who is not an Owner (the server says OWNER_REQUIRED)", async () => {
    server.use(...open(manager));
    renderApp("/roles/r5");
    fireEvent.click(await screen.findByRole("button", { name: "More actions" }));
    await screen.findByRole("menuitem", { name: "Delete" });
    expect(screen.queryByRole("menuitem", { name: "Copy this level" })).toBeNull();
  });

  it("offers it to an Owner", async () => {
    server.use(...open(owner));
    renderApp("/roles/r5");
    fireEvent.click(await screen.findByRole("button", { name: "More actions" }));
    expect(await screen.findByRole("menuitem", { name: "Copy this level" })).toBeTruthy();
  });
});
