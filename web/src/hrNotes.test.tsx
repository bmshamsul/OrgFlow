/** Notes about an employee and employees who cannot sign in (PO decision 2026-12-21 08:52). */
import type { Me } from "@orgflow/api-client";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { ADMIN, csrf, meHandler, page, renderApp, server, startMockServer } from "./test-utils";

startMockServer();

const HR_FEATURES = ["hr.profiles", "hr.documents", "hr.history", "hr.onboarding"];
const person = { id: "e1", employee_code: "E1", full_name: "Asha Rahman", job_title: "Engineer" };
const meOf = (permissions: string[]): Me => ({
  ...ADMIN,
  user: { ...ADMIN.user, id: "u1", display_name: "Hana HR" },
  employee: { ...person, id: "e9" },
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
};
const note = (over: Record<string, unknown> = {}) => ({
  id: "n1",
  body: "Handled the customer visit well.",
  author: { id: "u2", display_name: "Rina Manager", job_title: "Service Manager" },
  created_at: "2026-12-20T09:30:00Z",
  ...over,
});
const profile = (canSignIn: boolean) => ({
  employee: person,
  sections: [],
  completeness: { required: 1, filled: 0, missing: ["national_id"], complete: false },
  completion: {
    complete: false,
    missing: [{ kind: "field", key: "national_id", label: "National ID", who: "hr" }],
    hidden: 0,
    filled: 0,
    total: 1,
    percent: 0,
  },
  can_edit: true,
  can_sign_in: canSignIn,
});

function arrange(me: Me, rights: { can_read: boolean; can_add: boolean }, rows = [note()]) {
  const posted: unknown[] = [];
  server.use(
    meHandler(me),
    csrf,
    http.get("*/api/v1/employees/e1", () => HttpResponse.json(employee)),
    http.get("*/api/v1/employees", () => page([])),
    http.get("*/api/v1/hr/employees/e1/profile", () => HttpResponse.json(profile(true))),
    http.get("*/api/v1/hr/employees/e1/requests", () => HttpResponse.json([])),
    http.get("*/api/v1/hr/employees/e1/notes/rights", () => HttpResponse.json(rights)),
    http.get("*/api/v1/hr/employees/e1/notes", () => page(rows)),
    http.post("*/api/v1/hr/employees/e1/notes", async ({ request }) => {
      posted.push(await request.json());
      return HttpResponse.json(note({ id: "n2" }), { status: 201 });
    }),
  );
  return posted;
}

describe("notes tab", () => {
  it("lists the notes with author, date and time and text", async () => {
    arrange(meOf(["people.employee.view"]), { can_read: true, can_add: true });
    renderApp("/employees/e1?tab=notes");
    const list = await screen.findByRole("list", { name: "Notes" });
    expect(within(list).getByText("Rina Manager")).toBeTruthy();
    expect(within(list).getByText(/Service Manager/)).toBeTruthy();
    expect(within(list).getByText("Handled the customer visit well.")).toBeTruthy();
    expect(within(list).getByText(/2026/)).toBeTruthy();
  });

  it("adds a note from the box, shared by default", async () => {
    const posted = arrange(meOf(["people.employee.view"]), { can_read: true, can_add: true });
    renderApp("/employees/e1?tab=notes");
    fireEvent.change(await screen.findByLabelText("Add note"), {
      target: { value: "  Needs a laptop next month.  " },
    });
    const shared = screen.getByRole("radio", {
      name: "Shared with HR and the people above Asha Rahman",
    }) as HTMLInputElement;
    expect(shared.checked).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Save note" }));
    await waitFor(() =>
      expect(posted).toEqual([{ body: "Needs a laptop next month.", visibility: "shared" }]),
    );
  });

  it("can keep a note for the writer only", async () => {
    const posted = arrange(meOf(["people.employee.view"]), { can_read: true, can_add: true });
    renderApp("/employees/e1?tab=notes");
    fireEvent.change(await screen.findByLabelText("Add note"), { target: { value: "Mine" } });
    fireEvent.click(screen.getByRole("radio", { name: "Only me" }));
    fireEvent.click(screen.getByRole("button", { name: "Save note" }));
    await waitFor(() => expect(posted).toEqual([{ body: "Mine", visibility: "private" }]));
  });

  it("labels a private note", async () => {
    arrange(meOf(["people.employee.view"]), { can_read: true, can_add: true }, [
      note({ id: "n3", body: "Only for me", visibility: "private" }),
      note({ id: "n4", body: "For everyone", visibility: "shared" }),
    ]);
    renderApp("/employees/e1?tab=notes");
    const list = await screen.findByRole("list", { name: "Notes" });
    const items = within(list).getAllByRole("listitem");
    expect(within(items[0]!).getByText("Only me")).toBeTruthy();
    expect(within(items[1]!).queryByText("Only me")).toBeNull();
  });

  it("asks for text before saving", async () => {
    const posted = arrange(meOf(["people.employee.view"]), { can_read: true, can_add: true });
    renderApp("/employees/e1?tab=notes");
    fireEvent.click(await screen.findByRole("button", { name: "Save note" }));
    expect(await screen.findByText("Write a note first.")).toBeTruthy();
    expect(posted).toHaveLength(0);
  });

  it("shows a plain empty state", async () => {
    arrange(meOf(["people.employee.view"]), { can_read: true, can_add: true }, []);
    renderApp("/employees/e1?tab=notes");
    expect(await screen.findByText("No notes yet")).toBeTruthy();
  });

  it("has no Notes tab for somebody who may not read them", async () => {
    arrange(meOf(["people.employee.view"]), { can_read: false, can_add: false });
    renderApp("/employees/e1");
    await screen.findByRole("heading", { name: "Asha Rahman" });
    expect(screen.queryByRole("tab", { name: "Notes" })).toBeNull();
  });

  it("has no Notes tab on your own profile", async () => {
    const me = meOf(["people.employee.view"]);
    me.employee = { ...person, id: "e1" };
    arrange(me, { can_read: true, can_add: true });
    server.use(
      http.get("*/api/v1/hr/me/profile", () => HttpResponse.json(profile(true))),
      http.get("*/api/v1/hr/me/requests", () => HttpResponse.json([])),
      http.get("*/api/v1/me/contact", () => HttpResponse.json({})),
    );
    renderApp("/employees/e1");
    await screen.findByRole("heading", { name: "Asha Rahman" });
    expect(screen.queryByRole("tab", { name: "Notes" })).toBeNull();
  });
});

describe("a person who cannot sign in", () => {
  const hr = ["people.employee.view", "hr.profile.view", "hr.profile.update"];

  it("offers no request button and says HR does everything", async () => {
    arrange(meOf(hr), { can_read: false, can_add: false });
    server.use(
      http.get("*/api/v1/hr/employees/e1/profile", () => HttpResponse.json(profile(false))),
    );
    renderApp("/employees/e1");
    expect(
      await screen.findByText("This person cannot sign in, so HR fills in and uploads everything."),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Request from employee" })).toBeNull();
  });

  it("offers the request button when the person can sign in", async () => {
    arrange(meOf(hr), { can_read: false, can_add: false });
    renderApp("/employees/e1");
    expect(await screen.findByRole("button", { name: "Request from employee" })).toBeTruthy();
    expect(screen.queryByText(/cannot sign in/)).toBeNull();
  });
});
