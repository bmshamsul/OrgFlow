/** Equipment register and onboarding tasks that finish by evidence (PO decision 2026-12-21),
 * with the API mocked. */
import type { Me } from "@orgflow/api-client";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { ADMIN, csrf, meHandler, page, renderApp, server, startMockServer } from "./test-utils";

startMockServer();

const HR_FEATURES = ["hr.profiles", "hr.documents", "hr.history", "hr.onboarding"];
const person = { id: "e1", employee_code: "E1", full_name: "Asha Rahman", job_title: "Engineer" };
const meOf = (permissions: string[], employeeId = "e1"): Me => ({
  ...ADMIN,
  user: { ...ADMIN.user, id: "u1", display_name: "Hana HR" },
  employee: { ...person, id: employeeId },
  permissions: Object.fromEntries(permissions.map((p) => [p, ["organization"]])),
  modules: [
    { key: "organization", features: [] },
    { key: "people", features: [] },
    { key: "accounts", features: [] },
    { key: "hr", features: HR_FEATURES },
  ],
});
const employee = {
  id: "e1",
  employee_code: "E1",
  first_name: "Asha",
  last_name: "Rahman",
  full_name: "Asha Rahman",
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
};
const laptop = {
  id: "q1",
  employee_id: "e1",
  kind: "laptop",
  make_model: "Dell Latitude 5440",
  serial_or_tag: "DL5440-ZJ-0091",
  issued_on: "2026-11-21",
  condition: "new",
  note: "",
  returned_on: null,
  return_note: "",
  status: "issued",
  created_at: "2026-11-21T08:00:00Z",
};
const task = (over: Record<string, unknown>) => ({
  id: "k1",
  checklist_id: "c1",
  title: "Prepare a laptop",
  description: "",
  assignee_rule: "hr",
  kind: "equipment",
  equipment_kind: "laptop",
  document_type: null,
  evidence: null,
  assignee: null,
  due_on: "2099-01-10",
  overdue: false,
  done_at: null,
  done_by: null,
  note: "",
  ...over,
});
const checklist = (tasks: unknown[]) => ({
  id: "c1",
  employee: person,
  template_name: "New employee",
  status: "in_progress",
  started_on: "2026-12-01",
  progress: { done: 0, total: tasks.length },
  tasks,
});

const HR = [
  "people.employee.view",
  "hr.equipment.view",
  "hr.equipment.manage",
  "hr.onboarding.view",
  "hr.onboarding.manage",
  "hr.document.view",
  "hr.document.manage",
  "hr.profile.update",
  "accounts.user.view",
];

function arrange(me: Me, tasks: unknown[], equipment: unknown[] = []) {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  server.use(
    meHandler(me),
    csrf,
    http.get("*/api/v1/employees/e1", () => HttpResponse.json(employee)),
    http.get("*/api/v1/employees", () => page([])),
    http.get("*/api/v1/users", () => page([])),
    http.get("*/api/v1/hr/employees/e1/onboarding", () => HttpResponse.json([checklist(tasks)])),
    http.get("*/api/v1/hr/onboarding/templates", () => HttpResponse.json([])),
    http.get("*/api/v1/hr/me/requests", () => HttpResponse.json([])),
    http.get("*/api/v1/hr/me/profile", () =>
      HttpResponse.json({
        employee: person,
        sections: [],
        completeness: { required: 0, filled: 0, missing: [], complete: true },
        completion: { complete: true, missing: [], hidden: 0, filled: 0, total: 0, percent: 100 },
        can_edit: false,
      }),
    ),
    http.get("*/api/v1/hr/employees/e1/equipment", () => HttpResponse.json(equipment)),
    http.get("*/api/v1/hr/me/equipment", () => HttpResponse.json(equipment)),
    http.get("*/api/v1/hr/document-types", () =>
      HttpResponse.json([
        { id: "t1", name: "Signed employment contract", private: true, is_active: true },
      ]),
    ),
    http.post("*/api/v1/hr/employees/e1/equipment", async ({ request }) => {
      calls.push({ method: "POST", path: "equipment", body: await request.json() });
      return HttpResponse.json(laptop, { status: 201 });
    }),
    http.patch("*/api/v1/hr/employees/e1/equipment/:id", async ({ request, params }) => {
      calls.push({ method: "PATCH", path: String(params.id), body: await request.json() });
      return HttpResponse.json({ ...laptop, status: "returned", returned_on: "2026-12-10" });
    }),
    http.post("*/api/v1/hr/employees/e1/requests", async ({ request }) => {
      calls.push({ method: "POST", path: "requests", body: await request.json() });
      return HttpResponse.json({ id: "r1" }, { status: 201 });
    }),
  );
  return calls;
}

describe("equipment tab", () => {
  it("lists what was issued with its serial, condition and status", async () => {
    arrange(
      meOf(HR),
      [],
      [
        laptop,
        {
          ...laptop,
          id: "q2",
          kind: "phone",
          make_model: "Pixel 8",
          serial_or_tag: "PX8-1",
          status: "returned",
          returned_on: "2026-12-01",
        },
      ],
    );
    renderApp("/employees/e1?tab=equipment");
    const table = await screen.findByRole("table", { name: "Equipment of this person" });
    expect(within(table).getAllByText("Dell Latitude 5440").length).toBeGreaterThan(0);
    expect(within(table).getByText(/Laptop · DL5440-ZJ-0091/)).toBeTruthy();
    expect(within(table).getByText("Issued")).toBeTruthy();
    expect(within(table).getByText(/Returned/)).toBeTruthy();
  });

  it("adds equipment with chosen kind and condition", async () => {
    const calls = arrange(meOf(HR), []);
    renderApp("/employees/e1?tab=equipment");
    fireEvent.click(await screen.findByRole("button", { name: "Add equipment" }));
    const dialog = await screen.findByRole("dialog", { name: "Add equipment" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(dialog).findByText("Enter the make and model.")).toBeTruthy();
    expect(calls).toHaveLength(0);
    fireEvent.change(within(dialog).getByLabelText("Kind"), { target: { value: "phone" } });
    fireEvent.change(within(dialog).getByLabelText("Make and model"), {
      target: { value: "Pixel 8" },
    });
    fireEvent.change(within(dialog).getByLabelText("Serial number or asset tag"), {
      target: { value: "PX8-1" },
    });
    fireEvent.change(within(dialog).getByLabelText("Condition"), { target: { value: "used" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]?.body).toMatchObject({
      kind: "phone",
      make_model: "Pixel 8",
      serial_or_tag: "PX8-1",
      condition: "used",
    });
  });

  it("marks an item returned with the date and a note", async () => {
    const calls = arrange(meOf(HR), [], [laptop]);
    renderApp("/employees/e1?tab=equipment");
    fireEvent.click(await screen.findByRole("button", { name: /Mark returned.*Dell Latitude/ }));
    const dialog = await screen.findByRole("dialog", { name: "Mark Dell Latitude 5440 returned" });
    fireEvent.change(within(dialog).getByLabelText("Returned on"), {
      target: { value: "2026-12-10" },
    });
    fireEvent.change(within(dialog).getByLabelText("Condition on return"), {
      target: { value: "Scratched lid" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Mark returned" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual({
      method: "PATCH",
      path: "q1",
      body: { returned_on: "2026-12-10", return_note: "Scratched lid" },
    });
  });

  it("is read only on your own profile without the right", async () => {
    arrange(meOf(["people.employee.view"]), [], [laptop]);
    renderApp("/employees/e1?tab=equipment");
    await screen.findByText("Dell Latitude 5440");
    expect(screen.queryByRole("button", { name: "Add equipment" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Mark returned/ })).toBeNull();
  });
});

describe("tasks that finish by evidence", () => {
  it("offers to record the laptop and has no done button", async () => {
    const calls = arrange(meOf(HR), [task({})]);
    renderApp("/employees/e1?tab=onboarding");
    const button = await screen.findByRole("button", { name: /Record the laptop/ });
    expect(screen.queryByRole("button", { name: /Mark Prepare a laptop done/ })).toBeNull();
    expect(screen.getByText("Done by itself when a laptop is recorded")).toBeTruthy();
    fireEvent.click(button);
    const dialog = await screen.findByRole("dialog", { name: "Add equipment" });
    expect((within(dialog).getByLabelText("Kind") as HTMLSelectElement).value).toBe("laptop");
    fireEvent.change(within(dialog).getByLabelText("Make and model"), {
      target: { value: "Dell Latitude 5440" },
    });
    fireEvent.change(within(dialog).getByLabelText("Serial number or asset tag"), {
      target: { value: "DL5440-ZJ-0091" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls).toHaveLength(1));
  });

  it("shows the recorded laptop and serial once the task is done", async () => {
    arrange(
      meOf(HR),
      [
        task({
          done_at: "2026-12-02T08:00:00Z",
          evidence: { equipment: laptop },
        }),
      ],
      [laptop],
    );
    renderApp("/employees/e1?tab=onboarding");
    expect(await screen.findByText("Dell Latitude 5440 · DL5440-ZJ-0091")).toBeTruthy();
    expect(screen.getByText("Done automatically")).toBeTruthy();
  });

  it("links an account task to the Access tab and shows the e-mail when done", async () => {
    arrange(meOf(HR), [
      task({ id: "k2", title: "Create the sign-in account", kind: "account", equipment_kind: "" }),
    ]);
    renderApp("/employees/e1?tab=onboarding");
    const link = await screen.findByRole("link", { name: /Give access/ });
    expect(link.getAttribute("href")).toBe("/employees/e1?tab=access");
  });

  it("shows the account e-mail of a finished account task", async () => {
    arrange(meOf(HR), [
      task({
        id: "k2",
        title: "Create the sign-in account",
        kind: "account",
        equipment_kind: "",
        done_at: "2026-12-02T08:00:00Z",
        evidence: { account_email: "asha@zoje.test" },
      }),
    ]);
    renderApp("/employees/e1?tab=onboarding");
    expect(await screen.findByText("Account: asha@zoje.test")).toBeTruthy();
  });

  it("uploads or requests a document from a document task", async () => {
    const calls = arrange(meOf(HR), [
      task({
        id: "k3",
        title: "Collect the signed contract",
        kind: "document",
        equipment_kind: "",
        document_type: { id: "t1", name: "Signed employment contract" },
      }),
    ]);
    renderApp("/employees/e1?tab=onboarding");
    expect(
      await screen.findByText("Done by itself when Signed employment contract is uploaded"),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Upload.*Collect the signed contract/ }));
    const dialog = await screen.findByRole("dialog", { name: "Add document" });
    expect(within(dialog).getByRole("combobox", { name: "Document type" })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: /Request from employee/ }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual({
      method: "POST",
      path: "requests",
      body: { document_types: ["t1"] },
    });
  });

  it("asks for a note before a plain task is done and sends it", async () => {
    const calls = arrange(meOf(HR), [
      task({ id: "k4", title: "Welcome", kind: "manual", equipment_kind: "" }),
    ]);
    server.use(
      http.patch("*/api/v1/hr/onboarding/tasks/:id", async ({ request, params }) => {
        calls.push({ method: "PATCH", path: String(params.id), body: await request.json() });
        return HttpResponse.json(task({ id: "k4", kind: "manual" }));
      }),
    );
    renderApp("/employees/e1?tab=onboarding");
    fireEvent.click(await screen.findByRole("button", { name: "Mark Welcome done" }));
    const dialog = await screen.findByRole("dialog", { name: "Mark Welcome done" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Mark done" }));
    expect(await within(dialog).findByText("Say briefly what was done.")).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText("What was done"), {
      target: { value: "Met the team" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Mark done" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]?.body).toEqual({ done: true, note: "Met the team" });
  });

  it("shows the note and the file of a finished plain task", async () => {
    arrange(meOf(HR), [
      task({
        id: "k4",
        title: "Welcome",
        kind: "manual",
        equipment_kind: "",
        done_at: "2026-12-02T08:00:00Z",
        done_by: { id: "u1", display_name: "Hana HR" },
        note: "Met the team",
        evidence: { file: { id: "f1", name: "proof.pdf", size: 1200 } },
      }),
    ]);
    renderApp("/employees/e1?tab=onboarding");
    expect(await screen.findByText("Note: Met the team")).toBeTruthy();
    expect(screen.getByText("Done by Hana HR")).toBeTruthy();
    expect(screen.getByText(/proof\.pdf/)).toBeTruthy();
  });
});

describe("closing a task as not needed", () => {
  it("needs a reason, then sends it", async () => {
    const calls = arrange(meOf(HR), [
      task({ id: "k5", title: "Prepare a laptop", equipment_kind: "" }),
    ]);
    server.use(
      http.patch("*/api/v1/hr/onboarding/tasks/:id", async ({ request, params }) => {
        calls.push({ method: "PATCH", path: String(params.id), body: await request.json() });
        return HttpResponse.json(task({ id: "k5" }));
      }),
    );
    renderApp("/employees/e1?tab=onboarding");
    fireEvent.click(
      await screen.findByRole("button", { name: "Not needed for this employee: Prepare a laptop" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Prepare a laptop: not needed for this employee",
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Close as not needed" }));
    expect(await within(dialog).findByText("Say why it is not needed.")).toBeTruthy();
    expect(calls).toHaveLength(0);
    fireEvent.change(within(dialog).getByLabelText("Why is it not needed?"), {
      target: { value: "Uses a shared kiosk" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Close as not needed" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]?.body).toEqual({ not_needed: true, reason: "Uses a shared kiosk" });
  });

  it("shows the reason and who closed it, and HR can reverse it", async () => {
    const calls = arrange(meOf(HR), [
      task({
        id: "k5",
        title: "Prepare a laptop",
        done_at: "2026-12-02T08:00:00Z",
        done_by: { id: "u1", display_name: "Hana HR" },
        not_needed: {
          at: "2026-12-02T08:00:00Z",
          by: { id: "u1", display_name: "Hana HR" },
          reason: "Uses a shared kiosk",
        },
      }),
    ]);
    server.use(
      http.patch("*/api/v1/hr/onboarding/tasks/:id", async ({ request, params }) => {
        calls.push({ method: "PATCH", path: String(params.id), body: await request.json() });
        return HttpResponse.json(task({ id: "k5" }));
      }),
    );
    renderApp("/employees/e1?tab=onboarding");
    expect(await screen.findByText("Reason: Uses a shared kiosk")).toBeTruthy();
    expect(screen.getByText(/Closed by Hana HR/)).toBeTruthy();
    expect(screen.queryByText("Done automatically")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Needed after all: Prepare a laptop" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]?.body).toEqual({ not_needed: false });
  });

  it("is not offered on a document task", async () => {
    arrange(meOf(HR), [
      task({
        id: "k6",
        title: "Collect the contract",
        kind: "document",
        equipment_kind: "",
        document_type: { id: "t1", name: "Signed employment contract" },
      }),
    ]);
    renderApp("/employees/e1?tab=onboarding");
    await screen.findAllByText("Collect the contract");
    expect(screen.queryByRole("button", { name: /Not needed for this employee/ })).toBeNull();
  });
});

describe("template editor", () => {
  it("chooses what finishes a task and the document type or equipment kind", async () => {
    const posted: unknown[] = [];
    const me = meOf(["people.employee.view", "hr.field.manage", "hr.onboarding.view"]);
    server.use(
      meHandler(me),
      csrf,
      http.get("*/api/v1/users", () => page([])),
      http.get("*/api/v1/hr/fields", () => HttpResponse.json({ sections: [], fields: [] })),
      http.get("*/api/v1/hr/fields/types", () => HttpResponse.json([])),
      http.get("*/api/v1/hr/onboarding/templates", () => HttpResponse.json([])),
      http.get("*/api/v1/hr/document-types", () =>
        HttpResponse.json([
          { id: "t1", name: "Signed employment contract", private: true, is_active: true },
        ]),
      ),
      http.post("*/api/v1/hr/onboarding/templates", async ({ request }) => {
        posted.push(await request.json());
        return HttpResponse.json({ id: "tp2" }, { status: 201 });
      }),
    );
    renderApp("/settings/hr");
    fireEvent.click(await screen.findByRole("tab", { name: "Onboarding templates" }));
    fireEvent.click(await screen.findByRole("button", { name: "Add template" }));
    const dialog = await screen.findByRole("dialog", { name: "Add template" });
    fireEvent.change(within(dialog).getByLabelText("Template name"), {
      target: { value: "Sales" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add task" }));
    fireEvent.change(within(dialog).getByLabelText("Task 1 title"), {
      target: { value: "Prepare a laptop" },
    });
    fireEvent.change(within(dialog).getByLabelText("What finishes task 1"), {
      target: { value: "equipment" },
    });
    fireEvent.change(within(dialog).getByLabelText("Kind of equipment (task 1)"), {
      target: { value: "laptop" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add task" }));
    fireEvent.change(within(dialog).getByLabelText("Task 2 title"), {
      target: { value: "Collect the signed contract" },
    });
    fireEvent.change(within(dialog).getByLabelText("What finishes task 2"), {
      target: { value: "document" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(dialog).findByText("Choose the document type.")).toBeTruthy();
    fireEvent.focus(within(dialog).getByRole("combobox", { name: "Document type (task 2)" }));
    fireEvent.click(await screen.findByRole("option", { name: "Signed employment contract" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toMatchObject({
      tasks: [
        { title: "Prepare a laptop", kind: "equipment", equipment_kind: "laptop" },
        { title: "Collect the signed contract", kind: "document", document_type_id: "t1" },
      ],
    });
  });
});
