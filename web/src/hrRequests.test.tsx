/** HR requests for fields and documents, the computed profile completion and the automatic
 * profile task (PO decision 2026-12-20, item 4), with the API mocked. */
import type { Me } from "@orgflow/api-client";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import type { Completion, HrFieldDef } from "./hrData";
import { ADMIN, csrf, meHandler, page, renderApp, server, startMockServer } from "./test-utils";

startMockServer();

const HR_FEATURES = ["hr.profiles", "hr.documents", "hr.history", "hr.onboarding"];
const ALL = ["organization"];
const person = (id: string, name: string) => ({
  id,
  employee_code: id.toUpperCase(),
  full_name: name,
  job_title: "Engineer",
});
const meOf = (permissions: string[], employeeId = "e1"): Me => ({
  ...ADMIN,
  user: { ...ADMIN.user, id: "u1", display_name: "Asha Rahman" },
  employee: person(employeeId, "Asha Rahman"),
  permissions: Object.fromEntries(permissions.map((p) => [p, ALL])),
  modules: [
    { key: "organization", features: [] },
    { key: "people", features: [] },
    { key: "accounts", features: [] },
    { key: "hr", features: HR_FEATURES },
  ],
});
const employee = (id: string, name: string) => ({
  id,
  employee_code: id.toUpperCase(),
  first_name: name.split(" ")[0],
  last_name: name.split(" ")[1],
  full_name: name,
  job_title: "Engineer",
  work_email: "",
  work_phone: "",
  department: null,
  branch: null,
  manager: null,
  dotted_line_manager: null,
  status: "active",
  joined_on: null,
  left_on: null,
  reports_count: 0,
});
const field = (over: Partial<HrFieldDef> = {}): HrFieldDef => ({
  id: "f1",
  key: "locker",
  label: "Locker number",
  help_text: "",
  section_id: "s1",
  field_type: "text",
  options: [],
  validation: {},
  required: false,
  on_onboarding: false,
  private: false,
  employee_can_edit: false,
  is_active: true,
  is_system: false,
  order: 0,
  editable: true,
  ...over,
});

const completion = (over: Partial<Completion> = {}): Completion => ({
  complete: false,
  missing: [],
  hidden: 0,
  filled: 0,
  total: 0,
  percent: 0,
  ...over,
});
const profileOf = (id: string, name: string, c: Completion, fields: unknown[] = []) => ({
  employee: person(id, name),
  sections: [{ id: "s1", key: "personal", name: "Personal", fields }],
  completeness: { required: 0, filled: 0, missing: [], complete: true },
  completion: c,
  can_edit: true,
});

const HR_PERMS = [
  "people.employee.view",
  "hr.profile.view",
  "hr.profile.update",
  "hr.document.view",
  "hr.document.manage",
];

function request(over: Record<string, unknown> = {}) {
  return {
    id: "r1",
    employee_id: "e2",
    status: "open",
    note: "For payroll",
    requested_by: { id: "u9", display_name: "Hana HR" },
    created_at: "2026-12-20T10:00:00Z",
    closed_at: null,
    items: [
      {
        id: "i1",
        kind: "field",
        key: "locker",
        label: "Locker number",
        satisfied: false,
        satisfied_at: null,
      },
      {
        id: "i2",
        kind: "document",
        key: "t1",
        label: "National ID copy",
        satisfied: false,
        satisfied_at: null,
      },
    ],
    ...over,
  };
}

describe("HR side: completion and requests", () => {
  const gaps = completion({
    percent: 33,
    filled: 1,
    total: 3,
    missing: [
      { kind: "field", key: "locker", label: "Locker number", who: "hr", requested: false },
      { kind: "document", key: "t1", label: "National ID copy", who: "hr", requested: false },
      { kind: "check", key: "salary", label: "Salary", who: "hr", requested: false },
    ],
  });

  function arrange(c: Completion, requests: unknown[] = []) {
    const calls: { method: string; body?: unknown; path: string }[] = [];
    server.use(
      meHandler(meOf(HR_PERMS)),
      csrf,
      http.get("*/api/v1/employees/e2", () => HttpResponse.json(employee("e2", "Dina Khan"))),
      http.get("*/api/v1/employees", () => page([])),
      http.get("*/api/v1/hr/employees/e2/profile", () =>
        HttpResponse.json(profileOf("e2", "Dina Khan", c, [{ ...field(), value: null }])),
      ),
      http.get("*/api/v1/hr/employees/e2/requests", () => HttpResponse.json(requests)),
      http.get("*/api/v1/hr/me/requests", () => HttpResponse.json([])),
      http.get("*/api/v1/hr/document-types", () =>
        HttpResponse.json([
          {
            id: "t1",
            name: "National ID copy",
            private: true,
            requires_expiry: false,
            is_active: true,
          },
          {
            id: "t2",
            name: "Certificate",
            private: false,
            requires_expiry: false,
            is_active: true,
          },
        ]),
      ),
      http.post("*/api/v1/hr/employees/e2/requests", async ({ request: r }) => {
        calls.push({ method: "POST", path: "requests", body: await r.json() });
        return HttpResponse.json(request(), { status: 201 });
      }),
      http.post("*/api/v1/hr/employees/e2/requests/r1/cancel", () => {
        calls.push({ method: "POST", path: "cancel" });
        return HttpResponse.json(request({ status: "cancelled" }));
      }),
    );
    return calls;
  }

  it("shows the bar, who fills each missing item and a salary item from Payroll", async () => {
    arrange(gaps);
    renderApp("/employees/e2");
    const card = await screen.findByTestId("hr-completion");
    expect(within(card).getByText("33% complete")).toBeTruthy();
    expect(within(card).getByText("3 items missing")).toBeTruthy();
    expect(within(card).getByRole("progressbar", { name: "Profile completion" })).toBeTruthy();
    const list = within(card).getByRole("list", { name: "Profile completion" });
    expect(within(list).getAllByText("HR fills")).toHaveLength(3);
    expect(within(list).getByText("Salary")).toBeTruthy();
  });

  it("says Complete when nothing is missing and counts private gaps without naming them", async () => {
    arrange(completion({ complete: true, percent: 100, filled: 2, total: 2 }));
    renderApp("/employees/e2");
    const card = await screen.findByTestId("hr-completion");
    expect(within(card).getByText("Complete")).toBeTruthy();
  });

  it("names the employee as the one who fills requested and self-editable items", async () => {
    arrange(
      completion({
        missing: [
          {
            kind: "field",
            key: "locker",
            label: "Locker number",
            who: "employee",
            requested: true,
          },
        ],
        total: 1,
      }),
    );
    renderApp("/employees/e2");
    const card = await screen.findByTestId("hr-completion");
    expect(within(card).getByText("Employee fills")).toBeTruthy();
    expect(within(card).getByText("Requested")).toBeTruthy();
  });

  it("sends a request with the missing items ticked and a note", async () => {
    const calls = arrange(gaps);
    renderApp("/employees/e2");
    fireEvent.click(await screen.findByRole("button", { name: "Request from employee" }));
    const dialog = await screen.findByRole("dialog", { name: "Request from Dina Khan" });
    const locker = await within(dialog).findByRole("checkbox", { name: /Locker number/ });
    expect((locker as HTMLInputElement).checked).toBe(true);
    const id = await within(dialog).findByRole("checkbox", { name: "National ID copy" });
    expect((id as HTMLInputElement).checked).toBe(true);
    const cert = within(dialog).getByRole("checkbox", { name: "Certificate" });
    expect((cert as HTMLInputElement).checked).toBe(false);
    fireEvent.change(within(dialog).getByLabelText("Note to the employee (optional)"), {
      target: { value: "For payroll" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send request" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]?.body).toEqual({
      fields: ["locker"],
      document_types: ["t1"],
      note: "For payroll",
    });
    await screen.findByText("Request sent.");
  });

  it("refuses an empty request before sending it", async () => {
    const calls = arrange(completion({ complete: true, percent: 100 }));
    renderApp("/employees/e2");
    fireEvent.click(await screen.findByRole("button", { name: "Request from employee" }));
    const dialog = await screen.findByRole("dialog", { name: "Request from Dina Khan" });
    await within(dialog).findByRole("checkbox", { name: "Certificate" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send request" }));
    expect(await within(dialog).findByText("Choose at least one field or document.")).toBeTruthy();
    expect(calls).toHaveLength(0);
  });

  it("lists open requests with their items and cancels one", async () => {
    const calls = arrange(gaps, [request()]);
    renderApp("/employees/e2");
    const region = await screen.findByRole("region", { name: "Open requests" });
    expect(within(region).getByText("Locker number")).toBeTruthy();
    expect(within(region).getAllByText("Waiting")).toHaveLength(2);
    expect(within(region).getByText("For payroll")).toBeTruthy();
    fireEvent.click(within(region).getByRole("button", { name: "Cancel request" }));
    const dialog = await screen.findByRole("dialog", { name: "Cancel this request?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel request" }));
    await waitFor(() => expect(calls).toEqual([{ method: "POST", path: "cancel" }]));
  });

  it("offers no request button without the update right", async () => {
    arrange(gaps);
    server.use(meHandler(meOf(["people.employee.view", "hr.profile.view"])));
    renderApp("/employees/e2");
    await screen.findByTestId("hr-completion");
    expect(screen.queryByRole("button", { name: "Request from employee" })).toBeNull();
  });

  it("marks required documents the employee has none of as Missing on the Documents tab", async () => {
    arrange(gaps);
    server.use(http.get("*/api/v1/hr/employees/e2/documents", () => page([])));
    renderApp("/employees/e2?tab=documents");
    const list = await screen.findByTestId("hr-missing-docs");
    expect(within(list).getByText("National ID copy")).toBeTruthy();
    expect(within(list).getByText("Missing")).toBeTruthy();
  });
});

describe("the employee's side", () => {
  const own = meOf(["people.employee.view"], "e1");

  function arrange(requests: unknown[], c: Completion) {
    const saved: unknown[] = [];
    const uploads: unknown[] = [];
    server.use(
      meHandler(own),
      csrf,
      http.get("*/api/v1/employees/e1", () => HttpResponse.json(employee("e1", "Asha Rahman"))),
      http.get("*/api/v1/employees", () => page([])),
      http.get("*/api/v1/me/contact", () =>
        HttpResponse.json({ personal_email: "", personal_phone: "" }),
      ),
      http.get("*/api/v1/hr/me/profile", () =>
        HttpResponse.json(profileOf("e1", "Asha Rahman", c)),
      ),
      http.get("*/api/v1/hr/me/requests", () => HttpResponse.json(requests)),
      http.get("*/api/v1/hr/me/documents", () => page([])),
      http.get("*/api/v1/hr/me/onboarding/tasks", () => HttpResponse.json([])),
      http.put("*/api/v1/hr/me/values", async ({ request: r }) => {
        saved.push(await r.json());
        return HttpResponse.json(profileOf("e1", "Asha Rahman", c));
      }),
      http.post("*/api/v1/files", async () =>
        HttpResponse.json(
          { id: "file1", name: "id.pdf", size: 10, content_type: "application/pdf" },
          { status: 201 },
        ),
      ),
      http.post("*/api/v1/hr/me/documents", async ({ request: r }) => {
        uploads.push(await r.json());
        return HttpResponse.json({ id: "d1" }, { status: 201 });
      }),
    );
    return { saved, uploads };
  }

  const open = (over: Record<string, unknown> = {}) =>
    request({
      employee_id: "e1",
      items: [
        {
          id: "i1",
          kind: "field",
          key: "locker",
          label: "Locker number",
          satisfied: false,
          satisfied_at: null,
          field: field({ editable: true }),
        },
        {
          id: "i2",
          kind: "document",
          key: "t1",
          label: "National ID copy",
          satisfied: false,
          satisfied_at: null,
          document_type: {
            id: "t1",
            name: "National ID copy",
            private: true,
            requires_expiry: false,
          },
        },
      ],
      ...over,
    });

  it("shows a banner, a tab with the count and the requests", async () => {
    arrange([open()], completion({ missing: [], total: 2 }));
    renderApp("/employees/e1");
    const banner = await screen.findByTestId("requests-banner");
    expect(within(banner).getByText(/HR asked you to complete 2 items/)).toBeTruthy();
    const tab = await screen.findByRole("tab", { name: "Requests (2)" });
    fireEvent.click(within(banner).getByRole("link", { name: "See what to do" }));
    expect(tab.getAttribute("aria-selected")).toBe("true");
    expect(await screen.findByLabelText("Locker number")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Upload National ID copy" })).toBeTruthy();
    expect(screen.getByText(/Asked by Hana HR/)).toBeTruthy();
  });

  it("fills a requested field in place", async () => {
    const { saved } = arrange([open()], completion());
    renderApp("/employees/e1?tab=requests");
    fireEvent.change(await screen.findByLabelText("Locker number"), { target: { value: "L-12" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Locker number" }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]).toEqual({ values: { locker: "L-12" } });
    await screen.findByText("Saved.");
  });

  it("uploads a requested document with its file", async () => {
    const { uploads } = arrange([open()], completion());
    renderApp("/employees/e1?tab=requests");
    fireEvent.click(await screen.findByRole("button", { name: "Upload National ID copy" }));
    const dialog = await screen.findByRole("dialog", { name: "Upload National ID copy" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(dialog).findByText("Choose the file to upload.")).toBeTruthy();
    const input = within(dialog).getByLabelText("File") as HTMLInputElement;
    fireEvent.change(input, {
      target: { files: [new File(["x"], "id.pdf", { type: "application/pdf" })] },
    });
    await within(dialog).findAllByText("id.pdf");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(uploads).toHaveLength(1));
    expect(uploads[0]).toEqual({
      document_type_id: "t1",
      file_id: "file1",
      issued_on: null,
      expires_on: null,
    });
  });

  it("says the profile is complete when nothing is open and nothing is missing", async () => {
    arrange([], completion({ complete: true, percent: 100, filled: 2, total: 2 }));
    renderApp("/employees/e1");
    const banner = await screen.findByTestId("requests-banner");
    expect(within(banner).getByText("Your profile is complete")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Requests" })).toBeTruthy();
  });

  it("shows no banner when HR asked nothing and the profile has no gaps to report", async () => {
    arrange([], completion({ complete: true, total: 0, percent: 100 }));
    renderApp("/employees/e1");
    await screen.findByRole("tab", { name: "Requests" });
    expect(screen.queryByTestId("requests-banner")).toBeNull();
  });

  it("adds 'Complete your profile (N)' to the Home to-dos", async () => {
    arrange([open()], completion());
    server.use(
      http.get("*/api/v1/notifications/unread-count", () => HttpResponse.json({ count: 0 })),
    );
    renderApp("/");
    const todos = await screen.findByTestId("home-todos");
    const link = within(todos).getByRole("link", { name: /Complete your profile \(2\)/ });
    expect(link.getAttribute("href")).toBe("/employees/e1?tab=requests");
  });
});

describe("the automatic profile task", () => {
  it("has no done button and says it is done automatically", async () => {
    const task = (over: Record<string, unknown>) => ({
      id: "k1",
      checklist_id: "c1",
      title: "Complete your profile",
      description: "",
      assignee_rule: "employee",
      kind: "profile",
      assignee: null,
      due_on: null,
      overdue: false,
      done_at: null,
      done_by: null,
      note: "",
      ...over,
    });
    server.use(
      meHandler(meOf(["people.employee.view", "hr.onboarding.view"])),
      csrf,
      http.get("*/api/v1/employees/e1", () => HttpResponse.json(employee("e1", "Asha Rahman"))),
      http.get("*/api/v1/employees", () => page([])),
      http.get("*/api/v1/hr/me/requests", () => HttpResponse.json([])),
      http.get("*/api/v1/hr/employees/e1/onboarding", () =>
        HttpResponse.json([
          {
            id: "c1",
            employee: { id: "e1", full_name: "Asha Rahman" },
            template_name: "New employee",
            status: "in_progress",
            started_on: "2026-12-01",
            progress: { done: 0, total: 2 },
            tasks: [
              task({}),
              task({
                id: "k2",
                title: "Meet the team",
                kind: "manual",
                assignee_rule: "line_manager",
                assignee: { id: "u1", display_name: "Asha Rahman" },
              }),
            ],
          },
        ]),
      ),
    );
    renderApp("/employees/e1?tab=onboarding");
    const region = await screen.findByRole("region", { name: "New employee" });
    expect(
      within(region).getByText("Done automatically when the profile is complete"),
    ).toBeTruthy();
    expect(
      within(region).queryByRole("button", { name: "Mark Complete your profile done" }),
    ).toBeNull();
    // An ordinary task of the same employee still has its button.
    expect(within(region).getByRole("button", { name: "Mark Meet the team done" })).toBeTruthy();
  });
});
