/** Reporting line with a dotted-line manager, personal contact, branch head and inline "add new". */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";

import { ManagerPicker } from "./components/ManagerPicker";
import { SessionProvider } from "./session";
import { ADMIN, meHandler, renderApp, server, startMockServer } from "./test-utils";

startMockServer();

const listOf = (results: unknown[]) =>
  HttpResponse.json({ count: results.length, page: 1, page_size: 100, results });
const csrf = http.get("*/api/v1/auth/csrf", () => HttpResponse.json({ csrf_token: "t" }));

const sales = {
  id: "d1",
  name: "Sales",
  code: "",
  description: "",
  parent_id: null,
  head_id: null,
  is_active: true,
  can_manage: true,
};
const dhaka = {
  id: "b1",
  name: "Dhaka HQ",
  code: "",
  city: "Dhaka",
  country: "BD",
  address: "",
  phone: "",
  head_id: null,
  is_active: true,
  can_manage: true,
};
const chittagong = { ...dhaka, id: "b2", name: "Chittagong", city: "Chittagong" };

const suggested = (id: string, name: string) => ({
  id,
  employee_code: id.toUpperCase(),
  full_name: name,
  job_title: "Manager",
  department: { id: "d1", name: "Sales" },
  branch: { id: "b2", name: "Chittagong" },
});

const employee = (over: Record<string, unknown> = {}) => ({
  id: "e1",
  employee_code: "E100",
  first_name: "Asha",
  last_name: "Rahman",
  full_name: "Asha Rahman",
  job_title: "Sales manager",
  work_email: "asha@example.invalid",
  work_phone: "",
  department: { id: "d1", name: "Sales" },
  branch: { id: "b2", name: "Chittagong" },
  manager: null,
  dotted_line_manager: null,
  status: "active",
  joined_on: null,
  left_on: null,
  reports_count: 0,
  can_update: true,
  can_transfer: true,
  can_deactivate: true,
  ...over,
});

const creator = {
  ...ADMIN,
  modules: [...ADMIN.modules, { key: "people", features: [] }],
  permissions: {
    ...ADMIN.permissions,
    "people.employee.view": ["organization"],
    "people.employee.create": ["organization"],
    "organization.department.manage": ["organization"],
    "organization.branch.manage": ["organization"],
  },
};

function inProviders(node: React.ReactNode) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <SessionProvider>
        <MemoryRouter>{node}</MemoryRouter>
      </SessionProvider>
    </QueryClientProvider>,
  );
}

describe("manager picker", () => {
  it("lists the server's suggestions with the reason and asks for the right placement", async () => {
    const asked: string[] = [];
    server.use(
      meHandler(creator),
      http.get("*/api/v1/departments", () => listOf([sales])),
      http.get("*/api/v1/branches", () => listOf([dhaka, chittagong])),
      http.get("*/api/v1/employees/manager-suggestions", ({ request }) => {
        asked.push(new URL(request.url).search);
        return HttpResponse.json({
          line: [
            { employee: suggested("m1", "Chitra Head"), reason: "branch_head" },
            { employee: suggested("m3", "Tariq Lead"), reason: "team_manager" },
            { employee: suggested("m5", "Pia Parent"), reason: "parent_department_head" },
          ],
          dotted_line: [{ employee: suggested("m2", "Hasan Office"), reason: "department_head" }],
          recommended: { manager_id: "m1", dotted_line_manager_id: "m2" },
        });
      }),
      http.get("*/api/v1/employees", () => listOf([])),
    );
    inProviders(
      <ManagerPicker
        label="Reports to"
        value={null}
        onChange={() => undefined}
        departmentId="d1"
        branchId="b2"
        exclude="self"
      />,
    );
    fireEvent.focus(screen.getByRole("combobox", { name: "Reports to" }));
    await screen.findByRole("option", { name: /Chitra Head/ });
    const list = screen.getByRole("listbox", { name: "Reports to" });
    expect(within(list).getByText("Branch head, Chittagong")).toBeTruthy();
    expect(within(list).getByText("Manages most of Sales in Chittagong")).toBeTruthy();
    expect(within(list).getByText("Head of parent department")).toBeTruthy();
    expect(within(list).getByText("Suggested")).toBeTruthy();
    expect(asked[0]).toContain("department=d1");
    expect(asked[0]).toContain("branch=b2");
    expect(asked[0]).toContain("employee=self");
  });
});

describe("add employee: reporting line", () => {
  const byBranch = (url: URL) => url.searchParams.get("branch");
  function arrange(created: unknown[]) {
    server.use(
      meHandler(creator),
      csrf,
      http.get("*/api/v1/departments", () => listOf([sales])),
      http.get("*/api/v1/branches", () => listOf([dhaka, chittagong])),
      http.get("*/api/v1/employees/manager-suggestions", ({ request }) => {
        if (byBranch(new URL(request.url)) === "b2")
          return HttpResponse.json({
            line: [
              { employee: suggested("m1", "Chitra Head"), reason: "branch_head" },
              { employee: suggested("m3", "Tariq Lead"), reason: "team_manager" },
            ],
            dotted_line: [{ employee: suggested("m2", "Hasan Office"), reason: "department_head" }],
            recommended: { manager_id: "m1", dotted_line_manager_id: "m2" },
          });
        return HttpResponse.json({
          line: [{ employee: suggested("m4", "Dina Dhaka"), reason: "department_head_here" }],
          dotted_line: [],
          recommended: { manager_id: "m4", dotted_line_manager_id: null },
        });
      }),
      http.get("*/api/v1/employees", () => listOf([])),
      http.post("*/api/v1/employees", async ({ request }) => {
        created.push(await request.json());
        return HttpResponse.json(employee(), { status: 201 });
      }),
    );
  }
  const pick = async (name: string, option: RegExp) => {
    fireEvent.focus(screen.getByRole("combobox", { name }));
    fireEvent.click(await screen.findByRole("option", { name: option }));
  };
  const valueOf = (name: string) =>
    (screen.getByRole("combobox", { name }) as HTMLInputElement).value;

  async function toPlacement() {
    renderApp("/employees/new");
    fireEvent.change(await screen.findByLabelText("First name"), { target: { value: "Asha" } });
    fireEvent.change(screen.getByLabelText("Last name"), { target: { value: "Rahman" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await screen.findByText("E00010");
    await pick("Department", /^Sales/);
    await pick("Branch", /Chittagong/);
  }

  it("preselects the recommended manager and dotted-line manager and says so", async () => {
    const created: unknown[] = [];
    arrange(created);
    await toPlacement();
    await waitFor(() => expect(valueOf("Reports to")).toBe("Chitra Head"));
    expect(valueOf("Dotted-line manager (optional)")).toBe("Hasan Office");
    expect(screen.getAllByText(/Suggested from the organization's hierarchy/)).toHaveLength(2);
    expect(screen.getByText(/approvals and access follow Reports to only/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add employee" }));
    await waitFor(() => expect(created).toHaveLength(1));
    expect(created[0]).toMatchObject({
      department_id: "d1",
      branch_id: "b2",
      manager_id: "m1",
      dotted_line_manager_id: "m2",
    });
  });

  it("updates suggestions when the placement changes but never overwrites a chosen manager", async () => {
    const created: unknown[] = [];
    arrange(created);
    await toPlacement();
    await waitFor(() => expect(valueOf("Reports to")).toBe("Chitra Head"));
    // The user picks another manager; the dotted-line manager stays a suggestion.
    await pick("Reports to", /Tariq Lead/);
    expect(valueOf("Reports to")).toBe("Tariq Lead");
    await pick("Branch", /Dhaka HQ/);
    await waitFor(() => expect(valueOf("Dotted-line manager (optional)")).toBe(""));
    expect(valueOf("Reports to")).toBe("Tariq Lead");
    fireEvent.click(screen.getByRole("button", { name: "Add employee" }));
    await waitFor(() => expect(created).toHaveLength(1));
    expect(created[0]).toMatchObject({
      branch_id: "b1",
      manager_id: "m3",
      dotted_line_manager_id: null,
    });
  });

  it("follows the suggestion to the new placement while nothing was chosen", async () => {
    const created: unknown[] = [];
    arrange(created);
    await toPlacement();
    await waitFor(() => expect(valueOf("Reports to")).toBe("Chitra Head"));
    await pick("Branch", /Dhaka HQ/);
    await waitFor(() => expect(valueOf("Reports to")).toBe("Dina Dhaka"));
    // Clearing is a choice too: it stays empty.
    fireEvent.click(screen.getByRole("button", { name: "Clear Reports to" }));
    await pick("Branch", /Chittagong/);
    await waitFor(() => expect(valueOf("Dotted-line manager (optional)")).toBe("Hasan Office"));
    expect(valueOf("Reports to")).toBe("");
  });
});

describe("add new department or branch inline", () => {
  function arrange(opts: { me: typeof creator; departments: unknown[]; branches: unknown[] }) {
    const calls: { path: string; body: unknown }[] = [];
    const departments = [...opts.departments];
    const branches = [...opts.branches];
    server.use(
      meHandler(opts.me),
      csrf,
      http.get("*/api/v1/departments", () => listOf(departments)),
      http.get("*/api/v1/branches", () => listOf(branches)),
      http.post("*/api/v1/departments", async ({ request }) => {
        const body = (await request.json()) as { name: string };
        calls.push({ path: "departments", body });
        const made = { ...sales, id: "d9", name: body.name };
        departments.push(made);
        return HttpResponse.json(made, { status: 201 });
      }),
      http.post("*/api/v1/branches", async ({ request }) => {
        const body = (await request.json()) as { name: string };
        calls.push({ path: "branches", body });
        const made = { ...dhaka, id: "b9", name: body.name };
        branches.push(made);
        return HttpResponse.json(made, { status: 201 });
      }),
      http.get("*/api/v1/employees", () => listOf([])),
    );
    return calls;
  }
  async function toPlacement() {
    renderApp("/employees/new");
    fireEvent.change(await screen.findByLabelText("First name"), { target: { value: "Asha" } });
    fireEvent.change(screen.getByLabelText("Last name"), { target: { value: "Rahman" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await screen.findByText("E00010");
  }
  const type = (name: string, text: string) => {
    const box = screen.getByRole("combobox", { name });
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: text } });
  };

  it("adds a department from the department field and selects it", async () => {
    const calls = arrange({ me: creator, departments: [sales], branches: [dhaka] });
    await toPlacement();
    type("Department", "Platform");
    fireEvent.click(
      await screen.findByRole("option", { name: 'Add "Platform" as a new department' }),
    );
    const dialog = await screen.findByRole("dialog", { name: "New department" });
    expect(within(dialog).getByLabelText("Name")).toHaveProperty("value", "Platform");
    fireEvent.click(within(dialog).getByRole("button", { name: "Add and use" }));
    await waitFor(() =>
      expect((screen.getByRole("combobox", { name: "Department" }) as HTMLInputElement).value).toBe(
        "Platform",
      ),
    );
    expect(calls).toEqual([{ path: "departments", body: { name: "Platform", parent_id: null } }]);
    // The step did not move on: the dialog's form is separate from the page form.
    expect(screen.getByRole("combobox", { name: "Branch" })).toBeTruthy();
  });

  it("adds a department under a parent", async () => {
    const calls = arrange({ me: creator, departments: [sales], branches: [dhaka] });
    await toPlacement();
    type("Department", "Retail");
    fireEvent.click(
      await screen.findByRole("option", { name: 'Add "Retail" as a new department' }),
    );
    const dialog = await screen.findByRole("dialog", { name: "New department" });
    fireEvent.focus(within(dialog).getByRole("combobox", { name: "Parent department (optional)" }));
    fireEvent.click(await screen.findByRole("option", { name: "Sales" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Add and use" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]?.body).toEqual({ name: "Retail", parent_id: "d1" });
  });

  it("adds a branch with city and the organization's country", async () => {
    const calls = arrange({ me: creator, departments: [sales], branches: [dhaka] });
    await toPlacement();
    type("Branch", "Sylhet");
    fireEvent.click(await screen.findByRole("option", { name: 'Add "Sylhet" as a new branch' }));
    const dialog = await screen.findByRole("dialog", { name: "New branch" });
    fireEvent.change(within(dialog).getByLabelText("City"), { target: { value: "Sylhet" } });
    await waitFor(() =>
      expect(
        (within(dialog).getByRole("combobox", { name: "Country" }) as HTMLInputElement).value,
      ).toBe("Bangladesh"),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Add and use" }));
    await waitFor(() =>
      expect((screen.getByRole("combobox", { name: "Branch" }) as HTMLInputElement).value).toBe(
        "Sylhet",
      ),
    );
    expect(calls).toEqual([
      { path: "branches", body: { name: "Sylhet", city: "Sylhet", country: "BD" } },
    ]);
  });

  it("offers no add row without the right to manage departments and branches", async () => {
    arrange({
      me: {
        ...creator,
        permissions: {
          "people.employee.create": ["organization"],
          "people.employee.view": ["organization"],
        },
      } as typeof creator,
      departments: [sales],
      branches: [dhaka],
    });
    await toPlacement();
    type("Department", "Platform");
    await screen.findByRole("combobox", { name: "Department" });
    expect(screen.queryByRole("option", { name: /as a new/ })).toBeNull();
    expect(
      within(screen.getByRole("listbox", { name: "Department" })).queryByText(/Add "/),
    ).toBeNull();
  });

  it("offers it for the parent department of a new department too", async () => {
    arrange({ me: creator, departments: [sales], branches: [dhaka] });
    renderApp("/departments/new");
    fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Retail" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    type("Parent department", "Group");
    expect(
      await screen.findByRole("option", { name: 'Add "Group" as a new department' }),
    ).toBeTruthy();
  });
});

describe("branch head", () => {
  const manager = {
    ...creator,
    permissions: { ...creator.permissions },
  };
  it("shows the head and saves a new one", async () => {
    const bodies: unknown[] = [];
    server.use(
      meHandler(manager),
      csrf,
      http.get("*/api/v1/branches/b2", () => HttpResponse.json({ ...chittagong, head_id: "m1" })),
      http.get("*/api/v1/employees/m1", () =>
        HttpResponse.json(employee({ id: "m1", full_name: "Chitra Head" })),
      ),
      http.get("*/api/v1/employees", () =>
        listOf([employee({ id: "m3", full_name: "Tariq Lead" })]),
      ),
      http.patch("*/api/v1/branches/b2", async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json({ ...chittagong, head_id: "m3" });
      }),
    );
    renderApp("/branches/b2?tab=details");
    const head = await screen.findByRole("link", { name: "Chitra Head" });
    expect(head.getAttribute("href")).toBe("/employees/m1");
    fireEvent.click(screen.getByRole("button", { name: "Edit details" }));
    const picker = await screen.findByRole("combobox", { name: "Branch head" });
    await waitFor(() => expect((picker as HTMLInputElement).value).toBe("Chitra Head"));
    fireEvent.focus(picker);
    fireEvent.click(await screen.findByRole("option", { name: /Tariq Lead/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({ name: "Chittagong", head_id: "m3" });
  });

  it("can be set in the add-branch flow", async () => {
    const bodies: unknown[] = [];
    server.use(
      meHandler(manager),
      csrf,
      http.get("*/api/v1/employees", () =>
        listOf([employee({ id: "m3", full_name: "Tariq Lead" })]),
      ),
      http.post("*/api/v1/branches", async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json({ ...chittagong, id: "b7" }, { status: 201 });
      }),
    );
    renderApp("/branches/new");
    fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Sylhet" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    const picker = await screen.findByRole("combobox", { name: "Branch head" });
    fireEvent.focus(picker);
    fireEvent.click(await screen.findByRole("option", { name: /Tariq Lead/ }));
    fireEvent.click(screen.getByRole("button", { name: "Create branch" }));
    await screen.findByRole("heading", { name: "Branch created" });
    expect(bodies[0]).toMatchObject({ name: "Sylhet", head_id: "m3" });
  });
});

describe("profile: personal contact and dotted line", () => {
  const editor = {
    ...creator,
    permissions: { ...creator.permissions, "people.employee.update": ["organization"] },
  };

  it("shows and edits personal contact only when the server sent it", async () => {
    const bodies: unknown[] = [];
    server.use(
      meHandler(editor),
      csrf,
      http.get("*/api/v1/employees", () => listOf([])),
      http.get("*/api/v1/employees/e1", () =>
        HttpResponse.json(
          employee({
            personal_email: "asha.home@example.invalid",
            personal_phone: "+8801712345678",
          }),
        ),
      ),
      http.patch("*/api/v1/employees/e1", async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json(
          employee({
            personal_email: "asha.new@example.invalid",
            personal_phone: "+8801712345678",
          }),
        );
      }),
    );
    renderApp("/employees/e1");
    expect(await screen.findByRole("heading", { name: "Personal contact" })).toBeTruthy();
    expect(screen.getByText("asha.home@example.invalid")).toBeTruthy();
    expect(screen.getByText("+880 1712345678")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Edit\s*Personal contact$/ }));
    fireEvent.change(screen.getByLabelText("Personal email"), {
      target: { value: "asha.new@example.invalid" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toEqual({
      personal_email: "asha.new@example.invalid",
      personal_phone: "+8801712345678",
    });
  });

  it("hides the section when the caller may not see personal contact", async () => {
    server.use(
      meHandler(editor),
      http.get("*/api/v1/employees", () => listOf([])),
      http.get("*/api/v1/employees/e1", () => HttpResponse.json(employee())),
    );
    renderApp("/employees/e1");
    await screen.findByRole("heading", { name: "Contact" });
    expect(screen.queryByRole("heading", { name: "Personal contact" })).toBeNull();
  });

  it("shows the dotted-line manager in the header and edits the reporting line", async () => {
    const bodies: unknown[] = [];
    const placed = employee({
      manager: { id: "m1", employee_code: "M1", full_name: "Chitra Head" },
      dotted_line_manager: { id: "m2", employee_code: "M2", full_name: "Hasan Office" },
    });
    server.use(
      meHandler(editor),
      csrf,
      http.get("*/api/v1/employees", () => listOf([])),
      http.get("*/api/v1/employees/e1", () => HttpResponse.json(placed)),
      http.patch("*/api/v1/employees/e1", async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json({ ...placed, dotted_line_manager: null });
      }),
    );
    renderApp("/employees/e1?tab=job");
    expect(await screen.findByRole("link", { name: "Dotted line to Hasan Office" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Dotted-line manager" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Edit\s*Reporting line$/ }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Clear Dotted-line manager (optional)" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toEqual({ manager_id: "m1", dotted_line_manager_id: null });
  });
});

describe("access levels: personal contact right", () => {
  const manager = {
    ...ADMIN,
    permissions: { ...ADMIN.permissions, "accounts.role.manage": ["organization"] },
  };
  const permission = (code: string, sensitive = false) => ({
    code,
    module: code.split(".")[0] ?? "",
    description: code,
    category: "management",
    sensitive,
    organization_only: false,
    label: code,
    module_label: "People",
    allowed_scopes: ["own", "reports", "department", "branch", "organization"],
    group: "People",
    order: 1,
  });

  it("grants the sensitive right from the HR template and explains a refusal", async () => {
    let body: { grants: { permission: string; scope: string }[] } | null = null;
    server.use(
      meHandler(manager),
      csrf,
      http.get("*/api/v1/permissions", () =>
        listOf([
          permission("people.employee.view"),
          permission("people.employee.view_personal", true),
        ]),
      ),
      http.post("*/api/v1/roles", async ({ request }) => {
        body = (await request.json()) as typeof body;
        return HttpResponse.json(
          { error: { code: "PERMISSION_DENIED", message: "x", details: [], request_id: "r" } },
          { status: 403 },
        );
      }),
    );
    renderApp("/roles/new");
    fireEvent.click(await screen.findByLabelText(/^HR officer/));
    // Not an Owner: the right is locked with a note, and the server decides.
    const box = await screen.findByRole("checkbox", { name: "people.employee.view_personal" });
    expect(box).toHaveProperty("checked", true);
    expect(box).toHaveProperty("disabled", true);
    expect(screen.getByText(/Only an Owner can give this/)).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain("see their personal email and phone");
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "HR" } });
    fireEvent.click(screen.getByRole("button", { name: "Create access level" }));
    expect(await screen.findByText(/Only an Owner can give rights to payroll/)).toBeTruthy();
    expect(body!.grants).toContainEqual({
      permission: "people.employee.view_personal",
      scope: "organization",
    });
  });
});
