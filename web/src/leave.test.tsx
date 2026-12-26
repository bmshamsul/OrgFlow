/** Notifications, approvals and Leave: one test group per page, with the API mocked. */
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import {
  APPLY,
  background,
  csrf,
  meHandler,
  page,
  renderApp,
  server,
  startMockServer,
  withLeave,
  findNav,
} from "./test-utils";

startMockServer();

const ANNUAL = { id: "t1", name: "Annual", code: "AL", color: 0, paid: true };
const SICK = { id: "t2", name: "Sick", code: "SL", color: 1, paid: true };
const TYPE = (over: Record<string, unknown> = {}) => ({
  ...ANNUAL,
  annual_days: "18.00",
  carry_forward_max: "5.00",
  allows_half_day: true,
  allow_negative: false,
  requires_attachment: false,
  is_active: true,
  ...over,
});

const note = (over: Record<string, unknown> = {}) => ({
  id: "n1",
  source_module: "approvals",
  kind: "approval.requested",
  subject_type: "leave.application",
  subject_id: "a1",
  title: "Leave request from Mina",
  body: "Annual, 3 Mar",
  link: "/approvals/r1",
  created_at: "2026-12-10T08:00:00Z",
  read_at: null,
  ...over,
});

describe("navigation", () => {
  it("shows Leave and Approvals only while Leave is on and the person may use them", async () => {
    server.use(meHandler(withLeave(APPLY)), ...background(0, 2));
    renderApp("/");
    const nav = await findNav();
    expect(within(nav).getByRole("link", { name: "My leave" })).toBeTruthy();
    expect(within(nav).getByRole("link", { name: "Approvals" })).toBeTruthy();
    expect(within(nav).queryByRole("link", { name: "Team leave" })).toBeNull();
    expect(within(nav).queryByRole("link", { name: "Leave settings" })).toBeNull();
    await waitFor(() =>
      expect(
        within(nav).getByRole("link", { name: "Approvals" }).getAttribute("aria-describedby"),
      ).toBeTruthy(),
    );
    expect(screen.getByText("2 waiting for your decision")).toBeTruthy();
  });

  it("shows neither when the Leave module is off", async () => {
    const me = withLeave(APPLY);
    me.modules = me.modules.filter((m) => m.key !== "leave");
    server.use(meHandler(me), ...background());
    renderApp("/");
    const nav = await findNav();
    expect(within(nav).queryByRole("link", { name: "My leave" })).toBeNull();
    expect(within(nav).queryByRole("link", { name: "Approvals" })).toBeNull();
  });

  it("hides Approvals while the feature that submits requests is off", async () => {
    const me = withLeave(APPLY);
    me.modules = me.modules.map((m) =>
      m.key === "leave"
        ? { ...m, features: m.features.filter((f) => f !== "leave.applications") }
        : m,
    );
    server.use(meHandler(me), ...background());
    renderApp("/");
    const nav = await findNav();
    expect(within(nav).queryByRole("link", { name: "Approvals" })).toBeNull();
  });

  it("offers workflow settings to a holder of approvals.workflow.manage", async () => {
    server.use(
      meHandler(withLeave({ "approvals.workflow.manage": ["organization"] })),
      ...background(),
    );
    renderApp("/");
    const nav = await findNav();
    expect(within(nav).getByRole("link", { name: "Approval workflows" })).toBeTruthy();
  });
});

describe("notifications", () => {
  it("shows the unread count on the bell, lists the latest, marks all read and opens a link", async () => {
    let unread = 2;
    const read: string[] = [];
    server.use(
      meHandler(withLeave(APPLY)),
      csrf,
      http.get("*/api/v1/notifications/unread-count", () => HttpResponse.json({ count: unread })),
      http.get("*/api/v1/approvals/inbox", () => page([])),
      http.get("*/api/v1/employees/e1", () =>
        HttpResponse.json({
          id: "e1",
          employee_code: "E1",
          first_name: "Asha",
          last_name: "Rahman",
          full_name: "Asha Rahman",
          job_title: "Engineer",
          department: null,
          branch: null,
          manager: null,
          status: "active",
        }),
      ),
      http.get("*/api/v1/employees", () => page([])),
      http.get("*/api/v1/notifications", () =>
        page([
          note(),
          note({
            id: "n2",
            title: "Your leave was approved",
            link: "/leave",
            read_at: "2026-12-10T09:00:00Z",
          }),
        ]),
      ),
      http.post("*/api/v1/notifications/n1/read", () => {
        read.push("n1");
        unread -= 1;
        return HttpResponse.json({});
      }),
      http.post("*/api/v1/notifications/read-all", () => {
        unread = 0;
        return HttpResponse.json({ updated: 1 });
      }),
      http.get("*/api/v1/approvals/requests/r1", () =>
        HttpResponse.json(
          { error: { code: "NOT_FOUND", message: "x", details: [], request_id: "r" } },
          { status: 404 },
        ),
      ),
    );
    renderApp("/");
    const bell = await screen.findByRole("button", { name: "Notifications, 2 unread" });
    fireEvent.click(bell);
    const panel = await screen.findByRole("region", { name: "Latest notifications" });
    expect(await within(panel).findByText("Leave request from Mina")).toBeTruthy();
    expect(within(panel).getByText("Your leave was approved")).toBeTruthy();
    fireEvent.click(within(panel).getByRole("button", { name: "Mark all as read" }));
    await waitFor(() => expect(unread).toBe(0));
    await waitFor(() => expect(screen.getByRole("button", { name: "Notifications" })).toBeTruthy());
    fireEvent.click(within(panel).getAllByRole("button", { name: /Leave request from Mina/ })[0]!);
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Latest notifications" })).toBeNull(),
    );
    expect(await screen.findByRole("heading", { name: /not found/i })).toBeTruthy();
    expect(read).toContain("n1");
  });

  it("closes the bell panel when focus moves out of it with Tab", async () => {
    server.use(
      meHandler(withLeave(APPLY)),
      csrf,
      http.get("*/api/v1/notifications/unread-count", () => HttpResponse.json({ count: 1 })),
      http.get("*/api/v1/approvals/inbox", () => page([])),
      http.get("*/api/v1/employees", () => page([])),
      http.get("*/api/v1/notifications", () => page([note()])),
    );
    renderApp("/");
    const bell = await screen.findByRole("button", { name: "Notifications, 1 unread" });
    fireEvent.click(bell);
    const panel = await screen.findByRole("region", { name: "Latest notifications" });
    // Focus moving between the bell and its panel keeps it open.
    fireEvent.blur(bell, { relatedTarget: within(panel).getAllByRole("button")[0] });
    expect(screen.getByRole("region", { name: "Latest notifications" })).toBeTruthy();
    const last =
      within(panel).getAllByRole("link").at(-1) ?? within(panel).getAllByRole("button").at(-1)!;
    fireEvent.blur(last, { relatedTarget: document.body });
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Latest notifications" })).toBeNull(),
    );
  });

  it("refreshes the unread count when the window comes back into focus", async () => {
    let unread = 0;
    server.use(
      meHandler(withLeave(APPLY)),
      csrf,
      http.get("*/api/v1/notifications/unread-count", () => HttpResponse.json({ count: unread })),
      http.get("*/api/v1/approvals/inbox", () => page([])),
      http.get("*/api/v1/employees/e1", () =>
        HttpResponse.json({
          id: "e1",
          employee_code: "E1",
          first_name: "Asha",
          last_name: "Rahman",
          full_name: "Asha Rahman",
          job_title: "Engineer",
          department: null,
          branch: null,
          manager: null,
          status: "active",
        }),
      ),
      http.get("*/api/v1/employees", () => page([])),
    );
    renderApp("/");
    await screen.findByRole("button", { name: "Notifications" });
    unread = 3;
    window.dispatchEvent(new Event("visibilitychange"));
    expect(await screen.findByRole("button", { name: "Notifications, 3 unread" })).toBeTruthy();
  });

  it("lists everything on the page, filters to unread and marks one read", async () => {
    const seen: string[] = [];
    let marked = false;
    server.use(
      meHandler(withLeave(APPLY)),
      ...background(1),
      http.get("*/api/v1/notifications", ({ request }) => {
        const unreadOnly = new URL(request.url).searchParams.get("unread") === "true";
        seen.push(unreadOnly ? "unread" : "all");
        return page(
          unreadOnly
            ? [note()]
            : [note(), note({ id: "n2", title: "Older", read_at: "2026-12-09T09:00:00Z" })],
        );
      }),
      http.post("*/api/v1/notifications/n1/read", () => {
        marked = true;
        return HttpResponse.json({});
      }),
    );
    renderApp("/notifications");
    expect(await screen.findByText("Older")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "Unread" }));
    await waitFor(() => expect(screen.queryByText("Older")).toBeNull());
    expect(seen).toContain("unread");
    fireEvent.click(await screen.findByRole("button", { name: /Mark as read/ }));
    await waitFor(() => expect(screen.getByText("Leave request from Mina")).toBeTruthy());
    await waitFor(() => expect(marked).toBe(true));
  });

  it("says whether push is on for the organization, and that the web sends none", async () => {
    server.use(
      meHandler(withLeave(APPLY)),
      ...background(),
      http.get("*/api/v1/notifications", () => page([])),
    );
    renderApp("/notifications");
    expect((await screen.findByTestId("push-status")).textContent).toContain(
      "Push notifications are on for this organization.",
    );
    expect(screen.getByTestId("push-preview-note").textContent).toContain(
      "only says there is something new",
    );
    expect(screen.getByTestId("push-preview-note").textContent).toContain("sends no push messages");
  });

  it("says push is off when the feature is switched off", async () => {
    const me = withLeave(APPLY);
    server.use(
      meHandler({
        ...me,
        modules: me.modules.map((m) =>
          m.key === "notifications" ? { ...m, features: ["notifications.in-app"] } : m,
        ),
      }),
      ...background(),
      http.get("*/api/v1/notifications", () => page([])),
    );
    renderApp("/notifications");
    expect((await screen.findByTestId("push-status")).textContent).toContain(
      "Push notifications are switched off for this organization.",
    );
    expect(screen.queryByTestId("push-preview-note")).toBeNull();
  });

  it("says so when there is nothing", async () => {
    server.use(
      meHandler(withLeave(APPLY)),
      ...background(),
      http.get("*/api/v1/notifications", () => page([])),
    );
    renderApp("/notifications");
    expect(await screen.findByText("No notifications yet")).toBeTruthy();
  });
});

const REQUEST = {
  id: "r1",
  subject_module: "leave",
  subject_type: "leave.application",
  subject_id: "a1",
  title: "Annual leave",
  summary: "Mina Chowdhury, 3 Mar to 5 Mar",
  status: "pending",
  current_level: 1,
  levels: [{ order: 1, name: "Line manager", rule: "line_manager" }],
  requested_by: { id: "u9", name: "Mina Chowdhury" },
  created_at: "2026-12-10T08:00:00Z",
  decided_at: null,
  resubmission_of: null,
  is_requester: false,
  can_decide: true,
  can_cancel: false,
  steps: [
    {
      level: 1,
      approver: { id: "u1", name: "Asha Rahman" },
      decision: null,
      closed: false,
      comment: "",
      decided_at: null,
    },
  ],
  comments: [],
  subject: {
    fields: [
      { key: "dates", label: "Dates", value: "3 Mar to 5 Mar 2027" },
      { key: "days", label: "Days", value: "3" },
      { key: "balance", label: "Balance after this request", value: "15 days" },
    ],
    attachments: [{ id: "f1", name: "note.pdf", size: 2048 }],
  },
};

describe("approvals", () => {
  it("lists what waits for me and opens a request with its details and history", async () => {
    server.use(
      meHandler(withLeave(APPLY)),
      ...background(0, 1),
      http.get("*/api/v1/approvals/requests/r1", () => HttpResponse.json(REQUEST)),
    );
    renderApp("/approvals");
    fireEvent.click(await screen.findByRole("link", { name: "Annual leave" }));
    expect(await screen.findByText("Balance after this request")).toBeTruthy();
    expect(screen.getByText("15 days")).toBeTruthy();
    expect(screen.getByText("Mina Chowdhury submitted the request")).toBeTruthy();
    expect(screen.getByText(/Waiting for Asha Rahman/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /note\.pdf/ })).toBeTruthy();
  });

  it("approves after a confirmation, with an optional comment", async () => {
    let sent: unknown = null;
    server.use(
      meHandler(withLeave(APPLY)),
      ...background(0, 1),
      http.get("*/api/v1/approvals/requests/r1", () => HttpResponse.json(REQUEST)),
      http.post("*/api/v1/approvals/requests/r1/approve", async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json({ ...REQUEST, status: "approved", can_decide: false });
      }),
    );
    renderApp("/approvals/r1");
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Comment (optional)"), {
      target: { value: "Enjoy" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(sent).toEqual({ comment: "Enjoy", level: 1 }));
    expect(await screen.findByText("Request approved")).toBeTruthy();
  });

  it("will not reject without a comment, then rejects with one", async () => {
    let sent: unknown = null;
    server.use(
      meHandler(withLeave(APPLY)),
      ...background(0, 1),
      http.get("*/api/v1/approvals/requests/r1", () => HttpResponse.json(REQUEST)),
      http.post("*/api/v1/approvals/requests/r1/reject", async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json({ ...REQUEST, status: "rejected", can_decide: false });
      }),
    );
    renderApp("/approvals/r1");
    fireEvent.click(await screen.findByRole("button", { name: "Reject" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Reject" }));
    expect(await within(dialog).findByText("Write a comment to reject.")).toBeTruthy();
    expect(sent).toBeNull();
    fireEvent.change(within(dialog).getByLabelText(/Why are you rejecting it/), {
      target: { value: "Busy week" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Reject" }));
    await waitFor(() => expect(sent).toEqual({ comment: "Busy week", level: 1 }));
  });

  it("shows decisions with their comments, and a blocked notice", async () => {
    server.use(
      meHandler(withLeave(APPLY)),
      ...background(),
      http.get("*/api/v1/approvals/requests/r1", () =>
        HttpResponse.json({
          ...REQUEST,
          status: "blocked",
          can_decide: false,
          can_cancel: true,
          is_requester: true,
          steps: [
            {
              level: 1,
              approver: { id: "u2", name: "Karim Hossain" },
              decision: "rejected",
              comment: "Not now",
              decided_at: "2026-12-11T08:00:00Z",
            },
          ],
        }),
      ),
    );
    renderApp("/approvals/r1");
    expect(await screen.findByText(/Karim Hossain rejected/)).toBeTruthy();
    expect(screen.getByText("“Not now”")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("blocked");
    expect(screen.getByRole("button", { name: "Withdraw request" })).toBeTruthy();
  });

  it("does not say a step is waiting once another approver settled the level", async () => {
    server.use(
      meHandler(withLeave(APPLY)),
      ...background(),
      http.get("*/api/v1/approvals/requests/r1", () =>
        HttpResponse.json({
          ...REQUEST,
          current_level: 2,
          levels: [
            { order: 1, name: "Team", rule: "role" },
            { order: 2, name: "Head", rule: "department_head" },
          ],
          can_decide: false,
          steps: [
            {
              level: 1,
              approver: { id: "u2", name: "Karim Hossain" },
              decision: "approved",
              closed: false,
              comment: "",
              decided_at: "2026-12-11T08:00:00Z",
            },
            {
              level: 1,
              approver: { id: "u3", name: "Rina Das" },
              decision: null,
              closed: true,
              comment: "",
              decided_at: null,
            },
            {
              level: 2,
              approver: { id: "u4", name: "Sam Head" },
              decision: null,
              closed: false,
              comment: "",
              decided_at: null,
            },
          ],
        }),
      ),
    );
    renderApp("/approvals/r1");
    expect(await screen.findByText(/Waiting for Sam Head/)).toBeTruthy();
    expect(screen.queryByText(/Waiting for Rina Das/)).toBeNull();
    expect(screen.getByText(/Karim Hossain approved/)).toBeTruthy();
  });

  it("shows my requests with their status and filters by it", async () => {
    const asked: (string | null)[] = [];
    server.use(
      meHandler(withLeave(APPLY)),
      ...background(),
      http.get("*/api/v1/approvals/history", ({ request }) => {
        asked.push(new URL(request.url).searchParams.get("status"));
        return page([
          { ...REQUEST, status: "approved", requested_by: { id: "u1", name: "Asha Rahman" } },
        ]);
      }),
    );
    renderApp("/approvals?tab=requests");
    expect(await screen.findByText("Approved", { selector: ".pill" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Filter by status"), { target: { value: "rejected" } });
    await waitFor(() => expect(asked).toContain("rejected"));
  });

  it("says when nothing waits", async () => {
    server.use(meHandler(withLeave(APPLY)), ...background());
    renderApp("/approvals");
    expect(await screen.findByText("Nothing is waiting for you")).toBeTruthy();
  });
});

describe("approval workflow settings", () => {
  const workflow = {
    id: null,
    key: "leave.application",
    subject_type: "leave.application",
    subject_module: "leave",
    name: "Leave applications",
    is_active: true,
    is_default: true,
    updated_at: null,
    levels: [{ order: 1, approver_rule: "line_manager", rule_param: "", name: "", rule_name: "x" }],
  };

  it("adds a level, chooses the approver rule and saves in order", async () => {
    let sent: { levels: unknown[] } | null = null;
    const me = withLeave({
      "approvals.workflow.manage": ["organization"],
      "accounts.user.view": ["organization"],
      "accounts.role.view": ["organization"],
    });
    server.use(
      meHandler(me),
      ...background(),
      http.get("*/api/v1/approvals/workflows", () => HttpResponse.json([workflow])),
      http.get("*/api/v1/roles", () =>
        page([
          {
            id: "ro1",
            name: "HR Officer",
            description: "",
            is_system: false,
            is_active: true,
            grants: [],
            active_holders: 1,
          },
        ]),
      ),
      http.put("*/api/v1/approvals/workflows/leave.application", async ({ request }) => {
        sent = (await request.json()) as { levels: unknown[] };
        return HttpResponse.json({
          ...workflow,
          is_default: false,
          id: "w1",
          updated_at: "2026-12-14T00:00:00Z",
        });
      }),
    );
    renderApp("/settings/approvals");
    expect(
      await screen.findByText("This is the standard setup. Save changes to make it your own."),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add level" }));
    fireEvent.change(screen.getByLabelText("Who approves level 2"), { target: { value: "role" } });
    const choose = await screen.findByRole("combobox", { name: "Access level for level 2" });
    fireEvent.click(choose);
    fireEvent.click(await screen.findByRole("option", { name: "HR Officer" }));
    fireEvent.click(screen.getByRole("button", { name: "Move level 2 up" }));
    fireEvent.click(screen.getByRole("button", { name: "Save workflow" }));
    await waitFor(() => expect(sent).not.toBeNull());
    expect(sent!.levels).toEqual([
      { approver_rule: "role", rule_param: "ro1", name: "", when_unavailable: "pass_up" },
      { approver_rule: "line_manager", rule_param: "", name: "", when_unavailable: "pass_up" },
    ]);
    expect(await screen.findByText("Workflow saved")).toBeTruthy();
  });

  it("offers pass up or wait for each level and saves the choice", async () => {
    let sent: { levels: Record<string, unknown>[] } | null = null;
    server.use(
      meHandler(withLeave({ "approvals.workflow.manage": ["organization"] })),
      ...background(),
      http.get("*/api/v1/approvals/workflows", () => HttpResponse.json([workflow])),
      http.put("*/api/v1/approvals/workflows/leave.application", async ({ request }) => {
        sent = (await request.json()) as { levels: Record<string, unknown>[] };
        return HttpResponse.json({ ...workflow, is_default: false, id: "w1", updated_at: "x" });
      }),
    );
    renderApp("/settings/approvals");
    const choice = (await screen.findByLabelText(
      "If the approver is away or has no account (level 1)",
    )) as HTMLSelectElement;
    expect(choice.value).toBe("pass_up");
    expect(Array.from(choice.options).map((o) => o.textContent)).toEqual([
      "Pass to their manager (chain of command)",
      "Wait",
    ]);
    fireEvent.change(choice, { target: { value: "wait" } });
    fireEvent.click(screen.getByRole("button", { name: "Save workflow" }));
    await waitFor(() => expect(sent).not.toBeNull());
    expect(sent!.levels[0]?.when_unavailable).toBe("wait");
  });

  it("shows the stored choice of a level", async () => {
    server.use(
      meHandler(withLeave({ "approvals.workflow.manage": ["organization"] })),
      ...background(),
      http.get("*/api/v1/approvals/workflows", () =>
        HttpResponse.json([
          { ...workflow, levels: [{ ...workflow.levels[0], when_unavailable: "wait" }] },
        ]),
      ),
    );
    renderApp("/settings/approvals");
    const choice = (await screen.findByLabelText(
      "If the approver is away or has no account (level 1)",
    )) as HTMLSelectElement;
    expect(choice.value).toBe("wait");
  });

  it("does not offer yourself or the system access level as an approver", async () => {
    const person = (id: string, name: string, over: Record<string, unknown> = {}) => ({
      id,
      email: `${name.toLowerCase()}@example.invalid`,
      display_name: name,
      is_active: true,
      ...over,
    });
    server.use(
      meHandler(
        withLeave({
          "approvals.workflow.manage": ["organization"],
          "accounts.user.view": ["organization"],
          "accounts.role.view": ["organization"],
        }),
      ),
      ...background(),
      http.get("*/api/v1/approvals/workflows", () => HttpResponse.json([workflow])),
      http.get("*/api/v1/users", () =>
        page([
          person("u1", "Asha"),
          person("u2", "Karim"),
          person("u3", "Gone", { is_active: false }),
        ]),
      ),
      http.get("*/api/v1/roles", () =>
        page([
          {
            id: "r1",
            name: "Administrator",
            is_system: true,
            is_active: true,
            grants: [],
            active_holders: 1,
          },
          {
            id: "ro1",
            name: "Leave approvers",
            is_system: false,
            is_active: true,
            grants: [],
            active_holders: 1,
          },
        ]),
      ),
    );
    renderApp("/settings/approvals");
    fireEvent.click(await screen.findByRole("button", { name: "Add level" }));
    fireEvent.change(screen.getByLabelText("Who approves level 2"), { target: { value: "user" } });
    const people = await screen.findByRole("combobox", { name: "Person for level 2" });
    fireEvent.click(people);
    expect(await screen.findByRole("option", { name: "Karim" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "Asha" })).toBeNull();
    expect(screen.queryByRole("option", { name: "Gone" })).toBeNull();
    fireEvent.change(screen.getByLabelText("Who approves level 2"), { target: { value: "role" } });
    const levels = await screen.findByRole("combobox", { name: "Access level for level 2" });
    fireEvent.click(levels);
    expect(await screen.findByRole("option", { name: "Leave approvers" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "Administrator" })).toBeNull();
  });

  it("shows the server's reason when a named approver is refused", async () => {
    server.use(
      meHandler(
        withLeave({
          "approvals.workflow.manage": ["organization"],
          "accounts.user.view": ["organization"],
        }),
      ),
      ...background(),
      http.get("*/api/v1/approvals/workflows", () => HttpResponse.json([workflow])),
      http.get("*/api/v1/users", () =>
        page([{ id: "u2", email: "k@example.invalid", display_name: "Karim", is_active: true }]),
      ),
      http.put("*/api/v1/approvals/workflows/leave.application", () =>
        HttpResponse.json(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "One or more fields are invalid.",
              details: [
                {
                  field: "levels[1].rule_param",
                  code: "NOT_AN_APPROVER",
                  message: "This person is not allowed to approve this kind of request.",
                },
              ],
              request_id: "x",
            },
          },
          { status: 400 },
        ),
      ),
    );
    renderApp("/settings/approvals");
    fireEvent.click(await screen.findByRole("button", { name: "Add level" }));
    fireEvent.change(screen.getByLabelText("Who approves level 2"), { target: { value: "user" } });
    const people = await screen.findByRole("combobox", { name: "Person for level 2" });
    fireEvent.click(people);
    fireEvent.click(await screen.findByRole("option", { name: "Karim" }));
    fireEvent.click(screen.getByRole("button", { name: "Save workflow" }));
    expect(
      await screen.findByText("This person is not allowed to approve this kind of request."),
    ).toBeTruthy();
  });

  it("removes a level but never the last one", async () => {
    server.use(
      meHandler(withLeave({ "approvals.workflow.manage": ["organization"] })),
      ...background(),
      http.get("*/api/v1/approvals/workflows", () =>
        HttpResponse.json([
          {
            ...workflow,
            is_default: false,
            levels: [
              ...workflow.levels,
              { order: 2, approver_rule: "department_head", rule_param: "", name: "" },
            ],
          },
        ]),
      ),
    );
    renderApp("/settings/approvals");
    fireEvent.click(await screen.findByRole("button", { name: "Remove level 2" }));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Remove level 2" })).toBeNull(),
    );
    expect(
      (screen.getByRole("button", { name: "Remove level 1" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("gives the no-access page to someone without the permission", async () => {
    server.use(meHandler(withLeave(APPLY)), ...background());
    renderApp("/settings/approvals");
    expect(await screen.findByRole("heading", { name: /permission|access/i })).toBeTruthy();
  });
});

const BALANCES = [
  {
    leave_type: ANNUAL,
    year: 2026,
    entitlement: "18.00",
    carried: "2.00",
    used: "3.00",
    adjusted: "0.00",
    available: "17.00",
  },
  {
    leave_type: SICK,
    year: 2026,
    entitlement: "14.00",
    carried: "0.00",
    used: "0.00",
    adjusted: "0.00",
    available: "14.00",
  },
];
const APPLICATION = (over: Record<string, unknown> = {}) => ({
  id: "a1",
  employee: {
    id: "e1",
    employee_code: "E1",
    full_name: "Asha Rahman",
    department: { id: "d1", name: "Engineering" },
    branch: null,
  },
  leave_type: ANNUAL,
  start_date: "2027-03-03",
  end_date: "2027-03-05",
  half_day: false,
  days: "3.00",
  reason: "",
  status: "pending",
  attachments: [],
  approval_request_id: "r1",
  is_notice: false,
  resubmission_of: null,
  created_at: "2026-12-10T08:00:00Z",
  can_cancel: true,
  can_resubmit: false,
  ...over,
});

describe("my leave", () => {
  it("shows a card per leave type and my requests, and cancels one after confirming", async () => {
    let cancelled = false;
    server.use(
      meHandler(withLeave(APPLY)),
      ...background(),
      http.get("*/api/v1/leave/me/balances", () => HttpResponse.json(BALANCES)),
      http.get("*/api/v1/leave/me/applications", () => page([APPLICATION()])),
      http.post("*/api/v1/leave/me/applications/a1/cancel", () => {
        cancelled = true;
        return HttpResponse.json(APPLICATION({ status: "cancelled", can_cancel: false }));
      }),
    );
    renderApp("/leave");
    const annual = await screen.findByRole("listitem", { name: "Annual" });
    expect(within(annual).getByText("17")).toBeTruthy();
    expect(within(annual).getByText("3 used of 20")).toBeTruthy();
    expect(screen.getByRole("listitem", { name: "Sick" })).toBeTruthy();
    expect(await screen.findByText("Pending", { selector: ".pill" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Cancel leave/ }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel leave" }));
    await waitFor(() => expect(cancelled).toBe(true));
  });

  it("explains when the account is not linked to an employee", async () => {
    const none = () =>
      HttpResponse.json(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "x",
            details: [
              {
                field: null,
                code: "NO_EMPLOYEE",
                message: "Your account is not linked to an active employee.",
              },
            ],
            request_id: "r",
          },
        },
        { status: 400 },
      );
    server.use(
      meHandler(withLeave(APPLY)),
      ...background(),
      http.get("*/api/v1/leave/me/balances", none),
      http.get("*/api/v1/leave/me/applications", none),
    );
    renderApp("/leave");
    expect(
      await screen.findByText("Your account is not linked to an employee record"),
    ).toBeTruthy();
  });

  it("asks for the next year's balances with the year switch", async () => {
    const years: string[] = [];
    server.use(
      meHandler(withLeave(APPLY)),
      ...background(),
      http.get("*/api/v1/leave/me/balances", ({ request }) => {
        years.push(new URL(request.url).searchParams.get("year") ?? "");
        return HttpResponse.json(BALANCES);
      }),
      http.get("*/api/v1/leave/me/applications", () => page([])),
    );
    renderApp("/leave");
    await screen.findByRole("listitem", { name: "Annual" });
    fireEvent.click(screen.getByRole("button", { name: "Next year" }));
    const next = String(new Date().getFullYear() + 1);
    await waitFor(() => expect(years).toContain(next));
  });
});

/** Shows the month of `day` in the request calendar (it opens on today's month). */
async function showMonthOf(day: string) {
  const want = new Intl.DateTimeFormat("en", { month: "long", year: "numeric" }).format(
    new Date(`${day}T00:00:00`),
  );
  for (let guard = 0; guard < 60; guard += 1) {
    if (document.getElementById("day-picker-title")?.textContent === want) return;
    const now = new Date();
    const target = new Date(`${day}T00:00:00`);
    const later = target > new Date(now.getFullYear(), now.getMonth(), 1);
    fireEvent.click(screen.getByRole("button", { name: later ? "Next month" : "Previous month" }));
  }
  throw new Error(`could not show ${day}`);
}

/** Taps the first and last day in the request calendar (both in the same month here). */
async function pickDays(first: string, last = first) {
  await showMonthOf(first);
  fireEvent.click(await screen.findByTestId(`leave-day-${first}`));
  if (last !== first) {
    await showMonthOf(last);
    fireEvent.click(screen.getByTestId(`leave-day-${last}`));
  }
}

describe("request leave", () => {
  const preview = {
    days: "2.00",
    ok: true,
    problems: [],
    years: [{ year: 2027, days: "2.00", balance_before: "17.00", balance_after: "15.00" }],
  };

  it("shows the days and the balance afterwards, then sends the request", async () => {
    let sent: Record<string, unknown> | null = null;
    server.use(
      meHandler(withLeave(APPLY)),
      ...background(),
      http.get("*/api/v1/leave/types", () =>
        HttpResponse.json([
          TYPE(),
          TYPE({ id: "t2", name: "Sick", allows_half_day: false, color: 1 }),
        ]),
      ),
      http.get("*/api/v1/leave/me/balances", () => HttpResponse.json(BALANCES)),
      http.get("*/api/v1/leave/me/applications", () => page([])),
      http.post("*/api/v1/leave/me/applications/preview", () => HttpResponse.json(preview)),
      http.post("*/api/v1/leave/me/applications", async ({ request }) => {
        sent = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(APPLICATION(), { status: 201 });
      }),
    );
    renderApp("/leave/request");
    const type = await screen.findByRole("combobox", { name: "Leave type" });
    fireEvent.click(type);
    fireEvent.click(await screen.findByRole("option", { name: "Annual" }));
    await pickDays("2027-03-03", "2027-03-04");
    expect(await screen.findByText("2 working days")).toBeTruthy();
    expect(screen.getByText(/Balance after, 2027: 15 days \(now 17\)/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Family event" } });
    fireEvent.click(screen.getByRole("button", { name: "Send request" }));
    await waitFor(() => expect(sent).not.toBeNull());
    expect(sent).toMatchObject({
      leave_type_id: "t1",
      start_date: "2027-03-03",
      end_date: "2027-03-04",
      half_day: false,
      reason: "Family event",
      attachment_file_id: null,
    });
    expect(await screen.findByText("Leave request sent")).toBeTruthy();
    expect(await screen.findByRole("listitem", { name: "Annual" })).toBeTruthy();
  });

  it("offers a half day only for one day of a type that allows it", async () => {
    server.use(
      meHandler(withLeave(APPLY)),
      ...background(),
      http.get("*/api/v1/leave/types", () => HttpResponse.json([TYPE()])),
      http.post("*/api/v1/leave/me/applications/preview", () =>
        HttpResponse.json({ ...preview, days: "0.50" }),
      ),
    );
    renderApp("/leave/request");
    fireEvent.click(await screen.findByRole("combobox", { name: "Leave type" }));
    fireEvent.click(await screen.findByRole("option", { name: "Annual" }));
    await pickDays("2027-03-03", "2027-03-04");
    expect(screen.queryByLabelText("Half day")).toBeNull();
    expect(screen.getByText("A half day is possible for a single day.")).toBeTruthy();
    await pickDays("2027-03-03");
    expect((screen.getByLabelText("Half day") as HTMLInputElement).disabled).toBe(false);
    fireEvent.click(screen.getByLabelText("Half day"));
    expect(await screen.findByText("0.5 working days")).toBeTruthy();
  });

  it("marks days off, holidays and leave I already have, and summarises the choice from the preview", async () => {
    const me = withLeave(APPLY);
    me.organization = { ...me.organization, weekly_off_days: ["friday", "saturday"] } as never;
    server.use(
      meHandler(me),
      ...background(),
      http.get("*/api/v1/leave/types", () => HttpResponse.json([TYPE()])),
      http.get("*/api/v1/leave/holidays", () =>
        HttpResponse.json([{ id: "h1", date: "2027-03-17", name: "Independence Day" }]),
      ),
      http.get("*/api/v1/leave/me/applications", () =>
        page([
          APPLICATION({ start_date: "2027-03-22", end_date: "2027-03-23", status: "approved" }),
          APPLICATION({ id: "a9", start_date: "2027-03-25", end_date: "2027-03-25" }),
          APPLICATION({
            id: "a8",
            start_date: "2027-03-29",
            end_date: "2027-03-29",
            status: "rejected",
          }),
        ]),
      ),
      http.post("*/api/v1/leave/me/applications/preview", () =>
        HttpResponse.json({ ...preview, days: "3.00" }),
      ),
    );
    renderApp("/leave/request");
    fireEvent.click(await screen.findByRole("combobox", { name: "Leave type" }));
    fireEvent.click(await screen.findByRole("option", { name: "Annual" }));
    await showMonthOf("2027-03-01");
    await waitFor(() =>
      expect(screen.getByTestId("leave-day-2027-03-17").getAttribute("aria-label")).toContain(
        "holiday, Independence Day",
      ),
    );
    expect(screen.getByTestId("leave-day-2027-03-05").getAttribute("aria-label")).toContain(
      "Weekly day off",
    );
    await waitFor(() =>
      expect(screen.getByTestId("leave-day-2027-03-22").getAttribute("aria-label")).toContain(
        "leave already approved",
      ),
    );
    expect(screen.getByTestId("leave-day-2027-03-23").getAttribute("aria-label")).toContain(
      "leave already approved",
    );
    expect(screen.getByTestId("leave-day-2027-03-25").getAttribute("aria-label")).toContain(
      "waiting for approval",
    );
    // A rejected application does not block its days.
    expect(screen.getByTestId("leave-day-2027-03-29").getAttribute("aria-label")).not.toContain(
      "leave already",
    );
    await pickDays("2027-03-03", "2027-03-07");
    expect(await screen.findByText("3 to 7 Mar")).toBeTruthy();
    expect(screen.getByText("3 working days")).toBeTruthy();
    expect(screen.getByText(/Balance after, 2027: 15 days \(now 17\)/)).toBeTruthy();
  });

  it("says one working day for a single day", async () => {
    server.use(
      meHandler(withLeave(APPLY)),
      ...background(),
      http.get("*/api/v1/leave/types", () => HttpResponse.json([TYPE()])),
      http.post("*/api/v1/leave/me/applications/preview", () =>
        HttpResponse.json({ ...preview, days: "1.00" }),
      ),
    );
    renderApp("/leave/request");
    fireEvent.click(await screen.findByRole("combobox", { name: "Leave type" }));
    fireEvent.click(await screen.findByRole("option", { name: "Annual" }));
    await pickDays("2027-03-03");
    expect(await screen.findByText("Wed 3 Mar")).toBeTruthy();
    expect(screen.getByText("1 working day")).toBeTruthy();
  });

  it("shows what is wrong and blocks sending", async () => {
    server.use(
      meHandler(withLeave(APPLY)),
      ...background(),
      http.get("*/api/v1/leave/types", () => HttpResponse.json([TYPE()])),
      http.post("*/api/v1/leave/me/applications/preview", () =>
        HttpResponse.json({
          days: "5.00",
          ok: false,
          years: [],
          problems: [
            {
              field: "start_date",
              code: "OVERLAP",
              message: "You already have leave on some of these dates.",
            },
          ],
        }),
      ),
    );
    renderApp("/leave/request");
    fireEvent.click(await screen.findByRole("combobox", { name: "Leave type" }));
    fireEvent.click(await screen.findByRole("option", { name: "Annual" }));
    await pickDays("2027-03-03", "2027-03-07");
    expect(
      (await screen.findAllByText("You already have leave on some of these dates.")).length,
    ).toBeGreaterThan(0);
    const send = screen.getByRole("button", { name: "Send request" }) as HTMLButtonElement;
    expect(send.disabled).toBe(false);
    fireEvent.click(send);
    expect(
      await screen.findByText(
        "The request cannot be sent yet. Check the dates and the notes above.",
      ),
    ).toBeTruthy();
  });

  it("uploads the attachment before sending and requires it when the type does", async () => {
    let sent: Record<string, unknown> | null = null;
    let uploaded = "";
    server.use(
      meHandler(withLeave(APPLY)),
      ...background(),
      http.get("*/api/v1/leave/types", () =>
        HttpResponse.json([TYPE({ id: "t2", name: "Sick", requires_attachment: true })]),
      ),
      http.post("*/api/v1/leave/me/applications/preview", () => HttpResponse.json(preview)),
      http.post("*/api/v1/files", async ({ request }) => {
        uploaded = request.headers.get("content-type") ?? "";
        return HttpResponse.json(
          {
            id: "f9",
            name: "note.pdf",
            content_type: "application/pdf",
            size: 10,
            purpose: "leave.attachment",
          },
          { status: 201 },
        );
      }),
      http.post("*/api/v1/leave/me/applications", async ({ request }) => {
        sent = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(APPLICATION(), { status: 201 });
      }),
      http.get("*/api/v1/leave/me/balances", () => HttpResponse.json(BALANCES)),
      http.get("*/api/v1/leave/me/applications", () => page([])),
    );
    renderApp("/leave/request");
    fireEvent.click(await screen.findByRole("combobox", { name: "Leave type" }));
    fireEvent.click(await screen.findByRole("option", { name: "Sick" }));
    await pickDays("2027-03-03", "2027-03-04");
    await screen.findByText("2 working days");
    const send = screen.getByRole("button", { name: "Send request" }) as HTMLButtonElement;
    expect(send.disabled).toBe(false);
    fireEvent.click(send);
    expect(await screen.findByText("Add the attachment this leave type requires.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Attachment (required)"), {
      target: { files: [new File(["%PDF-1.4"], "note.pdf", { type: "application/pdf" })] },
    });
    expect(await screen.findByText("note.pdf")).toBeTruthy();
    expect(uploaded).toContain("multipart/form-data");
    await waitFor(() => expect(send.disabled).toBe(false));
    fireEvent.click(send);
    await waitFor(() => expect(sent).toMatchObject({ attachment_file_id: "f9" }));
    expect(await screen.findByRole("listitem", { name: "Annual" })).toBeTruthy();
  });
});

describe("the attachment limit", () => {
  it("shows the server's limit and refuses a larger file before uploading", async () => {
    let posted = false;
    server.use(
      meHandler(withLeave(APPLY)),
      ...background(),
      http.get("*/api/v1/leave/types", () =>
        HttpResponse.json([TYPE({ id: "t2", name: "Sick", requires_attachment: true })]),
      ),
      http.post("*/api/v1/files", () => {
        posted = true;
        return HttpResponse.json({}, { status: 201 });
      }),
    );
    renderApp("/leave/request");
    fireEvent.click(await screen.findByRole("combobox", { name: "Leave type" }));
    fireEvent.click(await screen.findByRole("option", { name: "Sick" }));
    expect(await screen.findByText(/video or audio file, up to 100 MB\./)).toBeTruthy();
    const big = new File(["x"], "big.pdf", { type: "application/pdf" });
    Object.defineProperty(big, "size", { value: 100 * 1024 * 1024 + 1 });
    fireEvent.change(screen.getByLabelText("Attachment (required)"), { target: { files: [big] } });
    expect(
      await screen.findByText("This file is larger than 100 MB. Choose a smaller one."),
    ).toBeTruthy();
    expect(posted).toBe(false);
  });
});

describe("one application", () => {
  it("shows the details of mine and links to its approval", async () => {
    server.use(
      meHandler(withLeave(APPLY)),
      ...background(),
      http.get("*/api/v1/leave/me/applications/a1", () =>
        HttpResponse.json(APPLICATION({ reason: "Wedding" })),
      ),
    );
    renderApp("/leave/applications/a1");
    expect(await screen.findByText("Wedding")).toBeTruthy();
    expect(screen.getByRole("link", { name: "See approval progress" }).getAttribute("href")).toBe(
      "/approvals/r1",
    );
  });
});

describe("an application whose reason the server leaves out", () => {
  it("shows the dates without an empty reason row or attachments", async () => {
    server.use(
      meHandler(withLeave({ "leave.application.view": ["organization"] })),
      ...background(),
      http.get("*/api/v1/leave/applications/a1", () =>
        HttpResponse.json(APPLICATION({ reason: "", attachments: undefined })),
      ),
    );
    renderApp("/leave/applications/a1");
    expect(await screen.findByText("Leave application")).toBeTruthy();
    expect(screen.queryByText("Reason")).toBeNull();
    expect(screen.queryByLabelText("Attachments")).toBeNull();
  });
});

describe("apply again", () => {
  const REJECTED = (over: Record<string, unknown> = {}) =>
    APPLICATION({
      status: "rejected",
      can_cancel: false,
      can_resubmit: true,
      reason: "Trip",
      ...over,
    });

  it("offers it on a rejected application of mine, and only once", async () => {
    server.use(
      meHandler(withLeave(APPLY)),
      ...background(),
      http.get("*/api/v1/leave/me/applications/a1", () => HttpResponse.json(REJECTED())),
      http.get("*/api/v1/leave/me/applications/a2", () =>
        HttpResponse.json(REJECTED({ id: "a2", can_resubmit: false })),
      ),
    );
    renderApp("/leave/applications/a1");
    const link = await screen.findByRole("link", { name: "Apply again" });
    expect(link.getAttribute("href")).toBe("/leave/request?again=a1");
  });

  it("does not offer it once it was applied for again", async () => {
    server.use(
      meHandler(withLeave(APPLY)),
      ...background(),
      http.get("*/api/v1/leave/me/applications/a2", () =>
        HttpResponse.json(REJECTED({ id: "a2", can_resubmit: false })),
      ),
    );
    renderApp("/leave/applications/a2");
    await screen.findByText("Trip");
    expect(screen.queryByRole("link", { name: "Apply again" })).toBeNull();
  });

  it("starts from the rejected request and sends it as a resubmission", async () => {
    let sent: Record<string, unknown> | null = null;
    server.use(
      meHandler(withLeave(APPLY)),
      ...background(),
      http.get("*/api/v1/leave/types", () => HttpResponse.json([TYPE()])),
      http.get("*/api/v1/leave/me/balances", () => HttpResponse.json(BALANCES)),
      http.get("*/api/v1/leave/me/applications", () => page([])),
      http.get("*/api/v1/leave/me/applications/a1", () => HttpResponse.json(REJECTED())),
      http.post("*/api/v1/leave/me/applications/preview", () =>
        HttpResponse.json({ days: "3.00", ok: true, problems: [], years: [] }),
      ),
      http.post("*/api/v1/leave/me/applications/a1/resubmit", async ({ request }) => {
        sent = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(APPLICATION({ id: "a3", resubmission_of: "a1" }), { status: 201 });
      }),
    );
    renderApp("/leave/request?again=a1");
    expect(await screen.findByRole("heading", { name: "Apply again" })).toBeTruthy();
    await waitFor(() =>
      expect((screen.getByLabelText("Reason") as HTMLTextAreaElement).value).toBe("Trip"),
    );
    // The rejected request's days are selected in the calendar; choose again.
    expect((await screen.findByTestId("leave-day-2027-03-03")).getAttribute("aria-selected")).toBe(
      "true",
    );
    await pickDays("2027-03-03", "2027-03-04");
    const send = await screen.findByRole("button", { name: "Send request" });
    await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false), {
      timeout: 4000,
    });
    fireEvent.click(send);
    await waitFor(() => expect(sent).not.toBeNull(), { timeout: 4000 });
    expect(sent).toMatchObject({
      leave_type_id: "t1",
      start_date: "2027-03-03",
      end_date: "2027-03-04",
      reason: "Trip",
    });
  });

  it("works when opened from the application page (the two pages share the application)", async () => {
    server.use(
      meHandler(withLeave(APPLY)),
      ...background(),
      http.get("*/api/v1/leave/types", () => HttpResponse.json([TYPE()])),
      http.get("*/api/v1/leave/me/balances", () => HttpResponse.json(BALANCES)),
      http.get("*/api/v1/leave/me/applications", () => page([])),
      http.get("*/api/v1/leave/me/applications/a1", () => HttpResponse.json(REJECTED())),
      http.post("*/api/v1/leave/me/applications/preview", () =>
        HttpResponse.json({ days: "3.00", ok: true, problems: [], years: [] }),
      ),
    );
    renderApp("/leave/applications/a1");
    fireEvent.click(await screen.findByRole("link", { name: "Apply again" }));
    expect(await screen.findByRole("heading", { name: "Apply again" })).toBeTruthy();
    await waitFor(() =>
      expect((screen.getByLabelText("Reason") as HTMLTextAreaElement).value).toBe("Trip"),
    );
  });

  it("shows the no-access page when the application cannot be applied for again", async () => {
    server.use(
      meHandler(withLeave(APPLY)),
      ...background(),
      http.get("*/api/v1/leave/types", () => HttpResponse.json([TYPE()])),
      http.get("*/api/v1/leave/me/applications/a1", () =>
        HttpResponse.json(REJECTED({ can_resubmit: false })),
      ),
    );
    renderApp("/leave/request?again=a1");
    expect(await screen.findByText(/not found|don.t have access|no access/i)).toBeTruthy();
  });
});

describe("team leave", () => {
  const VIEW = { "leave.application.view": ["reports"] };

  it("shows who is away on a month calendar and in a list below it", async () => {
    const today = new Date();
    const day = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-15`;
    server.use(
      meHandler(withLeave(VIEW)),
      ...background(),
      http.get("*/api/v1/leave/calendar", () =>
        HttpResponse.json([
          {
            application_id: "a1",
            employee: { id: "e2", full_name: "Mina Chowdhury" },
            leave_type: ANNUAL,
            start_date: day,
            end_date: day,
            half_day: false,
            days: "1.00",
            status: "approved",
          },
        ]),
      ),
      http.get("*/api/v1/leave/holidays", () => HttpResponse.json([])),
    );
    renderApp("/leave/team");
    const grid = await screen.findByRole("table", { name: /Leave calendar/ });
    expect((await within(grid).findAllByText("Mina Chowdhury")).length).toBeGreaterThan(0);
    const list = screen.getByRole("heading", { name: "Away this month" }).closest("section")!;
    expect(within(list).getByText("Mina Chowdhury")).toBeTruthy();
  });

  it("moves to the next month and asks for its dates", async () => {
    const asked: string[] = [];
    server.use(
      meHandler(withLeave(VIEW)),
      ...background(),
      http.get("*/api/v1/leave/calendar", ({ request }) => {
        asked.push(new URL(request.url).searchParams.get("from") ?? "");
        return HttpResponse.json([]);
      }),
      http.get("*/api/v1/leave/holidays", () => HttpResponse.json([])),
    );
    renderApp("/leave/team");
    await screen.findByRole("table", { name: /Leave calendar/ });
    const before = asked.length;
    fireEvent.click(screen.getByRole("button", { name: "Next month" }));
    await waitFor(() => expect(asked.length).toBeGreaterThan(before));
    expect(new Set(asked).size).toBeGreaterThan(1);
  });

  it("lists team applications and filters by status", async () => {
    const asked: (string | null)[] = [];
    server.use(
      meHandler(withLeave(VIEW)),
      ...background(),
      http.get("*/api/v1/leave/applications", ({ request }) => {
        asked.push(new URL(request.url).searchParams.get("status"));
        return page([
          APPLICATION({
            employee: {
              id: "e2",
              full_name: "Mina Chowdhury",
              department: { id: "d1", name: "Engineering" },
              branch: null,
            },
          }),
        ]);
      }),
      http.get("*/api/v1/leave/types", () => HttpResponse.json([TYPE()])),
    );
    renderApp("/leave/team?tab=applications");
    expect(await screen.findByRole("link", { name: "Mina Chowdhury" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Filter by status"), { target: { value: "approved" } });
    await waitFor(() => expect(asked).toContain("approved"));
  });

  it("is not available without the permission", async () => {
    server.use(meHandler(withLeave(APPLY)), ...background());
    renderApp("/leave/team");
    expect(
      await screen.findByRole("heading", { name: /not found|doesn.t exist|page/i }),
    ).toBeTruthy();
  });
});

describe("leave settings", () => {
  const MANAGE = { "leave.type.manage": ["organization"] };

  it("adds a leave type and a holiday, and removes a holiday after confirming", async () => {
    let created: Record<string, unknown> | null = null;
    let holiday: Record<string, unknown> | null = null;
    let removed = false;
    let holidays = [{ id: "h1", date: `${new Date().getFullYear()}-12-25`, name: "Christmas" }];
    server.use(
      meHandler(withLeave(MANAGE)),
      ...background(),
      http.get("*/api/v1/leave/types", () => HttpResponse.json([TYPE()])),
      http.post("*/api/v1/leave/types", async ({ request }) => {
        created = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(TYPE({ id: "t9", name: "Study" }), { status: 201 });
      }),
      http.get("*/api/v1/leave/holidays", () => HttpResponse.json(holidays)),
      http.post("*/api/v1/leave/holidays", async ({ request }) => {
        holiday = (await request.json()) as Record<string, unknown>;
        holidays = [
          ...holidays,
          { id: "h2", date: String(holiday.date), name: String(holiday.name) },
        ];
        return HttpResponse.json(holidays[1], { status: 201 });
      }),
      http.delete("*/api/v1/leave/holidays/h1", () => {
        removed = true;
        holidays = holidays.filter((h) => h.id !== "h1");
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderApp("/leave/settings");
    await screen.findByText("Annual");
    fireEvent.click(screen.getByRole("button", { name: "Add leave type" }));
    let dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "Study" } });
    fireEvent.change(within(dialog).getByLabelText("Code"), { target: { value: "ST" } });
    fireEvent.change(within(dialog).getByLabelText("Days per year"), { target: { value: "5" } });
    fireEvent.click(within(dialog).getByLabelText("Allow half days"));
    fireEvent.click(within(dialog).getByLabelText("Colour 3"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(created).not.toBeNull());
    expect(created).toMatchObject({
      name: "Study",
      code: "ST",
      annual_days: "5",
      allows_half_day: true,
      color: 2,
      paid: true,
    });

    fireEvent.click(await screen.findByRole("button", { name: "Add holiday" }));
    dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Date"), {
      target: { value: `${new Date().getFullYear()}-01-01` },
    });
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "New Year" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(holiday).toMatchObject({ name: "New Year" }));
    expect(await screen.findByText("New Year")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Delete Christmas" }));
    dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(removed).toBe(true));
  });

  it("shows the server's reason when a type is in use", async () => {
    server.use(
      meHandler(withLeave(MANAGE)),
      ...background(),
      http.get("*/api/v1/leave/types", () => HttpResponse.json([TYPE()])),
      http.get("*/api/v1/leave/holidays", () => HttpResponse.json([])),
      http.delete("*/api/v1/leave/types/t1", () =>
        HttpResponse.json(
          {
            error: {
              code: "CONFLICT",
              message: "This leave type is in use and cannot be deleted.",
              details: [],
              request_id: "r",
            },
          },
          { status: 409 },
        ),
      ),
    );
    renderApp("/leave/settings");
    fireEvent.click(await screen.findByRole("button", { name: "Delete Annual" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    expect(await within(dialog).findByRole("alert")).toBeTruthy();
  });
});

describe("leave report", () => {
  it("shows rows with a total and downloads the CSV with the same filters", async () => {
    let exported = "";
    server.use(
      meHandler(withLeave({ "leave.report.view": ["organization"] })),
      ...background(),
      http.get("*/api/v1/leave/types", () => HttpResponse.json([TYPE()])),
      http.get("*/api/v1/leave/reports/summary", () =>
        HttpResponse.json({
          from: "2026-01-01",
          to: "2026-12-31",
          status: "approved",
          total_days: "7.50",
          rows: [
            {
              department: { id: "d1", name: "Engineering" },
              leave_type: { id: "t1", name: "Annual", color: 0 },
              days: "7.50",
              applications: 3,
            },
          ],
        }),
      ),
      http.get("*/api/v1/leave/reports/summary/export", ({ request }) => {
        exported = new URL(request.url).search;
        return new HttpResponse("Department,Leave type\r\n", {
          headers: { "Content-Type": "text/csv" },
        });
      }),
    );
    URL.createObjectURL = () => "blob:x";
    URL.revokeObjectURL = () => undefined;
    renderApp("/leave/report");
    expect(await screen.findByText("Engineering")).toBeTruthy();
    expect(screen.getAllByText("7.5").length).toBeGreaterThan(1);
    fireEvent.click(screen.getByRole("button", { name: "Download CSV" }));
    await waitFor(() => expect(exported).toContain("status=approved"));
    expect(exported).toContain("from=");
  });
});

describe("employee leave tab", () => {
  const employee = {
    id: "e2",
    employee_code: "E2",
    first_name: "Mina",
    last_name: "Chowdhury",
    full_name: "Mina Chowdhury",
    job_title: "Analyst",
    work_email: "",
    work_phone: "",
    department: null,
    branch: null,
    manager: null,
    dotted_line_manager: null,
    status: "active",
    joined_on: null,
    left_on: null,
    created_at: "2026-01-01T00:00:00Z",
  };
  const permissions = {
    "people.employee.view": ["organization"],
    "leave.balance.view": ["organization"],
    "leave.balance.adjust": ["organization"],
  };

  it("shows balances and history, and adjusts a balance with a reason", async () => {
    let sent: Record<string, unknown> | null = null;
    server.use(
      meHandler(withLeave(permissions)),
      ...background(),
      http.get("*/api/v1/employees/e2", () => HttpResponse.json(employee)),
      http.get("*/api/v1/leave/types", () => HttpResponse.json([TYPE()])),
      http.get("*/api/v1/leave/employees/e2/balances", () => HttpResponse.json(BALANCES)),
      http.get("*/api/v1/leave/employees/e2/ledger", () =>
        page([
          {
            id: "l1",
            leave_type: ANNUAL,
            year: 2026,
            delta: "18.00",
            reason: "entitlement",
            ref: "",
            note: "",
            created_at: "2026-01-01T00:00:00Z",
          },
          {
            id: "l2",
            leave_type: ANNUAL,
            year: 2026,
            delta: "-3.00",
            reason: "taken",
            ref: "a1",
            note: "",
            created_at: "2026-03-01T00:00:00Z",
          },
        ]),
      ),
      http.post("*/api/v1/leave/employees/e2/adjustments", async ({ request }) => {
        sent = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(
          {
            id: "l3",
            leave_type: ANNUAL,
            year: 2026,
            delta: "2.00",
            reason: "adjustment",
            ref: "",
            note: "x",
            created_at: "2026-12-14T00:00:00Z",
          },
          { status: 201 },
        );
      }),
    );
    renderApp("/employees/e2?tab=leave");
    expect(await screen.findByText("Yearly entitlement")).toBeTruthy();
    expect(screen.getByText("Leave taken or requested")).toBeTruthy();
    expect(screen.getByText("+18")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Adjust balance" }));
    const dialog = await screen.findByRole("dialog");
    const save = within(dialog).getByRole("button", {
      name: "Save adjustment",
    }) as HTMLButtonElement;
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    expect(await within(dialog).findByText("Choose a type.")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("combobox", { name: "Leave type" }));
    fireEvent.click(await screen.findByRole("option", { name: "Annual" }));
    fireEvent.change(within(dialog).getByLabelText(/Days to add or remove/), {
      target: { value: "2" },
    });
    fireEvent.change(within(dialog).getByLabelText("Reason"), {
      target: { value: "Overtime on holiday" },
    });
    fireEvent.click(save);
    await waitFor(() => expect(sent).not.toBeNull());
    expect(sent).toMatchObject({ leave_type_id: "t1", days: "2", note: "Overtime on holiday" });
  });

  it("has no Leave tab without the permission", async () => {
    server.use(
      meHandler(withLeave({ "people.employee.view": ["organization"] })),
      ...background(),
      http.get("*/api/v1/employees/e2", () => HttpResponse.json(employee)),
    );
    renderApp("/employees/e2");
    await screen.findByRole("heading", { name: "Mina Chowdhury" });
    expect(screen.queryByRole("tab", { name: "Leave" })).toBeNull();
  });
});

describe("home", () => {
  it("shows who is away today and the pending approvals for those who may see them", async () => {
    server.use(
      meHandler(withLeave({ "leave.application.view": ["reports"] })),
      ...background(0, 2),
      http.get("*/api/v1/leave/calendar", () =>
        HttpResponse.json([
          {
            application_id: "a1",
            employee: { id: "e2", full_name: "Mina Chowdhury" },
            leave_type: ANNUAL,
            start_date: "2026-12-01",
            end_date: "2026-12-31",
            half_day: false,
            days: "5.00",
            status: "approved",
          },
        ]),
      ),
    );
    renderApp("/");
    expect(await screen.findByRole("heading", { name: "Who is away today" })).toBeTruthy();
    expect(await screen.findByText("Mina Chowdhury")).toBeTruthy();
    expect(await screen.findByRole("heading", { name: "Pending approvals" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "See all 2 waiting" })).toBeTruthy();
  });

  it("shows neither card while Leave is off", async () => {
    const me = withLeave({ "leave.application.view": ["reports"] });
    me.modules = me.modules.filter((m) => m.key !== "leave");
    server.use(meHandler(me), ...background());
    renderApp("/");
    await screen.findByRole("heading", { name: /Welcome/ });
    expect(screen.queryByRole("heading", { name: "Who is away today" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Pending approvals" })).toBeNull();
  });
});

// --- PO decision 2026-12-14: superiors, escalation and leave notices -----------------------------

describe("superiors and notices", () => {
  const TEAM_ROW = {
    id: "r7",
    subject_module: "leave",
    subject_type: "leave.application",
    title: "Leave request from Dina",
    summary: "Annual, 3 Mar to 5 Mar",
    status: "pending",
    current_level: 1,
    created_at: "2026-12-10T08:00:00Z",
    decided_at: null,
    is_notice: false,
    requested_by: { id: "u7", name: "Dina Das" },
    requester: { id: "e7", name: "Dina Das" },
  };
  const scoped = http.get("*/api/v1/approvals/inbox", ({ request }) => {
    const team = new URL(request.url).searchParams.get("scope") === "team";
    return HttpResponse.json({
      count: team ? 1 : 0,
      page: 1,
      page_size: 20,
      team_count: 1,
      results: team ? [TEAM_ROW] : [],
    });
  });

  it("has the tabs Assigned to me, My team's requests and My requests", async () => {
    server.use(meHandler(withLeave(APPLY)), scoped, ...background());
    renderApp("/approvals");
    const tabs = await screen.findAllByRole("tab");
    expect(tabs.map((x) => x.textContent)).toEqual([
      "Assigned to me",
      "My team's requests",
      "My requests",
    ]);
  });

  it("lists the open requests of people below me and names who they are for", async () => {
    server.use(meHandler(withLeave(APPLY)), scoped, ...background());
    renderApp("/approvals");
    fireEvent.click(await screen.findByRole("tab", { name: "My team's requests" }));
    expect(await screen.findByRole("link", { name: "Leave request from Dina" })).toBeTruthy();
    expect(screen.getByText("Dina Das")).toBeTruthy();
  });

  it("says so when the team has nothing open", async () => {
    server.use(meHandler(withLeave(APPLY)), ...background());
    renderApp("/approvals?tab=team");
    expect(await screen.findByText("No open requests from your team")).toBeTruthy();
  });

  const SUPERIOR = {
    ...REQUEST,
    decide_as: "superior",
    requester: { id: "e7", name: "Dina Das" },
    steps: [
      {
        level: 1,
        approver: { id: "u1", name: "Carol Khan" },
        decided_as: "approver",
        escalated_from: null,
        escalation_reason: "",
        created_at: "2026-12-10T08:00:00Z",
        decision: null,
        closed: false,
        comment: "",
        decided_at: null,
      },
    ],
  };

  it("asks for a confirmation that names whose superior I am", async () => {
    let sent: unknown = null;
    server.use(
      meHandler(withLeave(APPLY)),
      ...background(),
      http.get("*/api/v1/approvals/requests/r1", () => HttpResponse.json(SUPERIOR)),
      http.post("*/api/v1/approvals/requests/r1/approve", async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json({ ...SUPERIOR, status: "approved", can_decide: false });
      }),
    );
    renderApp("/approvals/r1");
    expect(
      await screen.findByText(
        "You are not the assigned approver. You may decide this as Dina Das's superior.",
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("You are deciding as Dina Das's superior.")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Approve" }));
    // The level shown is sent, so a late click cannot land on the next level.
    await waitFor(() => expect(sent).toEqual({ comment: "", level: 1 }));
  });

  it("shows the server's message when the request moved on before my click", async () => {
    server.use(
      meHandler(withLeave(APPLY)),
      ...background(),
      http.get("*/api/v1/approvals/requests/r1", () => HttpResponse.json(SUPERIOR)),
      http.post("*/api/v1/approvals/requests/r1/approve", () =>
        HttpResponse.json(
          {
            error: {
              code: "STATE_INVALID",
              message: "This request has moved on. Open it again to see where it stands.",
              details: [],
              request_id: "x",
            },
          },
          { status: 409 },
        ),
      ),
    );
    renderApp("/approvals/r1");
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Approve" }));
    // The dialog closes, so a second click cannot decide the next level unseen.
    expect(await screen.findByText(/moved on/)).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("does not talk about superiors to the assigned approver", async () => {
    server.use(
      meHandler(withLeave(APPLY)),
      ...background(),
      http.get("*/api/v1/approvals/requests/r1", () =>
        HttpResponse.json({ ...SUPERIOR, decide_as: "approver" }),
      ),
    );
    renderApp("/approvals/r1");
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByText(/as Dina Das's superior/)).toBeNull();
    expect(screen.queryByText(/not the assigned approver/)).toBeNull();
  });

  it("words the escalation by its reason", async () => {
    const step = (reason: string) => ({
      ...SUPERIOR.steps[0],
      approver: { id: "u2", name: "Alice Roy" },
      escalated_from: { id: "e3", name: "Carol Khan" },
      escalation_reason: reason,
      decision: null,
      closed: false,
    });
    server.use(
      meHandler(withLeave(APPLY)),
      ...background(),
      http.get("*/api/v1/approvals/requests/r1", () =>
        HttpResponse.json({
          ...SUPERIOR,
          steps: [step("inactive_employee"), step("decided_earlier")],
        }),
      ),
    );
    renderApp("/approvals/r1");
    expect(
      await screen.findByText(
        "Sent to Alice Roy because Carol Khan is no longer active (Line manager)",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Sent to Alice Roy because Carol Khan already decided an earlier level (Line manager)",
      ),
    ).toBeTruthy();
  });

  it("shows the escalation and a decision made as a superior in the history", async () => {
    const decided = {
      ...SUPERIOR,
      status: "approved",
      can_decide: false,
      steps: [
        {
          ...SUPERIOR.steps[0],
          approver: { id: "u2", name: "Alice Roy" },
          escalated_from: { id: "e3", name: "Carol Khan" },
          escalation_reason: "no_account",
          decision: null,
          closed: true,
        },
        {
          ...SUPERIOR.steps[0],
          approver: { id: "u3", name: "Zara Ahmed" },
          decided_as: "superior",
          decision: "approved",
          decided_at: "2026-12-11T09:00:00Z",
          comment: "Go ahead",
        },
      ],
    };
    server.use(
      meHandler(withLeave(APPLY)),
      ...background(),
      http.get("*/api/v1/approvals/requests/r1", () => HttpResponse.json(decided)),
    );
    renderApp("/approvals/r1");
    expect(
      await screen.findByText("Sent to Alice Roy because Carol Khan has no account (Line manager)"),
    ).toBeTruthy();
    expect(
      screen.getByText("Zara Ahmed approved as Dina Das's superior (Line manager)"),
    ).toBeTruthy();
  });

  it("says a step was sent on because the approver is on leave", async () => {
    const decided = {
      ...SUPERIOR,
      can_decide: false,
      steps: [
        {
          ...SUPERIOR.steps[0],
          approver: { id: "u2", name: "Alice Roy" },
          escalated_from: { id: "e3", name: "Carol Khan" },
          escalation_reason: "on_leave",
          decision: null,
        },
      ],
    };
    server.use(
      meHandler(withLeave(APPLY)),
      ...background(),
      http.get("*/api/v1/approvals/requests/r1", () => HttpResponse.json(decided)),
    );
    renderApp("/approvals/r1");
    expect(
      await screen.findByText("Sent to Alice Roy because Carol Khan is on leave (Line manager)"),
    ).toBeTruthy();
  });

  it("describes the team tab as acting on requests of anyone below me", async () => {
    server.use(meHandler(withLeave(APPLY)), ...background());
    renderApp("/approvals?tab=team");
    expect(await screen.findByText(/You can act on requests of anyone below you\./)).toBeTruthy();
    expect(screen.getByText(/You are not notified about them\./)).toBeTruthy();
  });

  it("shows a leave notice in the history without an approver", async () => {
    const notice = {
      ...SUPERIOR,
      status: "approved",
      is_notice: true,
      can_decide: false,
      decide_as: null,
      steps: [
        {
          ...SUPERIOR.steps[0],
          approver: null,
          decided_as: "notice",
          decision: "approved",
          decided_at: "2026-12-10T08:00:00Z",
        },
      ],
    };
    server.use(
      meHandler(withLeave(APPLY)),
      ...background(),
      http.get("*/api/v1/approvals/requests/r1", () => HttpResponse.json(notice)),
    );
    renderApp("/approvals/r1");
    expect(await screen.findByText("Recorded as a leave notice. Nobody was asked.")).toBeTruthy();
    expect(screen.queryByText(/Waiting for/)).toBeNull();
  });

  describe("leave notice", () => {
    const preview = {
      days: "2.00",
      ok: true,
      problems: [],
      notice_only: true,
      years: [{ year: 2027, days: "2.00", balance_before: "17.00", balance_after: "15.00" }],
    };

    it("says no approval is needed and records the leave", async () => {
      let sent: Record<string, unknown> | null = null;
      server.use(
        meHandler(withLeave(APPLY)),
        ...background(),
        http.get("*/api/v1/leave/types", () => HttpResponse.json([TYPE()])),
        http.get("*/api/v1/leave/me/balances", () => HttpResponse.json(BALANCES)),
        http.get("*/api/v1/leave/me/applications", () => page([])),
        http.post("*/api/v1/leave/me/applications/preview", () => HttpResponse.json(preview)),
        http.post("*/api/v1/leave/me/applications", async ({ request }) => {
          sent = (await request.json()) as Record<string, unknown>;
          return HttpResponse.json(
            APPLICATION({ status: "approved", is_notice: true, can_cancel: false }),
            { status: 201 },
          );
        }),
      );
      renderApp("/leave/request");
      const type = await screen.findByRole("combobox", { name: "Leave type" });
      fireEvent.click(type);
      fireEvent.click(await screen.findByRole("option", { name: "Annual" }));
      await pickDays("2027-03-03", "2027-03-04");
      expect(
        await screen.findByText(
          "Your leave is recorded and your team is informed; no approval is needed.",
        ),
      ).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Send request" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Record leave" }));
      await waitFor(() => expect(sent).not.toBeNull());
      expect(await screen.findByText("Leave recorded and your team informed")).toBeTruthy();
    });

    it("does not say it for someone who asks", async () => {
      server.use(
        meHandler(withLeave(APPLY)),
        ...background(),
        http.get("*/api/v1/leave/types", () => HttpResponse.json([TYPE()])),
        http.get("*/api/v1/leave/me/balances", () => HttpResponse.json(BALANCES)),
        http.get("*/api/v1/leave/me/applications", () => page([])),
        http.post("*/api/v1/leave/me/applications/preview", () =>
          HttpResponse.json({ ...preview, notice_only: false }),
        ),
      );
      renderApp("/leave/request");
      fireEvent.click(await screen.findByRole("combobox", { name: "Leave type" }));
      fireEvent.click(await screen.findByRole("option", { name: "Annual" }));
      await pickDays("2027-03-03", "2027-03-04");
      expect(await screen.findByText("2 working days")).toBeTruthy();
      expect(screen.queryByText(/no approval is needed/)).toBeNull();
      expect(screen.getByRole("button", { name: "Send request" })).toBeTruthy();
    });

    it("calls such leave a Leave notice in my list and on its page", async () => {
      const notice = APPLICATION({ status: "approved", is_notice: true, can_cancel: false });
      server.use(
        meHandler(withLeave(APPLY)),
        ...background(),
        http.get("*/api/v1/leave/types", () => HttpResponse.json([TYPE()])),
        http.get("*/api/v1/leave/me/balances", () => HttpResponse.json(BALANCES)),
        http.get("*/api/v1/leave/me/applications", () => page([notice])),
        http.get("*/api/v1/leave/me/applications/a1", () => HttpResponse.json(notice)),
      );
      renderApp("/leave");
      expect(await screen.findByText("Leave notice")).toBeTruthy();
      expect(screen.queryAllByText("Approved").filter((e) => e.tagName !== "OPTION")).toEqual([]);
    });
  });

  describe("workflow settings", () => {
    const workflow = {
      id: "w1",
      key: "leave.application",
      subject_type: "leave.application",
      subject_module: "leave",
      name: "Leave applications",
      is_active: true,
      is_default: false,
      updated_at: "2026-12-14T00:00:00Z",
      levels: [{ order: 1, approver_rule: "line_manager", rule_param: "", name: "" }],
      notice_only_role_ids: ["ro2"],
      notice_only_roles: [{ id: "ro2", name: "Management", holders: 2 }],
    };
    const me = withLeave({
      "approvals.workflow.manage": ["organization"],
      "accounts.role.view": ["organization"],
    });
    const roles = http.get("*/api/v1/roles", () =>
      page([
        { id: "r1", name: "Administrator", is_system: true, is_active: true, grants: [] },
        { id: "ro1", name: "Board", is_system: false, is_active: true, grants: [] },
        { id: "ro2", name: "Management", is_system: false, is_active: true, grants: [] },
      ]),
    );

    it("lists, adds and removes the access levels that give notice, never Administrator", async () => {
      let sent: { notice_only_role_ids?: string[] } | null = null;
      server.use(
        meHandler(me),
        ...background(),
        roles,
        http.get("*/api/v1/approvals/workflows", () => HttpResponse.json([workflow])),
        http.put("*/api/v1/approvals/workflows/leave.application", async ({ request }) => {
          sent = (await request.json()) as { notice_only_role_ids?: string[] };
          return HttpResponse.json({
            ...workflow,
            notice_only_role_ids: sent.notice_only_role_ids,
            notice_only_roles: [{ id: "ro1", name: "Board" }],
          });
        }),
      );
      renderApp("/settings/approvals");
      expect(await screen.findByText("Management")).toBeTruthy();
      expect(screen.getByText(/2 people/)).toBeTruthy();
      fireEvent.click(await screen.findByRole("combobox", { name: "Add an access level" }));
      expect(screen.queryByRole("option", { name: "Administrator" })).toBeNull();
      expect(screen.queryByRole("option", { name: "Management" })).toBeNull(); // already listed
      fireEvent.click(await screen.findByRole("option", { name: "Board" }));
      fireEvent.click(screen.getByRole("button", { name: "Remove Management" }));
      fireEvent.click(screen.getByRole("button", { name: "Save workflow" }));
      await waitFor(() => expect(sent).not.toBeNull());
      expect(sent!.notice_only_role_ids).toEqual(["ro1"]);
      expect(await screen.findByText("Workflow saved")).toBeTruthy();
    });
  });
});

describe("print / PDF", () => {
  it("opens my leave application as a PDF in the viewer", async () => {
    server.use(
      meHandler(withLeave(APPLY)),
      ...background(),
      http.get("*/api/v1/leave/me/applications/a1", () => HttpResponse.json(APPLICATION())),
    );
    renderApp("/leave/applications/a1");
    fireEvent.click(await screen.findByRole("button", { name: "Print / PDF" }));
    expect((await screen.findByTitle(/^leave-application-.*\.pdf$/)).getAttribute("src")).toBe(
      "/api/v1/leave/me/applications/a1/pdf",
    );
  });
});
