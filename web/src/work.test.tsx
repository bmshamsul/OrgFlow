/** Requisitions, tasks, projects and forms (Phase 4): navigation, the main flows and the rules the
 * screens show, with the API mocked. */
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import type { Me } from "@orgflow/api-client";

import {
  ADMIN,
  background,
  csrf,
  meHandler,
  page,
  renderApp,
  server,
  startMockServer,
  findNav,
  reaching,
} from "./test-utils";
import { activeFields, draftFrom, valuesPayload, type FieldDef } from "./workData";

startMockServer();

const FEATURES: Record<string, string[]> = {
  requisitions: ["requisitions.types", "requisitions.requests", "requisitions.reports"],
  tasks: ["tasks.tasks", "tasks.personal-lists", "tasks.reports"],
  projects: ["projects.projects", "projects.reports"],
  forms: ["forms.forms", "forms.submissions"],
};
const withWork = (
  permissions: string[],
  modules: string[] = Object.keys(FEATURES),
  scope = "own",
): Me => ({
  ...ADMIN,
  user: { ...ADMIN.user, display_name: "Asha Rahman" },
  employee: { id: "e1", employee_code: "E1", full_name: "Asha Rahman", job_title: "Engineer" },
  permissions: Object.fromEntries(permissions.map((p) => [p, [scope]])),
  modules: [
    { key: "organization", features: [] },
    { key: "people", features: [] },
    { key: "accounts", features: [] },
    { key: "notifications", features: ["notifications.in-app", "notifications.push"] },
    { key: "approvals", features: [] },
    ...modules.map((key) => ({ key, features: FEATURES[key] ?? [] })),
  ],
});

const field = (over: Partial<FieldDef> = {}): FieldDef => ({
  key: "vendor",
  label: "Vendor",
  type: "text",
  required: true,
  help: "",
  options: [],
  retired: false,
  ...over,
});
const KIND = {
  id: "t1",
  name: "Purchase",
  category: "purchase",
  description: "Buy things",
  is_active: true,
  amount_required: true,
  in_use: false,
  fields: [field()],
};
const REQ = {
  id: "q1",
  number: "REQ-2026-00001",
  requisition_type: { id: "t1", name: "Purchase", category: "purchase", amount_required: true },
  requester: {
    id: "e1",
    employee_code: "E1",
    full_name: "Asha Rahman",
    department: null,
    branch: null,
  },
  title: "Laptops",
  description: "",
  values: { vendor: "Acme" },
  value_rows: [{ key: "vendor", label: "Vendor", value: "Acme" }],
  amount: "1200.50",
  currency: "BDT",
  needed_by: null,
  status: "submitted",
  submitted_at: "2026-12-10T08:00:00Z",
  fulfilled_at: null,
  note: "",
  approval_request_id: "r1",
  resubmission_of: null,
  created_at: "2026-12-10T08:00:00Z",
  can_edit: false,
  can_cancel: true,
  can_resubmit: false,
  can_fulfil: false,
  attachments: [],
  history: [
    { from_status: "", to_status: "submitted", note: "", by: "u1", at: "2026-12-10T08:00:00Z" },
  ],
  comments: [],
};
const TASK = {
  id: "k1",
  title: "Send the report",
  status: "todo",
  priority: "high",
  due_on: "2020-01-01",
  due_time: null,
  is_overdue: true,
  completed_at: null,
  assignee: { id: "e1", employee_code: "E1", full_name: "Asha Rahman" },
  created_by: { id: "u1", name: "Asha Rahman" },
  context: null,
  checklist_total: 2,
  checklist_done: 1,
  can_edit: true,
  can_progress: true,
  created_at: "2026-12-10T08:00:00Z",
  description: "Weekly",
  watchers: [],
  checklist: [
    { id: "c1", text: "Draft", done: true },
    { id: "c2", text: "Send", done: false },
  ],
  comments: [],
  attachments: [],
};

describe("field helpers", () => {
  it("builds drafts and payloads, leaving out empty and retired answers", () => {
    const defs = [
      field(),
      field({ key: "qty", label: "Qty", type: "number", required: false }),
      field({ key: "old", label: "Old", retired: true }),
      field({ key: "rush", label: "Rush", type: "yes_no", required: false }),
    ];
    const draft = draftFrom(defs, { vendor: "Acme", qty: 3, rush: false });
    expect(draft).toEqual({ vendor: "Acme", qty: "3", rush: false });
    expect(valuesPayload(defs, { ...draft, old: "x", qty: "" })).toEqual({
      vendor: "Acme",
      rush: false,
    });
    expect(activeFields(defs).map((d) => d.key)).toEqual(["vendor", "qty", "rush"]);
  });
});

describe("navigation", () => {
  it("shows each area only while its module is on and the person may use it", async () => {
    server.use(
      meHandler(
        reaching(
          withWork([
            "requisitions.request.create",
            "tasks.task.create",
            "forms.submission.create",
            "tasks.task.view",
          ]),
        ),
      ),
      ...background(),
    );
    renderApp("/");
    const nav = await findNav();
    expect(within(nav).getByRole("link", { name: "My requisitions" })).toBeTruthy();
    expect(within(nav).getByRole("link", { name: "My tasks" })).toBeTruthy();
    expect(within(nav).getByRole("link", { name: "Team tasks" })).toBeTruthy();
    expect(within(nav).getByRole("link", { name: "Forms" })).toBeTruthy();
    expect(within(nav).getByRole("link", { name: "Projects" })).toBeTruthy(); // a linked employee
    expect(within(nav).queryByRole("link", { name: "Team requisitions" })).toBeNull();
    expect(within(nav).queryByRole("link", { name: "Manage forms" })).toBeNull();
  });

  it("shows nothing of a module that is off", async () => {
    server.use(
      meHandler(withWork(["requisitions.request.create", "tasks.task.create"], ["tasks"])),
      ...background(),
    );
    renderApp("/");
    const nav = await findNav();
    expect(within(nav).getByRole("link", { name: "My tasks" })).toBeTruthy();
    expect(within(nav).queryByRole("link", { name: "My requisitions" })).toBeNull();
    expect(within(nav).queryByRole("link", { name: "Projects" })).toBeNull();
  });

  it("lists requisitions and forms among the Approvals sources", async () => {
    server.use(
      meHandler(withWork(["requisitions.request.create"], ["requisitions"])),
      ...background(),
    );
    renderApp("/");
    const nav = await findNav();
    expect(within(nav).getByRole("link", { name: "Approvals" })).toBeTruthy();
  });

  it("gives a page of a module the person may not use the not-found page", async () => {
    server.use(meHandler(withWork([])), ...background());
    renderApp("/requisitions/settings");
    expect(await screen.findByRole("heading", { name: /not found/i })).toBeTruthy();
  });
});

describe("requisitions", () => {
  const types = http.get("*/api/v1/requisitions/types", () => HttpResponse.json([KIND]));

  it("lists my requisitions with number, status and amount", async () => {
    server.use(
      meHandler(withWork(["requisitions.request.create"])),
      ...background(),
      http.get("*/api/v1/requisitions/me", () => page([REQ])),
    );
    renderApp("/requisitions");
    const row = (await screen.findByRole("link", { name: "Laptops" })).closest("tr") as HTMLElement;
    expect(within(row).getByText("REQ-2026-00001")).toBeTruthy();
    expect(within(row).getByText("Waiting for approval")).toBeTruthy();
    expect(within(row).getByText(/1,200\.50/)).toBeTruthy();
  });

  it("sends a new requisition for approval with its type's fields", async () => {
    let created: Record<string, unknown> | null = null;
    let submitted = false;
    server.use(
      meHandler(withWork(["requisitions.request.create"])),
      ...background(),
      csrf,
      types,
      http.get("*/api/v1/requisitions/me/q1", () => HttpResponse.json(REQ)),
      http.post("*/api/v1/requisitions/me", async ({ request }) => {
        created = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ ...REQ, status: "draft" }, { status: 201 });
      }),
      http.post("*/api/v1/requisitions/me/q1/submit", () => {
        submitted = true;
        return HttpResponse.json(REQ);
      }),
      http.get("*/api/v1/requisitions/me", () => page([REQ])),
    );
    renderApp("/requisitions/new");
    const select = (await screen.findByLabelText("Type")) as HTMLSelectElement;
    await waitFor(() => expect(select.options.length).toBeGreaterThan(1));
    fireEvent.change(select, { target: { value: "t1" } });
    fireEvent.change(await screen.findByLabelText("What do you need?"), {
      target: { value: "Laptops" },
    });
    fireEvent.change(screen.getByLabelText("Estimated amount"), { target: { value: "1200.50" } });
    fireEvent.change(await screen.findByLabelText("Vendor"), { target: { value: "Acme" } });
    fireEvent.click(screen.getByRole("button", { name: "Send for approval" }));
    await waitFor(() => expect(submitted).toBe(true));
    expect(created).toMatchObject({
      requisition_type_id: "t1",
      title: "Laptops",
      amount: "1200.50",
      values: { vendor: "Acme" },
    });
  });

  it("does not make a second draft when sending failed and is pressed again", async () => {
    let creates = 0;
    let updates = 0;
    let attempts = 0;
    server.use(
      meHandler(withWork(["requisitions.request.create"])),
      ...background(),
      csrf,
      types,
      http.get("*/api/v1/requisitions/me/q1", () => HttpResponse.json(REQ)),
      http.post("*/api/v1/requisitions/me", () => {
        creates += 1;
        return HttpResponse.json({ ...REQ, status: "draft" }, { status: 201 });
      }),
      http.patch("*/api/v1/requisitions/me/q1", () => {
        updates += 1;
        return HttpResponse.json({ ...REQ, status: "draft" });
      }),
      http.post("*/api/v1/requisitions/me/q1/submit", () => {
        attempts += 1;
        if (attempts === 1)
          return HttpResponse.json(
            { error: { code: "VALIDATION_FAILED", message: "Check the form.", details: [] } },
            { status: 400 },
          );
        return HttpResponse.json(REQ);
      }),
      http.get("*/api/v1/requisitions/me", () => page([REQ])),
    );
    renderApp("/requisitions/new");
    const select = (await screen.findByLabelText("Type")) as HTMLSelectElement;
    await waitFor(() => expect(select.options.length).toBeGreaterThan(1));
    fireEvent.change(select, { target: { value: "t1" } });
    fireEvent.change(await screen.findByLabelText("What do you need?"), {
      target: { value: "Laptops" },
    });
    fireEvent.change(await screen.findByLabelText("Vendor"), { target: { value: "Acme" } });
    fireEvent.click(screen.getByRole("button", { name: "Send for approval" }));
    await waitFor(() => expect(attempts).toBe(1));
    fireEvent.click(await screen.findByRole("button", { name: "Send for approval" }));
    await waitFor(() => expect(attempts).toBe(2));
    expect(creates).toBe(1);
    expect(updates).toBe(1);
  });

  it("shows a requisition with its history and lets the requester withdraw it", async () => {
    let cancelled = false;
    server.use(
      meHandler(withWork(["requisitions.request.create"])),
      ...background(),
      csrf,
      http.get("*/api/v1/requisitions/me/q1", () => HttpResponse.json(REQ)),
      http.post("*/api/v1/requisitions/me/q1/cancel", () => {
        cancelled = true;
        return HttpResponse.json({ ...REQ, status: "cancelled", can_cancel: false });
      }),
    );
    renderApp("/requisitions/q1");
    expect(await screen.findByRole("heading", { name: "Laptops" })).toBeTruthy();
    expect(screen.getAllByText("Acme").length).toBeGreaterThan(0);
    expect(screen.getByRole("link", { name: "See the approval" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Withdraw" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Withdraw" }));
    await waitFor(() => expect(cancelled).toBe(true));
  });

  it("offers fulfilment only where the server says so", async () => {
    let body: unknown = null;
    server.use(
      meHandler(
        withWork(
          ["requisitions.request.view", "requisitions.request.fulfil"],
          ["requisitions"],
          "organization",
        ),
      ),
      ...background(),
      csrf,
      http.get("*/api/v1/requisitions/q1", () =>
        HttpResponse.json({
          ...REQ,
          status: "approved",
          can_cancel: false,
          can_fulfil: true,
          requester: { ...REQ.requester, id: "e9", full_name: "Mina" },
        }),
      ),
      http.post("*/api/v1/requisitions/q1/fulfil", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({ ...REQ, status: "fulfilled" });
      }),
    );
    renderApp("/requisitions/q1");
    fireEvent.click(await screen.findByRole("button", { name: "Mark as fulfilled" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Note (optional)"), {
      target: { value: "Ordered" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Mark as fulfilled" }));
    await waitFor(() => expect(body).toEqual({ note: "Ordered" }));
  });

  it("keeps the type of a field that has requisitions and retires instead of removing", async () => {
    server.use(
      meHandler(withWork(["requisitions.type.manage"], ["requisitions"], "organization")),
      ...background(),
      http.get("*/api/v1/requisitions/types", () => HttpResponse.json([{ ...KIND, in_use: true }])),
    );
    renderApp("/requisitions/settings");
    fireEvent.click(await screen.findByRole("button", { name: /Edit\s*Purchase/ }));
    const dialog = await screen.findByRole("dialog");
    expect((within(dialog).getByLabelText("Answer type") as HTMLSelectElement).disabled).toBe(true);
    expect(within(dialog).queryByRole("button", { name: /Remove field/ })).toBeNull();
    expect(within(dialog).getByLabelText(/No longer used/)).toBeTruthy();
  });

  it("reports by group and offers the CSV", async () => {
    server.use(
      meHandler(withWork(["requisitions.report.view"], ["requisitions"], "organization")),
      ...background(),
      http.get("*/api/v1/requisitions/reports/summary", () =>
        HttpResponse.json({
          from: "2026-01-01",
          to: "2026-12-31",
          group: "type",
          rows: [{ key: "t1", label: "Purchase", count: 2, amount: "300.00" }],
          total_count: 2,
          total_amount: "300.00",
        }),
      ),
    );
    renderApp("/requisitions/report");
    expect(await screen.findByRole("rowheader", { name: "Purchase" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Download CSV" })).toBeTruthy();
  });
});

describe("tasks", () => {
  it("shows today's tasks and ticks one done", async () => {
    let patched: unknown = null;
    server.use(
      meHandler(withWork(["tasks.task.create"])),
      ...background(),
      csrf,
      http.get("*/api/v1/tasks/lists", () => HttpResponse.json([])),
      http.get("*/api/v1/tasks/me", ({ request }) => {
        // The Home to-do list also asks for overdue tasks; this card asks for today's.
        const view = new URL(request.url).searchParams.get("view");
        if (view === "overdue") return page([]);
        expect(view).toBe("today");
        return page([TASK]);
      }),
      http.patch("*/api/v1/tasks/k1", async ({ request }) => {
        patched = await request.json();
        return HttpResponse.json({ ...TASK, status: "done" });
      }),
    );
    renderApp("/tasks");
    const link = await screen.findByRole("link", { name: "Send the report" });
    expect(within(link.closest("li") as HTMLElement).getByText(/Overdue/)).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Mark done: Send the report"));
    await waitFor(() => expect(patched).toEqual({ status: "done" }));
  });

  it("adds a task from the quick form", async () => {
    let body: Record<string, unknown> | null = null;
    server.use(
      meHandler(withWork(["tasks.task.create"])),
      ...background(),
      csrf,
      http.get("*/api/v1/tasks/lists", () => HttpResponse.json([])),
      http.get("*/api/v1/tasks/me", () => page([])),
      http.post("*/api/v1/tasks", async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(TASK, { status: 201 });
      }),
    );
    renderApp("/tasks");
    fireEvent.change(await screen.findByLabelText("Add a task"), {
      target: { value: "Water plants" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(body).toMatchObject({ title: "Water plants" }));
  });

  it("creates a personal list and shows its tasks", async () => {
    let listView: string | null = null;
    server.use(
      meHandler(withWork(["tasks.task.create"])),
      ...background(),
      csrf,
      http.get("*/api/v1/tasks/lists", () =>
        HttpResponse.json([{ id: "l1", name: "Home", position: 1, count: 1 }]),
      ),
      http.get("*/api/v1/tasks/me", ({ request }) => {
        const params = new URL(request.url).searchParams;
        if (params.get("view") === "list") listView = params.get("list");
        return page([TASK]);
      }),
    );
    renderApp("/tasks");
    fireEvent.click(await screen.findByRole("button", { name: "Home (1)" }));
    await waitFor(() => expect(listView).toBe("l1"));
  });

  it("lets an assignee change progress but not the title", async () => {
    server.use(
      meHandler(withWork(["tasks.task.create"])),
      ...background(),
      csrf,
      http.get("*/api/v1/tasks/assignable", () => HttpResponse.json([])),
      http.get("*/api/v1/tasks/lists", () => HttpResponse.json([])),
      http.get("*/api/v1/tasks/k1", () => HttpResponse.json({ ...TASK, can_edit: false })),
    );
    renderApp("/tasks/k1");
    const title = (await screen.findByLabelText("Title")) as HTMLInputElement;
    expect(title.disabled).toBe(true);
    expect((screen.getByLabelText("Status") as HTMLSelectElement).disabled).toBe(false);
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
  });

  it("shows another person's tasks only to a holder of the view permission", async () => {
    server.use(
      meHandler(withWork(["tasks.task.view"], ["tasks"])),
      ...background(),
      http.get("*/api/v1/tasks/assignable", () => HttpResponse.json([])),
      http.get("*/api/v1/tasks", () => page([TASK])),
    );
    renderApp("/tasks/team");
    expect(await screen.findByRole("link", { name: "Send the report" })).toBeTruthy();
  });
});

describe("task board", () => {
  const SECOND = {
    ...TASK,
    id: "k2",
    title: "Book the venue",
    status: "blocked",
    is_overdue: false,
  };
  const READONLY = { ...TASK, id: "k3", title: "Read only", can_progress: false };
  const mine = (onPatch: (body: unknown) => void = () => undefined) => {
    const moved = new Map<string, string>();
    return [
      http.get("*/api/v1/tasks/me", ({ request }) => {
        const want = new URL(request.url).searchParams.get("status");
        return page(
          [TASK, SECOND, READONLY]
            .map((t) => ({ ...t, status: moved.get(t.id) ?? t.status }))
            .filter((t) => !want || t.status === want),
        );
      }),
      http.patch("*/api/v1/tasks/:id", async ({ request, params }) => {
        const body = (await request.json()) as { status: string };
        onPatch(body);
        moved.set(String(params.id), body.status);
        return HttpResponse.json({ ...TASK, status: body.status });
      }),
    ];
  };
  const base = () => [
    meHandler(withWork(["tasks.task.create", "tasks.task.view"])),
    ...background(),
    csrf,
    http.get("*/api/v1/tasks/lists", () => HttpResponse.json([])),
    http.get("*/api/v1/tasks/assignable", () => HttpResponse.json([])),
  ];
  const column = (name: string) => screen.getByRole("region", { name: new RegExp(`^${name}`) });

  it("loads a column 50 cards at a time and keeps the server's total in the header", async () => {
    window.localStorage.clear();
    const asked: string[] = [];
    const many = (n: number, from: number) =>
      Array.from({ length: n }, (_, i) => ({
        ...TASK,
        id: `m${from + i}`,
        title: `Card ${from + i}`,
        status: "todo",
      }));
    server.use(
      ...base(),
      http.get("*/api/v1/tasks/me", ({ request }) => {
        const q = new URL(request.url).searchParams;
        if (q.get("status") !== "todo")
          return HttpResponse.json({ count: 0, next: null, previous: null, results: [] });
        const no = Number(q.get("page") ?? 1);
        asked.push(`${q.get("status")}:${no}:${q.get("page_size")}`);
        return HttpResponse.json({
          count: 60,
          next: null,
          previous: null,
          results: no === 1 ? many(50, 0) : many(10, 50),
        });
      }),
    );
    renderApp("/tasks?view=board");
    const more = await screen.findByRole("button", { name: "Load more in To do (10 more)" });
    expect(column("To do").querySelector("h3")?.textContent).toMatch(/60$/);
    expect(column("To do").querySelectorAll(".tboard-card").length).toBe(50);
    fireEvent.click(more);
    await waitFor(() => expect(column("To do").querySelectorAll(".tboard-card").length).toBe(60));
    expect(screen.queryByRole("button", { name: /Load more in To do/ })).toBeNull();
    expect(asked).toContain("todo:1:50");
    expect(asked).toContain("todo:2:50");
  });

  it("switches to the board, keeps it in the URL and remembers it per user", async () => {
    window.localStorage.clear();
    server.use(...base(), ...mine());
    renderApp("/tasks");
    await screen.findByRole("link", { name: "Send the report" });
    expect(screen.queryByRole("group", { name: "Board" })).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "Board" }));
    expect(await screen.findByRole("group", { name: "Board" })).toBeTruthy();
    expect(window.localStorage.getItem("orgflow.tasks.view.u1")).toBe("board");
    fireEvent.click(screen.getByRole("radio", { name: "List" }));
    await waitFor(() => expect(screen.queryByRole("group", { name: "Board" })).toBeNull());
    expect(window.localStorage.getItem("orgflow.tasks.view.u1")).toBe("list");
  });

  it("opens on the board when the person chose it last time", async () => {
    window.localStorage.setItem("orgflow.tasks.view.u1", "board");
    server.use(...base(), ...mine());
    renderApp("/tasks");
    expect(await screen.findByRole("group", { name: "Board" })).toBeTruthy();
    window.localStorage.clear();
  });

  it("shows the columns in order with counts, hiding Cancelled", async () => {
    window.localStorage.clear();
    server.use(...base(), ...mine());
    renderApp("/tasks?view=board");
    await screen.findByRole("group", { name: "Board" });
    const names = [...document.querySelectorAll(".tboard [data-status] h3")].map((h) =>
      h.textContent?.replace(/\d+$/, "").trim(),
    );
    expect(names).toEqual(["To do", "In progress", "Blocked", "Done"]);
    expect(within(column("To do")).getByText("Send the report")).toBeTruthy();
    expect(within(column("To do")).getAllByText(/Overdue/).length).toBe(2);
    expect(within(column("Blocked")).getByText("Book the venue")).toBeTruthy();
    expect(column("To do").querySelector("h3")?.textContent).toMatch(/2$/);
    expect(column("Done").querySelector("h3")?.textContent).toMatch(/0$/);
  });

  it("moves a card with the Move to menu and sends the status", async () => {
    window.localStorage.clear();
    let patched: unknown = null;
    server.use(
      ...base(),
      ...mine((body) => {
        patched = body;
      }),
    );
    renderApp("/tasks?view=board");
    fireEvent.click(await screen.findByRole("button", { name: "Move: Send the report" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "In progress" }));
    await waitFor(() => expect(patched).toEqual({ status: "in_progress" }));
    await waitFor(() =>
      expect(within(column("In progress")).getByText("Send the report")).toBeTruthy(),
    );
  });

  it("puts the card back and shows the server's message when the move is refused", async () => {
    window.localStorage.clear();
    server.use(
      ...base(),
      http.patch("*/api/v1/tasks/k1", () =>
        HttpResponse.json(
          { error: { code: "CONFLICT", message: "That change is not allowed.", details: [] } },
          { status: 409 },
        ),
      ),
      ...mine(),
    );
    renderApp("/tasks?view=board");
    fireEvent.click(await screen.findByRole("button", { name: "Move: Send the report" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Done" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    await waitFor(() => expect(within(column("To do")).getByText("Send the report")).toBeTruthy());
    expect(within(column("Done")).queryByText("Send the report")).toBeNull();
  });

  it("puts the card back on a 403 and offers no move for a task that cannot progress", async () => {
    window.localStorage.clear();
    server.use(
      ...base(),
      http.patch("*/api/v1/tasks/k1", () =>
        HttpResponse.json(
          { error: { code: "PERMISSION_DENIED", message: "Not yours.", details: [] } },
          { status: 403 },
        ),
      ),
      ...mine(),
    );
    renderApp("/tasks?view=board");
    expect(await screen.findByRole("group", { name: "Board" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Move: Read only" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Move: Send the report" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "In progress" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    await waitFor(() => expect(within(column("To do")).getByText("Send the report")).toBeTruthy());
  });

  it("applies the same search to the list and the board, and clears the filters", async () => {
    window.localStorage.clear();
    const seen: string[] = [];
    server.use(
      ...base(),
      http.get("*/api/v1/tasks/me", ({ request }) => {
        seen.push(new URL(request.url).searchParams.get("q") ?? "");
        return page([TASK]);
      }),
    );
    renderApp("/tasks");
    await screen.findByRole("link", { name: "Send the report" });
    const search = screen.getByRole("searchbox", { name: "Search tasks" });
    fireEvent.change(search, { target: { value: "venue" } });
    await waitFor(() => expect(seen).toContain("venue"));
    fireEvent.click(screen.getByRole("radio", { name: "Board" }));
    await screen.findByRole("group", { name: "Board" });
    expect(seen.filter((q) => q === "venue").length).toBeGreaterThan(1);
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    await waitFor(() => expect((search as HTMLInputElement).value).toBe(""));
  });

  it("puts the team board behind the same switch and keeps Cancelled for its own filter", async () => {
    window.localStorage.clear();
    const CANCELLED = { ...TASK, id: "k4", title: "Dropped", status: "cancelled" };
    server.use(
      ...base(),
      http.get("*/api/v1/tasks", () => page([TASK, CANCELLED])),
    );
    renderApp("/tasks/team?view=board");
    await screen.findByRole("group", { name: "Board" });
    expect(screen.queryByText("Dropped")).toBeNull();
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "cancelled" } });
    expect(await screen.findByText("Dropped")).toBeTruthy();
  });
});

const PROJECT = {
  id: "p1",
  code: "PRJ-0001",
  name: "Website",
  status: "active",
  owner: { id: "e1", employee_code: "E1", full_name: "Asha Rahman" },
  department: null,
  start_on: null,
  due_on: "2026-12-31",
  my_role: "owner",
  member_count: 2,
  progress: {
    tasks_total: 4,
    tasks_done: 1,
    tasks_overdue: 1,
    milestones_total: 1,
    milestones_done: 0,
    percent: 20,
  },
  can_edit: true,
  can_manage_members: true,
  can_add_tasks: true,
  description: "New site",
  members: [
    { employee: { id: "e1", employee_code: "E1", full_name: "Asha Rahman" }, role: "owner" },
    { employee: { id: "e2", employee_code: "E2", full_name: "Mina Chowdhury" }, role: "member" },
  ],
  milestones: [{ id: "m1", name: "Launch", due_on: null, done: false }],
};

describe("projects", () => {
  it("lists projects with their progress", async () => {
    server.use(
      meHandler(withWork([])),
      ...background(),
      http.get("*/api/v1/projects", () => page([PROJECT])),
    );
    renderApp("/projects");
    const row = (await screen.findByRole("link", { name: "Website" })).closest("tr") as HTMLElement;
    expect(within(row).getByRole("img", { name: "20 percent complete" })).toBeTruthy();
  });

  it("shows the board in columns by status", async () => {
    server.use(
      meHandler(withWork([])),
      ...background(),
      csrf,
      http.get("*/api/v1/projects/p1", () => HttpResponse.json(PROJECT)),
      http.get("*/api/v1/projects/p1/board", () =>
        HttpResponse.json({
          columns: [
            { status: "todo", label: "To do", tasks: [TASK] },
            { status: "in_progress", label: "In progress", tasks: [] },
            { status: "blocked", label: "Blocked", tasks: [] },
            { status: "done", label: "Done", tasks: [] },
          ],
        }),
      ),
    );
    renderApp("/projects/p1");
    fireEvent.click(await screen.findByRole("tab", { name: "Board" }));
    const column = await screen.findByRole("region", { name: "To do" });
    expect(within(column).getByRole("link", { name: "Send the report" })).toBeTruthy();
  });

  it("lets the owner add a member and hides member controls from others", async () => {
    let added: unknown = null;
    server.use(
      meHandler(withWork([])),
      ...background(),
      csrf,
      http.get("*/api/v1/projects/p1", () => HttpResponse.json(PROJECT)),
      http.get("*/api/v1/projects/people", () =>
        HttpResponse.json([{ id: "e3", employee_code: "E3", full_name: "Karim Hossain" }]),
      ),
      http.post("*/api/v1/projects/p1/members", async ({ request }) => {
        added = await request.json();
        return HttpResponse.json(PROJECT, { status: 201 });
      }),
    );
    renderApp("/projects/p1");
    fireEvent.click(await screen.findByRole("tab", { name: "Members" }));
    fireEvent.click(await screen.findByRole("combobox", { name: "Add a member" }));
    fireEvent.click(await screen.findByRole("option", { name: /Karim Hossain/ }));
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(added).toEqual({ employee_id: "e3", role: "member" }));
  });

  it("gives a member who is not a manager no member controls", async () => {
    server.use(
      meHandler(withWork([])),
      ...background(),
      http.get("*/api/v1/projects/p1", () =>
        HttpResponse.json({
          ...PROJECT,
          my_role: "member",
          can_manage_members: false,
          can_edit: false,
        }),
      ),
    );
    renderApp("/projects/p1");
    fireEvent.click(await screen.findByRole("tab", { name: "Members" }));
    expect(screen.queryByRole("combobox", { name: "Add a member" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
  });
});

const FORM = {
  id: "f1",
  name: "IT support",
  description: "Ask IT",
  requires_approval: true,
  fields: [
    field({ key: "subject", label: "What is wrong?" }),
    field({ key: "screenshot", label: "Screenshot", type: "file", required: false }),
  ],
};
const SUBMISSION = {
  id: "s1",
  form: { id: "f1", name: "IT support" },
  submitter: { id: "u1", name: "Asha Rahman", employee_code: "E1" },
  department: null,
  branch: null,
  status: "submitted",
  approval_request_id: "r5",
  created_at: "2026-12-10T08:00:00Z",
  can_cancel: true,
  answers: [{ key: "subject", label: "What is wrong?", type: "text", value: "Screen" }],
  attachments: [],
};

describe("forms", () => {
  it("lists the forms open to me and what I sent", async () => {
    server.use(
      meHandler(withWork(["forms.submission.create"])),
      ...background(),
      http.get("*/api/v1/forms/open", () => HttpResponse.json([FORM])),
      http.get("*/api/v1/forms/me/submissions", () => page([SUBMISSION])),
    );
    renderApp("/forms");
    expect((await screen.findAllByRole("link", { name: "IT support" })).length).toBe(2);
    expect(screen.getByText("Waiting for approval")).toBeTruthy();
  });

  it("shows a submission of a form without approval as sent", async () => {
    server.use(
      meHandler(withWork(["forms.submission.create"])),
      ...background(),
      http.get("*/api/v1/forms/open", () => HttpResponse.json([FORM])),
      http.get("*/api/v1/forms/me/submissions", () =>
        page([{ ...SUBMISSION, approval_request_id: null }]),
      ),
    );
    renderApp("/forms");
    const rows = await screen.findAllByRole("link", { name: "IT support" });
    const row = rows.map((r) => r.closest("tr")).find(Boolean) as HTMLElement;
    expect(within(row).getByText("Sent")).toBeTruthy();
    expect(screen.queryByText("Waiting for approval")).toBeNull();
  });

  it("fills in a form and sends the answers", async () => {
    let body: unknown = null;
    server.use(
      meHandler(withWork(["forms.submission.create"])),
      ...background(),
      csrf,
      http.get("*/api/v1/forms/open/f1", () => HttpResponse.json(FORM)),
      http.post("*/api/v1/forms/open/f1", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(SUBMISSION, { status: 201 });
      }),
      http.get("*/api/v1/forms/my/s1", () => HttpResponse.json(SUBMISSION)),
      http.get("*/api/v1/forms/me/submissions/s1", () => HttpResponse.json(SUBMISSION)),
    );
    renderApp("/forms/f1/fill");
    fireEvent.change(await screen.findByLabelText("What is wrong?"), {
      target: { value: "Screen" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(body).toEqual({ values: { subject: "Screen" } }));
  });

  it("shows the server's problems under the right question", async () => {
    server.use(
      meHandler(withWork(["forms.submission.create"])),
      ...background(),
      csrf,
      http.get("*/api/v1/forms/open/f1", () => HttpResponse.json(FORM)),
      http.post("*/api/v1/forms/open/f1", () =>
        HttpResponse.json(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "bad",
              details: [
                { field: "values.subject", code: "REQUIRED", message: "This field is required." },
              ],
              request_id: "r",
            },
          },
          { status: 400 },
        ),
      ),
    );
    renderApp("/forms/f1/fill");
    fireEvent.click(await screen.findByRole("button", { name: "Send" }));
    expect(await screen.findByText("This field is required.")).toBeTruthy();
  });

  it("lets the sender withdraw a submission that waits for approval", async () => {
    let cancelled = false;
    server.use(
      meHandler(withWork(["forms.submission.create"])),
      ...background(),
      csrf,
      http.get("*/api/v1/forms/me/submissions/s1", () => HttpResponse.json(SUBMISSION)),
      http.post("*/api/v1/forms/me/submissions/s1/cancel", () => {
        cancelled = true;
        return HttpResponse.json({ ...SUBMISSION, status: "cancelled", can_cancel: false });
      }),
    );
    renderApp("/forms/my/s1");
    fireEvent.click(await screen.findByRole("button", { name: "Withdraw" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Withdraw" }));
    await waitFor(() => expect(cancelled).toBe(true));
  });

  it("keeps the types of questions that have answers when a manager edits the form", async () => {
    server.use(
      meHandler(withWork(["forms.form.manage"], ["forms"], "organization")),
      ...background(),
      http.get("*/api/v1/forms/f1", () =>
        HttpResponse.json({
          ...FORM,
          audience: "everyone",
          audience_ids: [],
          is_active: true,
          accepts_submissions: true,
          submission_count: 3,
        }),
      ),
      http.get("*/api/v1/forms/access-levels", () => HttpResponse.json([])),
    );
    renderApp("/forms/manage/f1");
    expect(await screen.findByText(/keeps its type and is retired/)).toBeTruthy();
    const types = (await screen.findAllByLabelText("Answer type")) as HTMLSelectElement[];
    expect(types.every((s) => s.disabled)).toBe(true);
  });

  it("downloads submissions of one chosen form", async () => {
    server.use(
      meHandler(withWork(["forms.submission.view"], ["forms"], "organization")),
      ...background(),
      http.get("*/api/v1/forms/submissions", () => page([SUBMISSION])),
    );
    renderApp("/forms/submissions");
    expect(await screen.findByText("Choose a form to download its submissions.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Download CSV" })).toBeNull();
    await screen.findByRole("option", { name: "IT support" });
    fireEvent.change(screen.getByLabelText("Form"), { target: { value: "f1" } });
    expect(await screen.findByRole("button", { name: "Download CSV" })).toBeTruthy();
  });
});

describe("home cards", () => {
  it("shows tasks due today and waiting requisitions to someone who may use them", async () => {
    server.use(
      meHandler(withWork(["tasks.task.create", "requisitions.request.create"])),
      ...background(),
      csrf,
      http.get("*/api/v1/tasks/me", ({ request }) => {
        // The Home to-do list also asks for overdue tasks; this card asks for today's.
        const view = new URL(request.url).searchParams.get("view");
        if (view === "overdue") return page([]);
        expect(view).toBe("today");
        return page([TASK]);
      }),
      http.get("*/api/v1/requisitions/me", ({ request }) => {
        expect(new URL(request.url).searchParams.get("status")).toBe("submitted");
        return page([{ ...REQ, status: "submitted" }]);
      }),
    );
    renderApp("/");
    expect(await screen.findByRole("heading", { name: "My tasks due today" })).toBeTruthy();
    expect(await screen.findByRole("link", { name: "Send the report" })).toBeTruthy();
    expect(await screen.findByRole("heading", { name: "Pending requisitions" })).toBeTruthy();
    expect(screen.getByRole("link", { name: /REQ-2026-00001/ })).toBeTruthy();
  });

  it("leaves out the requisitions card when nothing waits", async () => {
    server.use(
      meHandler(withWork(["tasks.task.create", "requisitions.request.create"])),
      ...background(),
      csrf,
      http.get("*/api/v1/tasks/me", () => page([])),
      http.get("*/api/v1/requisitions/me", () => page([])),
    );
    renderApp("/");
    expect(await screen.findByText("Nothing is due today.")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Pending requisitions" })).toBeNull();
  });

  it("shows neither card while the modules are off", async () => {
    server.use(
      meHandler(withWork(["tasks.task.create", "requisitions.request.create"], [])),
      ...background(),
      csrf,
    );
    renderApp("/");
    await screen.findByRole("heading", { name: /Home|Welcome/i });
    expect(screen.queryByRole("heading", { name: "My tasks due today" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Pending requisitions" })).toBeNull();
  });
});

describe("choosing people", () => {
  it("searches the server for a project member instead of listing a fixed page", async () => {
    const asked: (string | null)[] = [];
    let added: unknown = null;
    server.use(
      meHandler(withWork([])),
      ...background(),
      csrf,
      http.get("*/api/v1/projects/p1", () => HttpResponse.json(PROJECT)),
      http.get("*/api/v1/projects/people", ({ request }) => {
        const q = new URL(request.url).searchParams.get("q");
        asked.push(q);
        return HttpResponse.json(
          q ? [{ id: "e9", employee_code: "E9", full_name: "Sara Ahmed" }] : [],
        );
      }),
      http.post("*/api/v1/projects/p1/members", async ({ request }) => {
        added = await request.json();
        return HttpResponse.json(PROJECT, { status: 201 });
      }),
    );
    renderApp("/projects/p1");
    fireEvent.click(await screen.findByRole("tab", { name: "Members" }));
    const box = await screen.findByRole("combobox", { name: "Add a member" });
    fireEvent.change(box, { target: { value: "Sara" } });
    fireEvent.click(await screen.findByRole("option", { name: /Sara Ahmed/ }));
    expect(asked).toContain("Sara");
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(added).toEqual({ employee_id: "e9", role: "member" }));
  });

  it("adds a watcher by searching and sends the watcher ids", async () => {
    let patched: Record<string, unknown> | null = null;
    server.use(
      meHandler(withWork(["tasks.task.create"])),
      ...background(),
      csrf,
      http.get("*/api/v1/tasks/lists", () => HttpResponse.json([])),
      http.get("*/api/v1/tasks/k1", () => HttpResponse.json({ ...TASK, can_edit: true })),
      http.get("*/api/v1/tasks/assignable", ({ request }) =>
        HttpResponse.json(
          new URL(request.url).searchParams.get("q")
            ? [{ id: "e9", employee_code: "E9", full_name: "Sara Ahmed" }]
            : [],
        ),
      ),
      http.patch("*/api/v1/tasks/k1", async ({ request }) => {
        patched = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(TASK);
      }),
    );
    renderApp("/tasks/k1");
    const box = await screen.findByRole("combobox", { name: "Add a watcher" });
    fireEvent.change(box, { target: { value: "Sara" } });
    fireEvent.click(await screen.findByRole("option", { name: /Sara Ahmed/ }));
    expect(await screen.findByLabelText("Sara Ahmed")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(patched?.watcher_ids).toEqual(["e9"]));
  });
});

describe("task changes reach the project", () => {
  it("reloads the board after a task is moved", async () => {
    let boards = 0;
    server.use(
      meHandler(withWork([])),
      ...background(),
      csrf,
      http.get("*/api/v1/projects/p1", () => HttpResponse.json(PROJECT)),
      http.get("*/api/v1/projects/p1/board", () => {
        boards += 1;
        return HttpResponse.json({
          columns: [
            { status: "todo", label: "To do", tasks: [{ ...TASK, can_progress: true }] },
            { status: "done", label: "Done", tasks: [] },
          ],
        });
      }),
      http.patch("*/api/v1/tasks/k1", () => HttpResponse.json({ ...TASK, status: "done" })),
    );
    renderApp("/projects/p1");
    fireEvent.click(await screen.findByRole("tab", { name: "Board" }));
    const select = await screen.findByLabelText("Status of Send the report");
    fireEvent.change(select, { target: { value: "done" } });
    await waitFor(() => expect(boards).toBeGreaterThan(1));
  });
});

describe("print / PDF", () => {
  it("opens my requisition as a PDF in the viewer", async () => {
    server.use(
      meHandler(withWork(["requisitions.request.create"])),
      ...background(),
      http.get("*/api/v1/requisitions/me/q1", () => HttpResponse.json(REQ)),
    );
    renderApp("/requisitions/q1");
    fireEvent.click(await screen.findByRole("button", { name: "Print / PDF" }));
    expect((await screen.findByTitle(/^requisition-.*\.pdf$/)).getAttribute("src")).toBe(
      "/api/v1/requisitions/me/q1/pdf",
    );
  });
});
