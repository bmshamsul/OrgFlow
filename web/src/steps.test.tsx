/** Multi-step forms check each step before "Continue" (PO decision 2026-12-24 14:43). */
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import {
  emailIssue,
  firstInvalidStep,
  phoneIssue,
  reachableStep,
  validateAccess,
  validateBranchBasics,
  validateBranchLocation,
  validateDepartmentBasics,
  validateDepartmentPlacement,
  validateJob,
  validatePersonal,
} from "./stepValidation";
import { ADMIN, csrf, meHandler, page, renderApp, server, startMockServer } from "./test-utils";

startMockServer();

const ok = { first_name: "Asha", last_name: "", personal_email: "", personal_phone: "" };
const job = { work_email: "", work_phone: "", employee_code: "", job_title: "", joined_on: "" };
const placed = { department: "d1", branch: "b1", manualCode: false };

describe("step rules (the server's rules)", () => {
  it("requires the first name only on the personal step", () => {
    expect(validatePersonal({ ...ok, first_name: "  " })).toEqual({
      first_name: "Enter a first name.",
    });
    expect(validatePersonal(ok)).toEqual({});
  });

  it("checks email, phone and length formats", () => {
    expect(emailIssue("nobody")).toBe("Enter a valid email address.");
    expect(emailIssue("a@b.co")).toBeUndefined();
    expect(phoneIssue("01712345678")).toMatch(/country code/);
    expect(phoneIssue("+880 1712 345678")).toBeUndefined();
    expect(phoneIssue("")).toBeUndefined();
    expect(validatePersonal({ ...ok, first_name: "x".repeat(101) }).first_name).toBe(
      "At most 100 characters.",
    );
    expect(validatePersonal({ ...ok, personal_email: "bad" }).personal_email).toBeTruthy();
  });

  it("requires a department and a branch on the job step, and a well formed manual code", () => {
    expect(validateJob(job, { department: "", branch: "", manualCode: false })).toEqual({
      branch_id: "Choose a branch.",
      department_id: "Choose a department.",
    });
    expect(validateJob(job, placed)).toEqual({});
    expect(validateJob({ ...job, employee_code: "" }, { ...placed, manualCode: true })).toEqual({
      employee_code: "Enter the code, or switch back to the automatic code.",
    });
    expect(
      validateJob({ ...job, employee_code: "-bad" }, { ...placed, manualCode: true }).employee_code,
    ).toBe("Use letters, digits and . _ / - only.");
    expect(
      validateJob({ ...job, employee_code: "E-9/1" }, { ...placed, manualCode: true }),
    ).toEqual({});
    expect(validateJob({ ...job, joined_on: "2026-13-45" }, placed).joined_on).toBeTruthy();
  });

  it("asks for an email and an access level only when access is given", () => {
    expect(validateAccess({ give: false, email: "", roleId: "" })).toEqual({});
    expect(validateAccess({ give: true, email: "", roleId: "" })).toEqual({
      access_email: "Enter an email address to give access.",
      access_role: "Choose an access level.",
    });
  });

  it("checks department and branch steps", () => {
    expect(validateDepartmentBasics({ name: "", code: "", description: "" }).name).toBeTruthy();
    expect(validateDepartmentPlacement("")).toEqual({ parent_id: "Choose the parent department." });
    expect(validateBranchBasics({ name: " ", code: "" }).name).toBeTruthy();
    expect(validateBranchLocation({ city: "", address: "", phone: "123" }).phone).toBeTruthy();
  });

  it("is the same code as the phone's copy", () => {
    const web = readFileSync(resolve(process.cwd(), "src/stepValidation.ts"), "utf8");
    const mobile = readFileSync(
      resolve(process.cwd(), "../mobile/src/admin/stepValidation.ts"),
      "utf8",
    );
    const plain = (text: string) =>
      text
        .replace(/\/\*\*\n \* (Mirror of[^\n]*\n \* )?Per-step checks/, "/**\n * Per-step checks")
        .replace('from "../strings"', 'from "./strings"');
    expect(plain(mobile)).toBe(plain(web));
  });

  it("allows jumping forward only up to the first invalid step", () => {
    expect(firstInvalidStep([true, false, true])).toBe(2);
    expect(firstInvalidStep([true, true])).toBe(0);
    expect(reachableStep(3, [true, false, true])).toBe(2);
    expect(reachableStep(3, [true, true, true])).toBe(3);
    expect(reachableStep(1, [false, true])).toBe(1);
  });
});

// --- add employee ---------------------------------------------------------------------------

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
const created = {
  id: "e1",
  employee_code: "E100",
  first_name: "Asha",
  last_name: "",
  full_name: "Asha",
  job_title: "",
  work_email: "",
  work_phone: "",
  department: { id: "d1", name: "Engineering" },
  branch: { id: "b1", name: "Dhaka HQ" },
  manager: null,
  status: "active",
  joined_on: null,
  left_on: null,
  reports_count: 0,
};
const maker = {
  ...ADMIN,
  modules: [...ADMIN.modules, { key: "people", features: [] }],
  permissions: { ...ADMIN.permissions, "people.employee.create": ["organization"] },
};
const failure = (field: string, message: string) =>
  HttpResponse.json(
    {
      error: {
        code: "VALIDATION_ERROR",
        message: "Check the form.",
        details: [{ field, code: "INVALID", message }],
        request_id: "r",
      },
    },
    { status: 400 },
  );
const next = () => fireEvent.click(screen.getByRole("button", { name: "Continue" }));
const steps = () => within(screen.getByRole("list", { name: "Steps" }));

function arrange(post?: () => Response) {
  const sent: unknown[] = [];
  server.use(
    meHandler(maker),
    csrf,
    http.get("*/api/v1/departments", () => page([department])),
    http.get("*/api/v1/branches", () => page([branch])),
    http.get("*/api/v1/employees", () => page([])),
    http.post("*/api/v1/employees", async ({ request }) => {
      sent.push(await request.json());
      return post ? post() : HttpResponse.json(created, { status: 201 });
    }),
  );
  return sent;
}
async function choosePlacement() {
  fireEvent.click(await screen.findByRole("combobox", { name: "Department" }));
  fireEvent.click(await screen.findByRole("option", { name: "Engineering" }));
  fireEvent.click(screen.getByRole("combobox", { name: "Branch" }));
  fireEvent.click(await screen.findByRole("option", { name: /Dhaka HQ/ }));
}

describe("add employee: each step is checked before Continue", () => {
  it("marks the required fields", async () => {
    arrange();
    renderApp("/employees/new");
    const first = await screen.findByLabelText("First name");
    expect(first.getAttribute("aria-required")).toBe("true");
    expect(
      document.querySelector('label[for="' + first.id + '"]')?.getAttribute("data-required"),
    ).toBe("true");
    expect(screen.getByLabelText("Last name").getAttribute("aria-required")).toBeNull();
  });

  it("stays on an empty step 1, names the missing field and focuses it", async () => {
    arrange();
    renderApp("/employees/new");
    const first = await screen.findByLabelText("First name");
    next();
    expect(await screen.findByText("Enter a first name.")).toBeTruthy();
    expect(first.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByText("Step 1 of 2")).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(first));
  });

  it("does not move on with a malformed email, and moves on once it is fixed", async () => {
    arrange();
    renderApp("/employees/new");
    fireEvent.change(await screen.findByLabelText("First name"), { target: { value: "Asha" } });
    fireEvent.change(screen.getByLabelText("Personal email"), { target: { value: "nobody" } });
    next();
    expect(await screen.findByText("Enter a valid email address.")).toBeTruthy();
    expect(screen.getByText("Step 1 of 2")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Personal email"), { target: { value: "a@b.co" } });
    expect(screen.queryByText("Enter a valid email address.")).toBeNull();
    next();
    expect(await screen.findByText("Step 2 of 2")).toBeTruthy();
  });

  it("needs a department and a branch on step 2, then saves without any error", async () => {
    const sent = arrange();
    renderApp("/employees/new");
    fireEvent.change(await screen.findByLabelText("First name"), { target: { value: "Asha" } });
    next();
    await screen.findByText("Step 2 of 2");
    fireEvent.click(screen.getByRole("button", { name: "Add employee" }));
    expect(await screen.findByText("Choose a branch.")).toBeTruthy();
    expect(screen.getByText("Choose a department.")).toBeTruthy();
    expect(sent).toHaveLength(0);
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("combobox", { name: "Branch" })),
    );
    await choosePlacement();
    expect(screen.queryByText("Choose a branch.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add employee" }));
    expect(await screen.findByText("Asha was added")).toBeTruthy();
    expect(sent).toHaveLength(1);
  });

  it("shows a step as complete only when it is valid, and limits jumps ahead", async () => {
    arrange();
    renderApp("/employees/new");
    fireEvent.change(await screen.findByLabelText("First name"), { target: { value: "Asha" } });
    // Step 2 is not valid yet: jumping to it is allowed (it is the first invalid one) ...
    fireEvent.click(steps().getByRole("button", { name: /Job and placement/ }));
    expect(await screen.findByText("Step 2 of 2")).toBeTruthy();
    // ... and back to step 1 shows step 1 complete while step 2 still is not.
    fireEvent.click(steps().getByRole("button", { name: /Personal/ }));
    expect(await screen.findByText("Step 1 of 2")).toBeTruthy();
    const items = steps().getAllByRole("listitem");
    expect(items[0]?.className).toContain("step-current");
    expect(items[1]?.className).not.toContain("step-done");
    // Clearing the name makes step 1 invalid: going forward lands on step 1 with its problem.
    fireEvent.change(screen.getByLabelText("First name"), { target: { value: "" } });
    fireEvent.click(steps().getByRole("button", { name: /Job and placement/ }));
    expect(await screen.findByText("Enter a first name.")).toBeTruthy();
    expect(screen.getByText("Step 1 of 2")).toBeTruthy();
  });

  it("maps a server error on the final save back to its step and focuses the field", async () => {
    arrange(() => failure("personal_email", "Enter a valid email address (server)."));
    renderApp("/employees/new");
    fireEvent.change(await screen.findByLabelText("First name"), { target: { value: "Asha" } });
    next();
    await screen.findByText("Step 2 of 2");
    await choosePlacement();
    fireEvent.click(screen.getByRole("button", { name: "Add employee" }));
    expect(await screen.findByText("Enter a valid email address (server).")).toBeTruthy();
    expect(screen.getByText("Step 1 of 2")).toBeTruthy();
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByLabelText("Personal email")),
    );
  });

  it("says a typed employee code is taken before saving", async () => {
    const sent = arrange();
    server.use(http.get("*/api/v1/employees", () => page([{ ...created, employee_code: "E-7" }])));
    renderApp("/employees/new");
    fireEvent.change(await screen.findByLabelText("First name"), { target: { value: "Asha" } });
    next();
    await screen.findByText("Step 2 of 2");
    fireEvent.click(screen.getByRole("button", { name: "Enter a code myself" }));
    fireEvent.change(screen.getByLabelText("Employee code"), { target: { value: "e-7" } });
    await choosePlacement();
    fireEvent.click(screen.getByRole("button", { name: "Add employee" }));
    expect(await screen.findByText("This employee code is already in use.")).toBeTruthy();
    expect(sent).toHaveLength(0);
    expect(screen.getByText("Step 2 of 2")).toBeTruthy();
  });
});

// --- department and branch ------------------------------------------------------------------

describe("add department and branch: each step is checked", () => {
  const manager = {
    ...ADMIN,
    permissions: {
      ...ADMIN.permissions,
      "organization.department.manage": ["organization"],
      "organization.branch.manage": ["organization"],
    },
  };

  it("department: name first, then the parent", async () => {
    server.use(
      meHandler(manager),
      csrf,
      http.get("*/api/v1/departments", () => page([department])),
    );
    renderApp("/departments/new");
    const name = await screen.findByLabelText("Name");
    expect(name.getAttribute("aria-required")).toBe("true");
    next();
    expect(await screen.findByText("Enter a name for the department.")).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(name));
    fireEvent.change(name, { target: { value: "Finance" } });
    next();
    expect(await screen.findByText("Step 2 of 3")).toBeTruthy();
    next();
    expect(await screen.findByText("Choose the parent department.")).toBeTruthy();
    expect(screen.getByText("Step 2 of 3")).toBeTruthy();
  });

  it("branch: name first, then a well formed phone", async () => {
    server.use(
      meHandler(manager),
      csrf,
      http.get("*/api/v1/branches", () => page([branch])),
    );
    renderApp("/branches/new");
    await screen.findByLabelText("Name");
    next();
    expect(await screen.findByText("Enter a name for the branch.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Chattogram" } });
    next();
    expect(await screen.findByText("Step 2 of 2")).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox", { name: "Phone" }), { target: { value: "12" } });
    fireEvent.click(screen.getByRole("button", { name: "Create branch" }));
    expect(await screen.findByText(/country code/)).toBeTruthy();
  });
});
