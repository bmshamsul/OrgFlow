import type { Permission } from "@orgflow/api-client";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { useState } from "react";
import { describe, expect, it } from "vitest";

import { fromGrants, modelFromTemplate, summarize, toGrants, type AccessModel } from "./access";
import { Combobox, filterOptions, type ComboOption } from "./components/Combobox";
import { timezoneOptions } from "./data";
import { ADMIN, meHandler, renderApp, server, startMockServer } from "./test-utils";

/** A fake one-time password for the mocked API (not a credential). */
const ONE_TIME = ["one", "time", "4711"].join("-");

startMockServer();

const perm = (code: string, organization_only = false): Permission => ({
  code,
  module: code.split(".")[0] ?? "",
  description: code,
  category: "management",
  sensitive: false,
  organization_only,
});

describe("Combobox", () => {
  const options: ComboOption[] = [
    { value: "BD", label: "Bangladesh" },
    { value: "IN", label: "India" },
    { value: "US", label: "United States", keywords: "USA" },
  ];
  function Harness({ start = "" }: { start?: string }) {
    const [value, setValue] = useState(start);
    return (
      <>
        <Combobox label="Country" options={options} value={value} onChange={setValue} clearable />
        <output data-testid="value">{value}</output>
      </>
    );
  }

  it("filters as you type, including extra keywords, and says when nothing matches", () => {
    render(<Harness />);
    const input = screen.getByRole("combobox", { name: "Country" });
    fireEvent.focus(input);
    expect(screen.getAllByRole("option")).toHaveLength(3);
    fireEvent.change(input, { target: { value: "usa" } });
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["United States"]);
    fireEvent.change(input, { target: { value: "zzz" } });
    expect(screen.queryAllByRole("option")).toHaveLength(0);
    expect(screen.getByText("No matches")).toBeTruthy();
  });

  it("chooses with the arrow keys and Enter, and keeps ARIA state in step", () => {
    render(<Harness />);
    const input = screen.getByRole("combobox", { name: "Country" });
    fireEvent.focus(input);
    expect(input.getAttribute("aria-expanded")).toBe("true");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input.getAttribute("aria-activedescendant")).toBe(screen.getAllByRole("option")[2]?.id);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByTestId("value").textContent).toBe("US");
    expect((input as HTMLInputElement).value).toBe("United States");
    expect(input.getAttribute("aria-expanded")).toBe("false");
  });

  it("closes on Escape without choosing, then clears the value on a second Escape", () => {
    render(<Harness start="IN" />);
    const input = screen.getByRole("combobox", { name: "Country" }) as HTMLInputElement;
    expect(input.value).toBe("India");
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "ban" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input.getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByTestId("value").textContent).toBe("IN");
    expect(input.value).toBe("India");
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.getByTestId("value").textContent).toBe("");
  });

  it("chooses with the pointer", () => {
    render(<Harness />);
    fireEvent.focus(screen.getByRole("combobox", { name: "Country" }));
    fireEvent.click(screen.getByRole("option", { name: "India" }));
    expect(screen.getByTestId("value").textContent).toBe("IN");
  });

  it("ranks names that start with the text first and ignores accents", () => {
    const list: ComboOption[] = [
      { value: "a", label: "South Dhaka" },
      { value: "b", label: "Dhaka" },
      { value: "c", label: "Curaçao" },
    ];
    expect(filterOptions(list, "dhaka").map((o) => o.value)).toEqual(["b", "a"]);
    expect(filterOptions(list, "curacao").map((o) => o.value)).toEqual(["c"]);
  });

  it("shows time zones grouped by region with a UTC offset", () => {
    const zones = timezoneOptions(["Asia/Dhaka", "America/New_York", "UTC"]);
    const dhaka = zones.find((z) => z.value === "Asia/Dhaka");
    expect(dhaka?.label).toBe("Dhaka");
    expect(dhaka?.group).toBe("Asia");
    expect(dhaka?.detail).toBe("UTC+06:00");
    expect(zones.map((z) => z.group)).toEqual(["America", "Asia", "Other"]);
  });
});

describe("access level mapping", () => {
  const permissions = [
    perm("people.employee.view"),
    perm("people.employee.create"),
    perm("people.employee.update"),
    perm("accounts.user.create", true),
    perm("audit.log.view", true),
  ];

  it("starts from a template and stores the people rights with the chosen reach", () => {
    const hr = modelFromTemplate("hr");
    expect(toGrants(hr, permissions)).toEqual([
      { permission: "people.employee.view", scope: "organization" },
      { permission: "people.employee.create", scope: "organization" },
      { permission: "people.employee.update", scope: "organization" },
      { permission: "people.employee.transfer", scope: "organization" },
      { permission: "people.employee.view_personal", scope: "organization" },
    ]);
    expect(toGrants(modelFromTemplate("head"), permissions)).toEqual([
      { permission: "people.employee.view", scope: "department" },
    ]);
    expect(toGrants(modelFromTemplate("blank"), permissions)).toEqual([]);
  });

  it("gives each right the reach of the directory, and organization-only rights the organization", () => {
    const model: AccessModel = {
      reach: "reports",
      rights: new Set(["people.employee.update", "accounts.user.create", "audit.log.view"]),
      kept: [],
    };
    expect(toGrants(model, permissions)).toEqual([
      { permission: "people.employee.view", scope: "reports" },
      { permission: "people.employee.update", scope: "reports" },
      { permission: "accounts.user.create", scope: "organization" },
      { permission: "audit.log.view", scope: "organization" },
    ]);
  });

  it("drops people actions when nobody is visible, and keeps rights the form does not show", () => {
    const model: AccessModel = {
      reach: "none",
      rights: new Set(["people.employee.update"]),
      kept: [{ permission: "jobs.failed.view", scope: "organization" }],
    };
    expect(toGrants(model, permissions)).toEqual([
      { permission: "jobs.failed.view", scope: "organization" },
    ]);
  });

  it("reads stored grants back into the same model", () => {
    const grants = [
      { permission: "people.employee.view", scope: "department" },
      { permission: "people.employee.update", scope: "department" },
      { permission: "jobs.failed.view", scope: "organization" },
    ];
    const { model, aligned } = fromGrants(grants);
    expect(model.reach).toBe("department");
    expect([...model.rights]).toEqual(["people.employee.update"]);
    expect(model.kept).toHaveLength(1);
    expect(aligned).toBe(false);
    expect(toGrants(model, permissions)).toEqual(grants);
    expect(fromGrants([{ permission: "people.employee.update", scope: "own" }]).aligned).toBe(true);
  });

  it("says in plain words what the access level allows", () => {
    expect(
      summarize({ reach: "department", rights: new Set(["people.employee.update"]), kept: [] }),
    ).toBe(
      "People with this access level can see everyone in their department and edit them. They have no other rights.",
    );
    expect(summarize(modelFromTemplate("blank"))).toContain("cannot see the people directory");
  });
});

const role = (over: Record<string, unknown>) => ({
  id: "r1",
  name: "Role",
  description: "",
  is_system: false,
  is_active: true,
  active_holders: 0,
  grants: [],
  ...over,
});

describe("access level editor", () => {
  const manager = {
    ...ADMIN,
    permissions: { ...ADMIN.permissions, "accounts.role.manage": ["organization"] },
  };

  it("creates an access level from a template with the right grants", async () => {
    let body: unknown = null;
    server.use(
      meHandler(manager),
      http.get("*/api/v1/auth/csrf", () => HttpResponse.json({ csrf_token: "t" })),
      http.get("*/api/v1/permissions", () =>
        HttpResponse.json({
          count: 3,
          results: [
            perm("people.employee.view"),
            perm("people.employee.update"),
            perm("audit.log.view", true),
          ],
        }),
      ),
      http.post("*/api/v1/roles", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(role({ id: "r9", name: "Branch lead" }), { status: 201 });
      }),
    );
    renderApp("/roles/new");
    fireEvent.click(await screen.findByLabelText(/^Department head/));
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), {
      target: { value: "Branch lead" },
    });
    fireEvent.click(screen.getByLabelText("Edit employees"));
    fireEvent.click(screen.getByLabelText("View the audit log"));
    expect(screen.getByRole("status").textContent).toContain(
      "see everyone in their department and edit them",
    );
    fireEvent.click(screen.getByRole("button", { name: "Create access level" }));
    await waitFor(() => expect(body).not.toBeNull());
    expect(body).toEqual({
      name: "Branch lead",
      description: "",
      grants: [
        { permission: "people.employee.view", scope: "department" },
        { permission: "people.employee.update", scope: "department" },
        { permission: "audit.log.view", scope: "organization" },
      ],
    });
  });

  it("lists access levels as cards with the number of people", async () => {
    server.use(
      meHandler(manager),
      http.get("*/api/v1/roles", () =>
        HttpResponse.json({
          count: 2,
          results: [
            role({
              id: "r1",
              name: "Administrator",
              description: "Runs the installation",
              is_system: true,
              active_holders: 1,
            }),
            role({ id: "r2", name: "Employee", description: "Own record", active_holders: 12 }),
          ],
        }),
      ),
    );
    renderApp("/roles");
    expect(await screen.findByText("12 people")).toBeTruthy();
    expect(screen.getByText("System")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Employee/ })).toBeTruthy();
  });
});

describe("dashboard", () => {
  it("shows the headline numbers, charts with a text fallback and anniversaries", async () => {
    server.use(
      meHandler({
        ...ADMIN,
        modules: [...ADMIN.modules, { key: "people", features: [] }],
        permissions: { "people.employee.view": ["organization"] },
      }),
    );
    renderApp("/");
    const group = await screen.findByRole("group", { name: "Organization at a glance" });
    expect(within(group).getByText("42")).toBeTruthy();
    expect(within(group).getByText("3 inactive")).toBeTruthy();
    expect(within(group).getByText("New this month")).toBeTruthy();
    expect(within(group).getByText("5")).toBeTruthy();
    expect(within(group).getByText("Left (90 days)")).toBeTruthy();
    expect(within(group).getByText("Without manager")).toBeTruthy();
    const table = screen.getByRole("table", { name: /Headcount by department/ });
    expect(within(table).getByRole("row", { name: "Engineering 20" })).toBeTruthy();
    expect(screen.getByRole("table", { name: /By branch/ })).toBeTruthy();
    expect(screen.getByRole("table", { name: /New hires/ })).toBeTruthy();
    expect(screen.getByText("5 years on 20 Dec")).toBeTruthy();
  });
});

describe("add employee with access", () => {
  const person = {
    id: "e1",
    employee_code: "E100",
    first_name: "Asha",
    last_name: "Rahman",
    full_name: "Asha Rahman",
    job_title: "Engineer",
    work_email: "asha@example.invalid",
    work_phone: "",
    department: { id: "d1", name: "Engineering" },
    branch: { id: "b1", name: "Dhaka HQ" },
    manager: null,
    status: "active",
    joined_on: null,
    left_on: null,
    reports_count: 0,
  };
  const admin = {
    ...ADMIN,
    modules: [...ADMIN.modules, { key: "people", features: [] }],
    permissions: {
      ...ADMIN.permissions,
      "people.employee.create": ["organization"],
      "accounts.user.create": ["organization"],
      "accounts.user.assign_role": ["organization"],
    },
  };
  const page = (results: unknown[]) => HttpResponse.json({ count: results.length, results });
  const department = {
    id: "d1",
    name: "Engineering",
    code: "",
    description: "",
    parent_id: null,
    head_id: null,
    is_active: true,
  };
  const branch = {
    id: "b1",
    name: "Dhaka HQ",
    code: "",
    city: "Dhaka",
    country: "BD",
    address: "",
    phone: "",
    is_active: true,
  };

  it("creates the employee, then the account linked to it, then gives the access level", async () => {
    const calls: { path: string; body: unknown }[] = [];
    server.use(
      meHandler(admin),
      http.get("*/api/v1/auth/csrf", () => HttpResponse.json({ csrf_token: "t" })),
      http.get("*/api/v1/departments", () => page([department])),
      http.get("*/api/v1/branches", () => page([branch])),
      http.get("*/api/v1/roles", () =>
        page([
          role({ id: "r-admin", name: "Administrator", is_system: true }),
          role({ id: "r-emp", name: "Employee", description: "Own record" }),
        ]),
      ),
      http.post("*/api/v1/employees", async ({ request }) => {
        calls.push({ path: "employees", body: await request.json() });
        return HttpResponse.json(person, { status: 201 });
      }),
      http.post("*/api/v1/users", async ({ request }) => {
        calls.push({ path: "users", body: await request.json() });
        return HttpResponse.json(
          {
            user: { id: "u9", email: "asha@example.invalid" },
            temporary_password: ONE_TIME,
          },
          { status: 201 },
        );
      }),
      http.post("*/api/v1/role-assignments", async ({ request }) => {
        calls.push({ path: "role-assignments", body: await request.json() });
        return HttpResponse.json({ id: "a1" }, { status: 201 });
      }),
    );
    renderApp("/employees/new");
    fireEvent.change(await screen.findByLabelText("First name"), { target: { value: "Asha" } });
    fireEvent.change(screen.getByLabelText("Last name"), { target: { value: "Rahman" } });
    fireEvent.change(screen.getByLabelText("Personal email"), {
      target: { value: "asha.home@example.invalid" },
    });
    await waitFor(() =>
      expect(
        screen.getByRole("combobox", { name: "Country code for Personal phone" }),
      ).toHaveProperty("value", "+880"),
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Personal phone" }), {
      target: { value: "01712 345678" },
    });
    expect(screen.queryByLabelText("Work email")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    // The code is the next of the sequence, assigned by the server. Work contact is on this step.
    expect(await screen.findByText("E00010")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Work email"), {
      target: { value: "asha@example.invalid" },
    });
    fireEvent.focus(screen.getByRole("combobox", { name: "Department" }));
    fireEvent.click(await screen.findByRole("option", { name: "Engineering" }));
    fireEvent.focus(screen.getByRole("combobox", { name: "Branch" }));
    fireEvent.click(await screen.findByRole("option", { name: /Dhaka HQ/ }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    // Step 3: access is on by default, the email is prefilled and the Employee level is chosen.
    expect(await screen.findByLabelText("Sign-in email")).toHaveProperty(
      "value",
      "asha@example.invalid",
    );
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "Access level" })).toHaveProperty(
        "value",
        "Employee",
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Add employee" }));

    expect(await screen.findByText(/one-time-4711/)).toBeTruthy();
    expect(calls.map((c) => c.path)).toEqual(["employees", "users", "role-assignments"]);
    expect(calls[0]?.body).toMatchObject({
      first_name: "Asha",
      last_name: "Rahman",
      personal_email: "asha.home@example.invalid",
      personal_phone: "+8801712345678",
      work_email: "asha@example.invalid",
      department_id: "d1",
      branch_id: "b1",
      manager_id: null,
      dotted_line_manager_id: null,
    });
    expect(calls[0]?.body).not.toHaveProperty("employee_code");
    expect(calls[1]?.body).toEqual({
      email: "asha@example.invalid",
      display_name: "Asha Rahman",
      employee_id: "e1",
    });
    expect(calls[2]?.body).toEqual({ user_id: "u9", role_id: "r-emp" });
    expect(screen.getByRole("link", { name: "Open profile" })).toBeTruthy();
  });

  it("keeps the employee and points to the Access tab when the account cannot be created", async () => {
    server.use(
      meHandler(admin),
      http.get("*/api/v1/auth/csrf", () => HttpResponse.json({ csrf_token: "t" })),
      http.get("*/api/v1/departments", () => page([])),
      http.get("*/api/v1/branches", () => page([])),
      http.get("*/api/v1/roles", () => page([role({ id: "r-emp", name: "Employee" })])),
      http.post("*/api/v1/employees", () => HttpResponse.json(person, { status: 201 })),
      http.post("*/api/v1/users", () =>
        HttpResponse.json(
          { error: { code: "CONFLICT", message: "x", details: [], request_id: "r" } },
          { status: 409 },
        ),
      ),
    );
    renderApp("/employees/new");
    fireEvent.change(await screen.findByLabelText("First name"), { target: { value: "Asha" } });
    fireEvent.change(screen.getByLabelText("Last name"), { target: { value: "Rahman" } });
    fireEvent.change(screen.getByLabelText("Personal email"), {
      target: { value: "asha@example.invalid" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
    await screen.findByLabelText("Sign-in email");
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "Access level" })).toHaveProperty(
        "value",
        "Employee",
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Add employee" }));
    expect(await screen.findByText(/The sign-in account could not be created/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Access" }).getAttribute("href")).toBe(
      "/employees/e1?tab=access",
    );
  });

  it("offers no access step to someone who cannot create accounts", async () => {
    server.use(
      meHandler({ ...admin, permissions: { "people.employee.create": ["organization"] } }),
      http.get("*/api/v1/departments", () => page([])),
      http.get("*/api/v1/branches", () => page([])),
    );
    renderApp("/employees/new");
    await screen.findByLabelText("First name");
    const steps = screen.getByRole("list", { name: "Steps" });
    expect(within(steps).getAllByRole("listitem")).toHaveLength(2);
    expect(within(steps).queryByText("OrgFlow access")).toBeNull();
  });

  describe("employee code and job title", () => {
    async function toStepTwo(created: { body: unknown }[]) {
      server.use(
        meHandler(admin),
        http.get("*/api/v1/auth/csrf", () => HttpResponse.json({ csrf_token: "t" })),
        http.get("*/api/v1/departments", () => page([department])),
        http.get("*/api/v1/branches", () => page([branch])),
        http.get("*/api/v1/roles", () => page([role({ id: "r-emp", name: "Employee" })])),
        // Manager suggestions for the chosen placement.
        http.get("*/api/v1/departments/d1", () => HttpResponse.json(department)),
        http.get("*/api/v1/employees", () => page([])),
        http.post("*/api/v1/employees", async ({ request }) => {
          created.push({ body: await request.json() });
          return HttpResponse.json(person, { status: 201 });
        }),
      );
      renderApp("/employees/new");
      fireEvent.change(await screen.findByLabelText("First name"), { target: { value: "Asha" } });
      fireEvent.change(screen.getByLabelText("Last name"), { target: { value: "Rahman" } });
      fireEvent.click(screen.getByRole("button", { name: "Continue" }));
      expect(await screen.findByText("E00010")).toBeTruthy();
    }

    async function finish() {
      fireEvent.focus(screen.getByRole("combobox", { name: "Department" }));
      fireEvent.click(await screen.findByRole("option", { name: "Engineering" }));
      fireEvent.focus(screen.getByRole("combobox", { name: "Branch" }));
      fireEvent.click(await screen.findByRole("option", { name: /Dhaka HQ/ }));
      fireEvent.click(screen.getByRole("button", { name: "Continue" }));
      fireEvent.click(await screen.findByRole("checkbox", { name: /Give OrgFlow access/ }));
      fireEvent.click(screen.getByRole("button", { name: "Add employee" }));
    }

    it("sends a typed code only after choosing to enter one, and can go back to automatic", async () => {
      const created: { body: unknown }[] = [];
      await toStepTwo(created);
      fireEvent.click(screen.getByRole("button", { name: "Enter a code myself" }));
      fireEvent.change(screen.getByLabelText("Employee code"), { target: { value: "HR-7" } });
      fireEvent.click(screen.getByRole("button", { name: "Use the automatic code" }));
      expect(screen.getByText("E00010")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Enter a code myself" }));
      expect(screen.getByLabelText("Employee code")).toHaveProperty("value", "");
      fireEvent.change(screen.getByLabelText("Employee code"), { target: { value: "HR-7" } });
      await finish();
      await waitFor(() => expect(created).toHaveLength(1));
      expect(created[0]?.body).toMatchObject({ employee_code: "HR-7" });
    });

    it("offers the organization's job titles and adds a typed new one", async () => {
      const created: { body: unknown }[] = [];
      await toStepTwo(created);
      const title = screen.getByRole("combobox", { name: "Job title" });
      fireEvent.focus(title);
      expect(await screen.findByRole("option", { name: "Software Engineer" })).toBeTruthy();
      fireEvent.change(title, { target: { value: "software engineer" } });
      // An existing title, typed in other letter case, is not offered again as new.
      expect(screen.queryByRole("option", { name: /as a new job title/ })).toBeNull();
      fireEvent.change(title, { target: { value: "Payroll Analyst" } });
      fireEvent.click(
        screen.getByRole("option", { name: 'Add "Payroll Analyst" as a new job title' }),
      );
      expect(title).toHaveProperty("value", "Payroll Analyst");
      await finish();
      await waitFor(() => expect(created).toHaveLength(1));
      expect(created[0]?.body).toMatchObject({ job_title: "Payroll Analyst" });
      expect(created[0]?.body).not.toHaveProperty("employee_code");
    });

    it("keeps a new title typed into the field when focus moves on", async () => {
      const created: { body: unknown }[] = [];
      await toStepTwo(created);
      const title = screen.getByRole("combobox", { name: "Job title" });
      fireEvent.focus(title);
      fireEvent.change(title, { target: { value: "Driver" } });
      fireEvent.blur(title);
      expect(title).toHaveProperty("value", "Driver");
    });
  });
});
