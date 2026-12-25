/** Communication (Phase 7): announcements, messaging, documents and calendar, with the API mocked.
 * Covers gating, the feed and acknowledgement, writing and publishing, polling threads, folders and
 * versions, the calendar views and invitations, and the Home cards. */
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Me } from "@orgflow/api-client";

import { monthGrid, occurrenceDays, weekdayIndex, mondayOf, byDay } from "./calendarData";
import { isoToLocal, localToIso, textBlocks, type Occurrence } from "./commData";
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
} from "./test-utils";

startMockServer();

const MODULES = ["announcements", "messaging", "documents", "calendar"] as const;
const FEATURES: Record<string, string[]> = {
  announcements: ["announcements.announcements"],
  messaging: ["messaging.direct", "messaging.groups"],
  documents: ["documents.folders", "documents.sharing"],
  calendar: ["calendar.events", "calendar.invitations"],
};

const withComm = (
  permissions: string[],
  modules: readonly string[] = MODULES,
  over: Partial<Me> = {},
): Me => ({
  ...ADMIN,
  user: { ...ADMIN.user, display_name: "Rina Sultana" },
  employee: { id: "e1", employee_code: "E1", full_name: "Rina Sultana", job_title: "HR" },
  permissions: Object.fromEntries(permissions.map((p) => [p, ["organization"]])),
  modules: [
    { key: "organization", features: [] },
    { key: "people", features: [] },
    { key: "accounts", features: [] },
    { key: "notifications", features: ["notifications.in-app", "notifications.push"] },
    { key: "approvals", features: [] },
    ...modules.map((key) => ({ key, features: FEATURES[key] ?? [] })),
  ],
  ...over,
});

beforeEach(() => {
  server.use(
    http.get("*/api/v1/calendar/events", () => HttpResponse.json(feedOf([]))),
    http.get("*/api/v1/calendar/invitations", () => page([])),
    http.get("*/api/v1/calendar/people", () => page([])),
    http.get("*/api/v1/messaging/people", () => page([])),
    http.get("*/api/v1/messaging/conversations", () =>
      HttpResponse.json({ server_time: "", next_since: "", results: [] }),
    ),
    http.get("*/api/v1/announcements", () => page([])),
  );
});

/** What every signed-in page asks in the background, with the unread counts a test wants. */
const quiet = (unread = 0, toAcknowledge = 0, messages = 0) => [
  ...background(),
  http.get("*/api/v1/announcements/summary", () =>
    HttpResponse.json({ unread, to_acknowledge: toAcknowledge }),
  ),
  http.get("*/api/v1/messaging/summary", () =>
    HttpResponse.json({ unread_messages: messages, unread_conversations: messages ? 1 : 0 }),
  ),
];

const AUTHOR = { id: "u2", name: "Mina Chowdhury", employee_id: "e2", job_title: "HR Manager" };

const ANN = {
  id: "a1",
  title: "Office closed on Friday",
  excerpt: "The office is closed for the national holiday.",
  status: "published",
  audience: "organization",
  pinned: true,
  requires_acknowledgement: true,
  publish_at: null,
  published_at: "2026-12-16T08:00:00Z",
  expires_at: null,
  is_expired: false,
  author: AUTHOR,
  read: false,
  acknowledged: false,
  created_at: "2026-12-16T07:00:00Z",
};
const ANN_DETAIL = {
  ...ANN,
  body: "The office is closed.\n\n- Bring your laptop home\n- Back on Sunday",
  targets: [],
  attachments: [{ id: "f1", name: "calendar.pdf", size: 2048 }],
  read_at: null,
  acknowledged_at: null,
  notified: 40,
  can_edit: false,
  can_publish: false,
  can_unschedule: false,
  can_archive: false,
  can_delete: false,
  can_see_report: false,
};

describe("helpers", () => {
  it("reads a text as paragraphs and bullets, never as markup", () => {
    expect(textBlocks("One\nstill one\n\n- a\n- b\n\n<b>two</b>")).toEqual([
      { type: "p", text: "One\nstill one" },
      { type: "ul", items: ["a", "b"] },
      { type: "p", text: "<b>two</b>" },
    ]);
  });

  it("turns a wall-clock time of the organization zone into a moment and back", () => {
    expect(localToIso("2026-12-18T09:30", "Asia/Dhaka")).toBe("2026-12-18T03:30:00.000Z");
    expect(isoToLocal("2026-12-18T03:30:00.000Z", "Asia/Dhaka")).toBe("2026-12-18T09:30");
    // New York is five hours behind in winter and four in summer.
    expect(localToIso("2026-01-15T09:00", "America/New_York")).toBe("2026-01-15T14:00:00.000Z");
    expect(localToIso("2026-07-15T09:00", "America/New_York")).toBe("2026-07-15T13:00:00.000Z");
    expect(isoToLocal("2026-07-15T13:00:00.000Z", "America/New_York")).toBe("2026-07-15T09:00");
    expect(localToIso("not a time", "UTC")).toBe("");
  });

  it("builds whole Monday-to-Sunday weeks for a month", () => {
    const rows = monthGrid("2026-12");
    expect(rows.every((r) => r.length === 7)).toBe(true);
    expect(rows[0]?.[0]).toBe("2026-11-30");
    expect(rows.at(-1)?.at(-1)).toBe("2027-01-03");
    expect(weekdayIndex("2026-12-14")).toBe(0);
    expect(mondayOf("2026-12-20")).toBe("2026-12-14");
  });

  it("places an event on each day it touches in the organization zone", () => {
    const base: Occurrence = {
      id: "e",
      title: "Night shift",
      location: "",
      all_day: false,
      start: "2026-12-14T20:00:00Z",
      end: "2026-12-14T23:00:00Z",
      calendar: { kind: "personal", department_id: null, department: null },
      recurrence: "none",
      organizer: null,
      my_response: null,
    };
    // 20:00 UTC is already the next day in Dhaka (UTC+6).
    expect(occurrenceDays(base, "Asia/Dhaka")).toEqual(["2026-12-15"]);
    expect(occurrenceDays(base, "UTC")).toEqual(["2026-12-14"]);
    // An event ending exactly at midnight does not spill onto the next day.
    expect(
      occurrenceDays(
        { ...base, start: "2026-12-14T10:00:00Z", end: "2026-12-14T18:00:00Z" },
        "Asia/Dhaka",
      ),
    ).toEqual(["2026-12-14", "2026-12-15"].slice(0, 1));
    const days = byDay(
      {
        time_zone: "UTC",
        from: "2026-12-14",
        to: "2026-12-16",
        events: [base],
        holidays: [{ date: "2026-12-16", name: "Victory Day" }],
        leave: [],
        tasks: [],
      },
      "UTC",
    );
    expect(days.get("2026-12-14")?.events).toHaveLength(1);
    expect(days.get("2026-12-16")?.holidays).toEqual(["Victory Day"]);
  });
});

describe("navigation", () => {
  it("shows each communication area only with its module, feature and permission", async () => {
    server.use(
      meHandler(withComm(["messaging.message.send"], ["announcements", "messaging", "calendar"])),
      ...quiet(),
      http.get("*/api/v1/announcements", () => page([])),
    );
    renderApp("/");
    const nav = await findNav();
    for (const name of ["Announcements", "Messages", "Calendar"])
      expect(within(nav).getByRole("link", { name })).toBeTruthy();
    expect(within(nav).queryByRole("link", { name: "Documents" })).toBeNull();
  });

  it("hides Messages from someone who may not send messages", async () => {
    server.use(meHandler(withComm([])), ...quiet());
    renderApp("/");
    const nav = await findNav();
    expect(within(nav).queryByRole("link", { name: "Messages" })).toBeNull();
    expect(within(nav).getByRole("link", { name: "Documents" })).toBeTruthy();
  });

  it("offers no communication page to an Administrator without the modules", async () => {
    server.use(meHandler(ADMIN), ...background());
    renderApp("/messaging");
    expect(await screen.findByText(/not found/i)).toBeTruthy();
    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    expect(within(nav).queryByRole("link", { name: "Messages" })).toBeNull();
    expect(within(nav).queryByRole("link", { name: "Calendar" })).toBeNull();
  });

  it("counts unread announcements and messages beside their links", async () => {
    server.use(
      meHandler(withComm(["messaging.message.send"])),
      ...quiet(3, 1, 7),
      http.get("*/api/v1/announcements", () => page([])),
    );
    renderApp("/");
    const nav = await findNav();
    await waitFor(() => {
      expect(
        within(within(nav).getByRole("link", { name: /Announcements/ })).getByText("3"),
      ).toBeTruthy();
      expect(
        within(within(nav).getByRole("link", { name: /Messages/ })).getByText("7"),
      ).toBeTruthy();
    });
  });
});

describe("announcements", () => {
  it("lists the feed with pinned and acknowledgement marks and asks the server to filter", async () => {
    const asked: string[] = [];
    server.use(
      meHandler(withComm([])),
      ...quiet(1),
      http.get("*/api/v1/announcements", ({ request }) => {
        asked.push(new URL(request.url).search);
        return page([
          ANN,
          {
            ...ANN,
            id: "a2",
            title: "Quarterly meeting",
            pinned: false,
            requires_acknowledgement: false,
            read: true,
          },
        ]);
      }),
    );
    renderApp("/announcements");
    const first = await screen.findByRole("link", { name: /Office closed on Friday/ });
    expect(within(first).getByText("Pinned")).toBeTruthy();
    expect(within(first).getByText("Needs acknowledgement")).toBeTruthy();
    expect(within(first).getByText("(Unread)")).toBeTruthy();
    const second = screen.getByRole("link", { name: /Quarterly meeting/ });
    expect(within(second).queryByText("Pinned")).toBeNull();
    // No staff switch and no write button without the rights.
    expect(screen.queryByRole("link", { name: "New announcement" })).toBeNull();
    expect(screen.queryByRole("radio", { name: "Written by me and my people" })).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "To acknowledge" }));
    await waitFor(() => expect(asked.some((q) => q.includes("pending=true"))).toBe(true));
  });

  it("lets a publisher switch to what they manage", async () => {
    const statuses: string[] = [];
    server.use(
      meHandler(withComm(["announcements.announcement.publish"])),
      ...quiet(),
      http.get("*/api/v1/announcements", () => page([])),
      http.get("*/api/v1/announcements/managed", ({ request }) => {
        statuses.push(new URL(request.url).searchParams.get("status") ?? "");
        return page([{ ...ANN, id: "a9", title: "Draft plan", status: "draft" }]);
      }),
    );
    renderApp("/announcements");
    expect(await screen.findByRole("link", { name: "New announcement" })).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "Written by me and my people" }));
    expect(await screen.findByRole("link", { name: /Draft plan/ })).toBeTruthy();
    expect(
      within(screen.getByRole("list", { name: "Written by me and my people" })).getByText("Draft"),
    ).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Filter by status"), { target: { value: "draft" } });
    await waitFor(() => expect(statuses).toContain("draft"));
  });

  it("marks an opened announcement read once and acknowledges on request", async () => {
    let reads = 0;
    let acknowledged = false;
    server.use(
      meHandler(withComm([])),
      ...quiet(1),
      csrf,
      http.get("*/api/v1/announcements/a1", () =>
        HttpResponse.json({
          ...ANN_DETAIL,
          read: reads > 0,
          acknowledged,
          acknowledged_at: acknowledged ? "2026-12-17T09:00:00Z" : null,
        }),
      ),
      http.post("*/api/v1/announcements/a1/read", () => {
        reads += 1;
        return HttpResponse.json({ read_at: "2026-12-17T09:00:00Z", acknowledged_at: null });
      }),
      http.post("*/api/v1/announcements/a1/acknowledge", () => {
        acknowledged = true;
        return HttpResponse.json({
          read_at: "2026-12-17T09:00:00Z",
          acknowledged_at: "2026-12-17T09:00:00Z",
        });
      }),
    );
    renderApp("/announcements/a1");
    expect(
      await screen.findByRole("heading", { name: "Office closed on Friday", level: 1 }),
    ).toBeTruthy();
    expect(screen.getByText("Bring your laptop home").tagName).toBe("LI");
    expect(screen.getByRole("button", { name: /calendar\.pdf/ })).toBeTruthy();
    await waitFor(() => expect(reads).toBe(1));
    fireEvent.click(screen.getByRole("button", { name: "I have read this" }));
    expect(await screen.findByText(/You acknowledged this on/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "I have read this" })).toBeNull();
    expect(reads).toBe(1);
    // A reader sees no report and no staff actions.
    expect(screen.queryByRole("heading", { name: "Who has read it" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Publish" })).toBeNull();
  });

  it("marks the announcement's notification in the bell read when it is opened", async () => {
    const read: string[] = [];
    const note = (id: string, link: string) => ({
      id,
      kind: "announcements.published",
      title: "Office closed on Friday",
      body: "",
      link,
      source_module: "announcements",
      subject_type: "announcement",
      subject_id: "a1",
      read_at: null,
      created_at: "2026-12-10T08:00:00Z",
    });
    server.use(
      meHandler(withComm([])),
      ...quiet(1),
      csrf,
      http.get("*/api/v1/announcements/a1", () =>
        HttpResponse.json({ ...ANN_DETAIL, read: false }),
      ),
      http.post("*/api/v1/announcements/a1/read", () =>
        HttpResponse.json({ read_at: "2026-12-17T09:00:00Z", acknowledged_at: null }),
      ),
      http.get("*/api/v1/notifications", () =>
        page([note("n1", "/announcements/a1"), note("n2", "/announcements/other")]),
      ),
      http.post("*/api/v1/notifications/:id/read", ({ params }) => {
        read.push(String(params.id));
        return HttpResponse.json({});
      }),
    );
    renderApp("/announcements/a1");
    await screen.findByRole("heading", { name: "Office closed on Friday", level: 1 });
    await waitFor(() => expect(read).toEqual(["n1"]));
  });

  it("does not offer an acknowledgement the author did not ask for", async () => {
    server.use(
      meHandler(withComm([])),
      ...quiet(),
      csrf,
      http.get("*/api/v1/announcements/a1", () =>
        HttpResponse.json({ ...ANN_DETAIL, requires_acknowledgement: false, read: true }),
      ),
    );
    renderApp("/announcements/a1");
    await screen.findByRole("heading", { name: "Office closed on Friday", level: 1 });
    expect(screen.queryByRole("button", { name: "I have read this" })).toBeNull();
  });

  it("shows the read report to someone who may see it", async () => {
    server.use(
      meHandler(withComm(["announcements.report.view"])),
      ...quiet(),
      csrf,
      http.get("*/api/v1/announcements/a1", () =>
        HttpResponse.json({ ...ANN_DETAIL, read: true, can_see_report: true }),
      ),
      http.get("*/api/v1/announcements/a1/report", () =>
        HttpResponse.json({
          audience: 40,
          read: 25,
          acknowledged: 10,
          requires_acknowledgement: true,
          notified: 40,
          departments: [
            { department_id: "d1", department: "Sales", audience: 15, read: 10, acknowledged: 4 },
            {
              department_id: null,
              department: "No department",
              audience: 25,
              read: 15,
              acknowledged: 6,
            },
          ],
        }),
      ),
      http.get("*/api/v1/announcements/a1/readers", ({ request }) => {
        const which = new URL(request.url).searchParams.get("which");
        return page(
          which === "unread"
            ? [
                {
                  ...AUTHOR,
                  id: "u7",
                  name: "Kabir Ahmed",
                  department: "Sales",
                  branch: null,
                  read_at: null,
                  acknowledged_at: null,
                },
              ]
            : [
                {
                  ...AUTHOR,
                  id: "u8",
                  name: "Sara Ahmed",
                  department: "Sales",
                  branch: null,
                  read_at: "2026-12-16T09:00:00Z",
                  acknowledged_at: null,
                },
              ],
        );
      }),
    );
    renderApp("/announcements/a1");
    const region = await screen.findByRole("region", {
      name: "Read and acknowledged by department",
    });
    expect(within(region).getByText("Sales")).toBeTruthy();
    expect(await screen.findByText("Sara Ahmed")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Filter readers"), { target: { value: "unread" } });
    expect(await screen.findByText("Kabir Ahmed")).toBeTruthy();
  });

  it("offers the actions the server allows on a draft and publishes it", async () => {
    let body: unknown = null;
    server.use(
      meHandler(withComm(["announcements.announcement.publish"])),
      ...quiet(),
      csrf,
      http.get("*/api/v1/announcements/a3", () =>
        HttpResponse.json({
          ...ANN_DETAIL,
          id: "a3",
          title: "Safety week",
          status: "draft",
          published_at: null,
          can_edit: true,
          can_publish: true,
          can_delete: true,
          can_archive: true,
        }),
      ),
      http.post("*/api/v1/announcements/a3/publish", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({ ...ANN_DETAIL, id: "a3" });
      }),
    );
    renderApp("/announcements/a3");
    await screen.findByRole("heading", { name: "Safety week", level: 1 });
    expect(screen.getByRole("link", { name: "Edit" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Delete" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("radio", { name: "Schedule" }));
    fireEvent.change(within(dialog).getByLabelText(/Publish on/), {
      target: { value: "2026-12-20T09:00" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Schedule" }));
    await waitFor(() => expect(body).toEqual({ publish_at: "2026-12-20T09:00:00.000Z" }));
  });

  it("writes an announcement for chosen departments and publishes it", async () => {
    const sent: unknown[] = [];
    let published = false;
    server.use(
      meHandler(withComm(["announcements.announcement.publish"])),
      ...quiet(),
      csrf,
      http.get("*/api/v1/departments", () =>
        page([
          {
            id: "d1",
            name: "Sales",
            code: "S",
            description: "",
            parent_id: null,
            head_id: null,
            is_active: true,
          },
          {
            id: "d2",
            name: "Support",
            code: "SU",
            description: "",
            parent_id: null,
            head_id: null,
            is_active: true,
          },
        ]),
      ),
      http.get("*/api/v1/branches", () => page([])),
      http.post("*/api/v1/announcements", async ({ request }) => {
        sent.push(await request.json());
        return HttpResponse.json({ ...ANN_DETAIL, id: "a5", status: "draft" }, { status: 201 });
      }),
      http.post("*/api/v1/announcements/a5/publish", () => {
        published = true;
        return HttpResponse.json({ ...ANN_DETAIL, id: "a5" });
      }),
      http.get("*/api/v1/announcements/a5", () =>
        HttpResponse.json({ ...ANN_DETAIL, id: "a5", read: true }),
      ),
      http.post("*/api/v1/announcements/a5/read", () => HttpResponse.json({})),
    );
    renderApp("/announcements/new");
    fireEvent.change(await screen.findByLabelText("Title"), { target: { value: "Sales kickoff" } });
    fireEvent.change(screen.getByLabelText("Text"), { target: { value: "Monday at nine." } });
    // The publisher holds organization scope, so everyone is the default; narrow it to departments.
    fireEvent.click(screen.getByRole("radio", { name: "Selected people" }));
    const publish = screen.getByRole("button", { name: "Publish" });
    expect((publish as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(await screen.findByRole("combobox", { name: "Add a department" }));
    fireEvent.click(await screen.findByRole("option", { name: "Sales" }));
    expect(screen.getByRole("list", { name: "Chosen departments" })).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Pin to the top of the list"));
    fireEvent.click(screen.getByLabelText("Ask people to acknowledge that they have read it"));
    expect((publish as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(publish);
    await waitFor(() => expect(published).toBe(true));
    await screen.findByRole("heading", { name: "Office closed on Friday", level: 1 });
    expect(sent[0]).toMatchObject({
      title: "Sales kickoff",
      body: "Monday at nine.",
      audience: "targeted",
      pinned: true,
      requires_acknowledgement: true,
      targets: [{ kind: "department", id: "d1" }],
      expires_at: null,
    });
  });

  it("offers no editor to someone who may not publish", async () => {
    server.use(meHandler(withComm([])), ...quiet());
    renderApp("/announcements/new");
    expect(await screen.findByText(/not found/i)).toBeTruthy();
  });
});

// --- messaging -------------------------------------------------------------------------------------

const MINA = { id: "u2", name: "Mina Chowdhury", employee_id: "e2", job_title: "HR Manager" };
const ME = { id: "u1", name: "Rina Sultana", employee_id: "e1", job_title: "HR" };

const message = (over: Record<string, unknown> = {}) => ({
  id: "m1",
  conversation_id: "c1",
  seq: 1,
  rev: 1,
  sender: MINA,
  mine: false,
  body: "Hello there",
  deleted: false,
  removed_by_moderator: false,
  edited_at: null,
  created_at: "2026-12-17T10:00:00Z",
  reply_to: null,
  attachments: [],
  ...over,
});

const CONVERSATION = {
  id: "c1",
  kind: "direct",
  title: "Mina Chowdhury",
  peer: MINA,
  member_count: 2,
  archived: false,
  muted: false,
  role: "member",
  unread: 2,
  last_message: message(),
  last_activity_at: "2026-12-17T10:00:00Z",
};
const DETAIL = {
  id: "c1",
  kind: "direct",
  title: "Mina Chowdhury",
  archived: false,
  muted: false,
  role: "member",
  members: [
    { ...ME, role: "member", joined_at: "2026-12-01T00:00:00Z", muted: false },
    { ...MINA, role: "member", joined_at: "2026-12-01T00:00:00Z", muted: false },
  ],
  can_manage: false,
  can_send: true,
  last_activity_at: "2026-12-17T10:00:00Z",
  created_at: "2026-12-01T00:00:00Z",
};
const GROUP = {
  ...DETAIL,
  id: "g1",
  kind: "group",
  title: "Sales team",
  role: "admin",
  can_manage: true,
  members: [
    { ...ME, role: "admin", joined_at: "2026-12-01T00:00:00Z", muted: false },
    { ...MINA, role: "member", joined_at: "2026-12-01T00:00:00Z", muted: false },
  ],
};

const conversations = (rows: unknown[] = [CONVERSATION]) =>
  http.get("*/api/v1/messaging/conversations", () =>
    HttpResponse.json({
      server_time: "2026-12-17T10:00:00Z",
      next_since: "2026-12-17T09:59:55Z",
      results: rows,
    }),
  );

const thread = (results: unknown[], cursor = 1, extra = {}) =>
  http.get("*/api/v1/messaging/conversations/c1/messages", () =>
    HttpResponse.json({ results, has_more: false, cursor, ...extra }),
  );

const SEND = ["messaging.message.send", "messaging.group.create"];

describe("messaging", () => {
  beforeEach(() => {
    Element.prototype.scrollTo = vi.fn();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("lists conversations with unread badges and a muted mark", async () => {
    server.use(
      meHandler(withComm(SEND)),
      ...quiet(0, 0, 2),
      conversations([
        CONVERSATION,
        {
          ...CONVERSATION,
          id: "c2",
          title: "Kabir Ahmed",
          unread: 0,
          muted: true,
          last_message: message({ id: "m9", mine: true, body: "See you" }),
        },
      ]),
    );
    renderApp("/messaging");
    const first = await screen.findByRole("link", { name: /Mina Chowdhury/ });
    expect(within(first).getByLabelText("2 unread messages")).toBeTruthy();
    const second = screen.getByRole("link", { name: /Kabir Ahmed/ });
    expect(within(second).getByText("You: See you")).toBeTruthy();
    expect(within(second).getByLabelText("Muted")).toBeTruthy();
    expect(screen.getByText("Choose a conversation")).toBeTruthy();
  });

  it("opens a conversation, reads it and sends a message", async () => {
    const sent: unknown[] = [];
    let read = 0;
    server.use(
      meHandler(withComm(SEND)),
      ...quiet(0, 0, 2),
      csrf,
      conversations(),
      http.get("*/api/v1/messaging/conversations/c1", () => HttpResponse.json(DETAIL)),
      thread([message()]),
      http.post("*/api/v1/messaging/conversations/c1/read", () => {
        read += 1;
        return HttpResponse.json({ ok: true });
      }),
      http.post("*/api/v1/messaging/conversations/c1/messages", async ({ request }) => {
        sent.push(await request.json());
        return HttpResponse.json(
          message({ id: "m2", seq: 2, rev: 2, mine: true, sender: ME, body: "On my way" }),
          { status: 201 },
        );
      }),
    );
    renderApp("/messaging/c1");
    const log = await screen.findByRole("log", { name: "Messages" });
    expect(await within(log).findByText("Hello there")).toBeTruthy();
    await waitFor(() => expect(read).toBe(1));
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "On my way" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await within(log).findByText("On my way")).toBeTruthy();
    expect(sent[0]).toEqual({ body: "On my way", reply_to_id: null, file_ids: [] });
    expect((screen.getByLabelText("Message") as HTMLTextAreaElement).value).toBe("");
  });

  it("picks up new and edited messages by polling with the change cursor", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const asked: string[] = [];
    let round = 0;
    server.use(
      meHandler(withComm(SEND)),
      ...quiet(),
      csrf,
      conversations(),
      http.get("*/api/v1/messaging/conversations/c1", () => HttpResponse.json(DETAIL)),
      http.post("*/api/v1/messaging/conversations/c1/read", () => HttpResponse.json({ ok: true })),
      http.get("*/api/v1/messaging/conversations/c1/messages", ({ request }) => {
        const since = new URL(request.url).searchParams.get("changed_since");
        asked.push(since ?? "first");
        if (!since) return HttpResponse.json({ results: [message()], has_more: false, cursor: 1 });
        round += 1;
        return HttpResponse.json({
          results: [
            message({ body: "Hello there, edited", rev: 3, edited_at: "2026-12-17T10:05:00Z" }),
            message({ id: "m2", seq: 2, rev: 2, body: "A second one" }),
          ],
          has_more: false,
          cursor: 3,
        });
      }),
    );
    renderApp("/messaging/c1");
    const log = await screen.findByRole("log", { name: "Messages" });
    await within(log).findByText("Hello there");
    vi.advanceTimersByTime(5000);
    expect(await within(log).findByText("A second one")).toBeTruthy();
    expect(within(log).getByText("Hello there, edited")).toBeTruthy();
    expect(within(log).getByText("edited")).toBeTruthy();
    expect(asked).toEqual(["first", "1"]);
    expect(round).toBe(1);
    // The next poll sends the cursor the server gave back.
    vi.advanceTimersByTime(5000);
    await waitFor(() => expect(asked).toEqual(["first", "1", "3"]));
  });

  it("edits and deletes only the sender's own messages and reports someone else's", async () => {
    const calls: string[] = [];
    server.use(
      meHandler(withComm(SEND)),
      ...quiet(),
      csrf,
      conversations(),
      http.get("*/api/v1/messaging/conversations/c1", () => HttpResponse.json(DETAIL)),
      http.post("*/api/v1/messaging/conversations/c1/read", () => HttpResponse.json({ ok: true })),
      thread(
        [message(), message({ id: "m2", seq: 2, rev: 2, mine: true, sender: ME, body: "My note" })],
        2,
      ),
      http.patch("*/api/v1/messaging/messages/m2", async ({ request }) => {
        const body = (await request.json()) as { body: string };
        calls.push(`edit:${body.body}`);
        return HttpResponse.json(
          message({
            id: "m2",
            seq: 2,
            rev: 3,
            mine: true,
            sender: ME,
            body: body.body,
            edited_at: "2026-12-17T11:00:00Z",
          }),
        );
      }),
      http.delete("*/api/v1/messaging/messages/m2", () => {
        calls.push("delete");
        return new HttpResponse(null, { status: 204 });
      }),
      http.post("*/api/v1/messaging/messages/m1/report", async ({ request }) => {
        calls.push(`report:${((await request.json()) as { reason: string }).reason}`);
        return HttpResponse.json({ ok: true });
      }),
    );
    renderApp("/messaging/c1");
    const log = await screen.findByRole("log", { name: "Messages" });
    await within(log).findByText("My note");
    const menus = within(log).getAllByRole("button", { name: "Message actions" });
    // Someone else's message: reply and report, never edit or delete.
    fireEvent.click(menus[0]!);
    expect(await screen.findByRole("menuitem", { name: "Report" })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: "Edit" })).toBeNull();
    fireEvent.click(screen.getByRole("menuitem", { name: "Report" }));
    const report = await screen.findByRole("dialog");
    fireEvent.change(within(report).getByLabelText("Reason"), { target: { value: "Rude" } });
    fireEvent.click(within(report).getByRole("button", { name: "Report" }));
    await waitFor(() => expect(calls).toContain("report:Rude"));
    // Own message: edit it.
    fireEvent.click(within(log).getAllByRole("button", { name: "Message actions" })[1]!);
    fireEvent.click(await screen.findByRole("menuitem", { name: "Edit" }));
    fireEvent.change(within(log).getByLabelText("Edit message"), {
      target: { value: "My better note" },
    });
    fireEvent.click(within(log).getByRole("button", { name: "Save" }));
    expect(await within(log).findByText("My better note")).toBeTruthy();
    expect(calls).toContain("edit:My better note");
  });

  it("deletes an own message after a confirmation", async () => {
    let deleted = false;
    server.use(
      meHandler(withComm(SEND)),
      ...quiet(),
      csrf,
      conversations(),
      http.get("*/api/v1/messaging/conversations/c1", () => HttpResponse.json(DETAIL)),
      http.post("*/api/v1/messaging/conversations/c1/read", () => HttpResponse.json({ ok: true })),
      http.get("*/api/v1/messaging/conversations/c1/messages", ({ request }) => {
        const since = new URL(request.url).searchParams.get("changed_since");
        const mine = message({
          id: "m2",
          seq: 2,
          rev: 2,
          mine: true,
          sender: ME,
          body: "Oops wrong chat",
        });
        return HttpResponse.json({
          results: [deleted ? { ...mine, rev: 3, body: "", deleted: true } : mine],
          has_more: false,
          cursor: deleted ? 3 : 2,
          ...(since ? {} : {}),
        });
      }),
      http.delete("*/api/v1/messaging/messages/m2", () => {
        deleted = true;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderApp("/messaging/c1");
    const log = await screen.findByRole("log", { name: "Messages" });
    await within(log).findByText("Oops wrong chat");
    fireEvent.click(within(log).getByRole("button", { name: "Message actions" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    expect(await within(log).findByText("This message was deleted")).toBeTruthy();
    expect(within(log).queryByText("Oops wrong chat")).toBeNull();
  });

  it("replies to a message and sends its id", async () => {
    const sent: unknown[] = [];
    server.use(
      meHandler(withComm(SEND)),
      ...quiet(),
      csrf,
      conversations(),
      http.get("*/api/v1/messaging/conversations/c1", () => HttpResponse.json(DETAIL)),
      http.post("*/api/v1/messaging/conversations/c1/read", () => HttpResponse.json({ ok: true })),
      thread([message()]),
      http.post("*/api/v1/messaging/conversations/c1/messages", async ({ request }) => {
        sent.push(await request.json());
        return HttpResponse.json(
          message({
            id: "m2",
            seq: 2,
            rev: 2,
            mine: true,
            sender: ME,
            body: "Yes",
            reply_to: { id: "m1", sender: MINA, excerpt: "Hello there", deleted: false },
          }),
          { status: 201 },
        );
      }),
    );
    renderApp("/messaging/c1");
    const log = await screen.findByRole("log", { name: "Messages" });
    await within(log).findByText("Hello there");
    fireEvent.click(within(log).getByRole("button", { name: "Message actions" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Reply" }));
    expect(await screen.findByText(/Replying to Mina Chowdhury/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Yes" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ body: "Yes", reply_to_id: "m1" });
    expect(await within(log).findByText("Yes")).toBeTruthy();
    expect(screen.queryByText(/Replying to/)).toBeNull();
  });

  it("shows a quote of a message from before the person joined only as a note", async () => {
    server.use(
      meHandler(withComm(SEND)),
      ...quiet(),
      csrf,
      conversations(),
      http.get("*/api/v1/messaging/conversations/c1", () => HttpResponse.json(DETAIL)),
      http.post("*/api/v1/messaging/conversations/c1/read", () => HttpResponse.json({ ok: true })),
      thread([
        message({
          reply_to: { id: null, sender: null, excerpt: "", deleted: false, unavailable: true },
        }),
      ]),
    );
    renderApp("/messaging/c1");
    const log = await screen.findByRole("log", { name: "Messages" });
    expect(await within(log).findByText("A message from before you joined")).toBeTruthy();
  });

  it("starts a direct message with a person the server offers", async () => {
    let made: unknown = null;
    server.use(
      meHandler(withComm(SEND)),
      ...quiet(),
      csrf,
      conversations([]),
      http.get("*/api/v1/messaging/people", () => page([MINA])),
      http.post("*/api/v1/messaging/conversations", async ({ request }) => {
        made = await request.json();
        return HttpResponse.json(DETAIL, { status: 201 });
      }),
      http.get("*/api/v1/messaging/conversations/c1", () => HttpResponse.json(DETAIL)),
      http.post("*/api/v1/messaging/conversations/c1/read", () => HttpResponse.json({ ok: true })),
      thread([]),
    );
    renderApp("/messaging");
    fireEvent.click(await screen.findByRole("button", { name: "New message" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("combobox", { name: "To" }));
    fireEvent.click(await screen.findByRole("option", { name: /Mina Chowdhury/ }));
    await waitFor(() => expect(made).toEqual({ kind: "direct", user_id: "u2" }));
    expect(await screen.findByText("No messages yet. Say hello.")).toBeTruthy();
  });

  it("creates a group from chosen people", async () => {
    let made: unknown = null;
    server.use(
      meHandler(withComm(SEND)),
      ...quiet(),
      csrf,
      conversations([]),
      http.get("*/api/v1/messaging/people", () => page([MINA])),
      http.post("*/api/v1/messaging/conversations", async ({ request }) => {
        made = await request.json();
        return HttpResponse.json(GROUP, { status: 201 });
      }),
      http.get("*/api/v1/messaging/conversations/g1", () => HttpResponse.json(GROUP)),
      http.post("*/api/v1/messaging/conversations/g1/read", () => HttpResponse.json({ ok: true })),
      http.get("*/api/v1/messaging/conversations/g1/messages", () =>
        HttpResponse.json({ results: [], has_more: false, cursor: 0 }),
      ),
    );
    renderApp("/messaging");
    fireEvent.click(await screen.findByRole("button", { name: "New group" }));
    const dialog = await screen.findByRole("dialog");
    const create = within(dialog).getByRole("button", {
      name: "Create group",
    }) as HTMLButtonElement;
    expect(create.disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText("Group name"), {
      target: { value: "Sales team" },
    });
    fireEvent.click(within(dialog).getByRole("combobox", { name: "Add a person" }));
    fireEvent.click(await screen.findByRole("option", { name: /Mina Chowdhury/ }));
    expect(within(dialog).getByRole("list", { name: "People in the group" })).toBeTruthy();
    fireEvent.click(create);
    await waitFor(() =>
      expect(made).toEqual({ kind: "group", title: "Sales team", member_ids: ["u2"] }),
    );
    await screen.findByRole("heading", { name: "Sales team", level: 2 });
  });

  it("hides the new group button without the group permission", async () => {
    server.use(meHandler(withComm(["messaging.message.send"])), ...quiet(), conversations([]));
    renderApp("/messaging");
    await screen.findByRole("button", { name: "New message" });
    expect(screen.queryByRole("button", { name: "New group" })).toBeNull();
  });

  it("lets a group admin change roles and remove members, and lets anyone mute", async () => {
    const calls: string[] = [];
    server.use(
      meHandler(withComm(SEND)),
      ...quiet(),
      csrf,
      conversations([{ ...CONVERSATION, id: "g1", kind: "group", title: "Sales team" }]),
      http.get("*/api/v1/messaging/conversations/g1", () => HttpResponse.json(GROUP)),
      http.post("*/api/v1/messaging/conversations/g1/read", () => HttpResponse.json({ ok: true })),
      http.get("*/api/v1/messaging/conversations/g1/messages", () =>
        HttpResponse.json({ results: [], has_more: false, cursor: 0 }),
      ),
      http.patch("*/api/v1/messaging/conversations/g1", async ({ request }) => {
        calls.push(`patch:${JSON.stringify(await request.json())}`);
        return HttpResponse.json(GROUP);
      }),
      http.patch("*/api/v1/messaging/conversations/g1/members/u2", async ({ request }) => {
        calls.push(`role:${JSON.stringify(await request.json())}`);
        return HttpResponse.json(GROUP);
      }),
      http.delete("*/api/v1/messaging/conversations/g1/members/u2", () => {
        calls.push("remove");
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderApp("/messaging/g1");
    await screen.findByRole("heading", { name: "Sales team", level: 2 });
    fireEvent.click(screen.getByRole("switch", { name: "Mute" }));
    await waitFor(() => expect(calls).toContain('patch:{"muted":true}'));
    fireEvent.click(screen.getByRole("button", { name: "Group settings" }));
    const dialog = await screen.findByRole("dialog", { name: "Group settings" });
    fireEvent.click(within(dialog).getByRole("button", { name: /Make admin/ }));
    await waitFor(() => expect(calls).toContain('role:{"role":"admin"}'));
    fireEvent.click(within(dialog).getByRole("button", { name: /^Remove/ }));
    await waitFor(() => expect(calls).toContain("remove"));
    // Their own row has no actions.
    expect(within(dialog).getAllByRole("button", { name: /Make|^Remove/ })).toHaveLength(2);
  });

  it("shows no admin controls to an ordinary group member and an archived note", async () => {
    server.use(
      meHandler(withComm(SEND)),
      ...quiet(),
      csrf,
      conversations([]),
      http.get("*/api/v1/messaging/conversations/g1", () =>
        HttpResponse.json({
          ...GROUP,
          role: "member",
          can_manage: false,
          archived: true,
          can_send: false,
        }),
      ),
      http.post("*/api/v1/messaging/conversations/g1/read", () => HttpResponse.json({ ok: true })),
      http.get("*/api/v1/messaging/conversations/g1/messages", () =>
        HttpResponse.json({ results: [], has_more: false, cursor: 0 }),
      ),
    );
    renderApp("/messaging/g1");
    expect(await screen.findByText(/This conversation is archived/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Group settings" }));
    const dialog = await screen.findByRole("dialog", { name: "Group settings" });
    expect(within(dialog).queryByLabelText("Group name")).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "Archive group" })).toBeNull();
    expect(within(dialog).getByRole("button", { name: "Leave group" })).toBeTruthy();
  });

  it("searches messages once two letters are typed", async () => {
    const asked: string[] = [];
    server.use(
      meHandler(withComm(SEND)),
      ...quiet(),
      conversations(),
      http.get("*/api/v1/messaging/search", ({ request }) => {
        asked.push(new URL(request.url).searchParams.get("q") ?? "");
        return page([
          {
            id: "m5",
            conversation: { id: "c1", kind: "direct", title: "" },
            sender: MINA,
            mine: false,
            body: "Budget review at noon",
            created_at: "2026-12-16T09:00:00Z",
          },
        ]);
      }),
    );
    renderApp("/messaging");
    await screen.findByRole("link", { name: /Mina Chowdhury/ });
    fireEvent.change(screen.getByLabelText("Search messages"), { target: { value: "b" } });
    await new Promise((r) => setTimeout(r, 400));
    expect(asked).toEqual([]);
    fireEvent.change(screen.getByLabelText("Search messages"), { target: { value: "budget" } });
    expect(await screen.findByText("Budget review at noon")).toBeTruthy();
    expect(asked).toEqual(["budget"]);
  });

  it("lists reported messages for a moderator only", async () => {
    server.use(meHandler(withComm(SEND)), ...quiet());
    renderApp("/messaging/reports");
    expect(await screen.findByText(/not found/i)).toBeTruthy();
  });

  it("lets a moderator dismiss or remove a reported message", async () => {
    const calls: string[] = [];
    server.use(
      meHandler(withComm([...SEND, "messaging.admin.moderate"])),
      ...quiet(),
      csrf,
      http.get("*/api/v1/messaging/reports", () =>
        page([
          {
            id: "r1",
            status: "open",
            reason: "Abusive",
            reporter: { name: "Kabir Ahmed" },
            created_at: "2026-12-17T10:00:00Z",
            message: {
              id: "m7",
              body: "That was rude",
              deleted: false,
              sender: { name: "Mina Chowdhury" },
              written_at: "2026-12-17T09:00:00Z",
              conversation: { id: "c1", kind: "direct", title: "" },
            },
          },
        ]),
      ),
      http.post("*/api/v1/messaging/messages/m7/remove", async ({ request }) => {
        calls.push(`remove:${((await request.json()) as { reason: string }).reason}`);
        return HttpResponse.json({ ok: true });
      }),
    );
    renderApp("/messaging/reports");
    expect(await screen.findByText(/That was rude/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove message" }));
    const dialog = await screen.findByRole("dialog");
    const confirm = within(dialog).getByRole("button", {
      name: "Remove message",
    }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText("Reason"), { target: { value: "Harassment" } });
    fireEvent.click(confirm);
    await waitFor(() => expect(calls).toEqual(["remove:Harassment"]));
  });
});

// --- documents -------------------------------------------------------------------------------------

const FOLDER = {
  id: "f1",
  name: "Company policies",
  parent_id: null,
  department_id: null,
  is_confidential: false,
  access_mode: "own",
  my_level: "view",
  can_read: true,
  document_count: 2,
};
const FOLDER_DETAIL = {
  ...FOLDER,
  path: [],
  owner: MINA,
  can_upload: false,
  can_create_folder: false,
  can_set_access: false,
  can_delete: false,
};
const DOC = {
  id: "d1",
  title: "Leave policy",
  folder_id: "f1",
  folder: "Company policies",
  current_number: 2,
  name: "leave-policy.pdf",
  content_type: "application/pdf",
  size: 20480,
  uploaded_by: MINA,
  updated_at: "2026-12-10T08:00:00Z",
  created_at: "2026-11-01T08:00:00Z",
  previewable: true,
  can_download: true,
};

const folders = (top: unknown[], inside: Record<string, unknown[]> = {}) =>
  http.get("*/api/v1/documents/folders", ({ request }) => {
    const parent = new URL(request.url).searchParams.get("parent");
    return HttpResponse.json(parent ? (inside[parent] ?? []) : top);
  });

describe("documents", () => {
  it("shows the folders a person may open and a folder's documents", async () => {
    server.use(
      meHandler(withComm([])),
      ...quiet(),
      folders([
        FOLDER,
        { ...FOLDER, id: "f2", name: "Price lists", is_confidential: true, document_count: 0 },
      ]),
      http.get("*/api/v1/documents/folders/f1", () => HttpResponse.json(FOLDER_DETAIL)),
      http.get("*/api/v1/documents/folders/f1/documents", () => page([DOC])),
    );
    renderApp("/documents");
    const cards = await screen.findByRole("list", { name: "Folders", hidden: false });
    expect(within(cards).getByRole("link", { name: /Company policies/ })).toBeTruthy();
    expect(within(cards).getByRole("link", { name: /Price lists/ })).toBeTruthy();
    // Without the create permission there is no New folder button.
    expect(screen.queryByRole("button", { name: "New folder" })).toBeNull();
    fireEvent.click(within(cards).getByRole("link", { name: /Company policies/ }));
    expect(await screen.findByRole("heading", { name: "Company policies", level: 1 })).toBeTruthy();
    const table = await screen.findByRole("region", { name: "List of documents" });
    expect(within(table).getByRole("link", { name: /Leave policy/ })).toBeTruthy();
    expect(within(table).getByText("v2")).toBeTruthy();
    expect(screen.getByText("You can view")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Upload a document" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Manage access" })).toBeNull();
  });

  it("offers the next step in an empty list when the person may add to it (M9)", async () => {
    server.use(
      meHandler(withComm(["documents.folder.create", "documents.document.upload"])),
      ...quiet(),
      folders([]),
    );
    renderApp("/documents");
    const empty = await screen.findByText("No folders yet");
    const box = empty.closest(".empty") as HTMLElement;
    expect(within(box).getByRole("button", { name: "New folder" })).toBeTruthy();
  });

  it("shows an empty folder list without a button when the person may not create folders", async () => {
    server.use(meHandler(withComm([])), ...quiet(), folders([]));
    renderApp("/documents");
    const empty = await screen.findByText("No folders yet");
    expect(within(empty.closest(".empty") as HTMLElement).queryByRole("button")).toBeNull();
  });

  it("does not ask for the documents of a folder the person only administers (can_read false)", async () => {
    const asked: string[] = [];
    server.use(
      meHandler(withComm([])),
      ...quiet(),
      folders([]),
      http.get("*/api/v1/documents/folders/f1", () =>
        HttpResponse.json({
          ...FOLDER_DETAIL,
          can_read: false,
          my_level: null,
          can_set_access: true,
        }),
      ),
      http.get("*/api/v1/documents/folders/f1/documents", () => {
        asked.push("documents");
        return new HttpResponse(null, { status: 404 });
      }),
    );
    renderApp("/documents/folders/f1");
    expect(await screen.findByText("You manage this folder's access")).toBeTruthy();
    await new Promise((r) => setTimeout(r, 100));
    expect(asked).toEqual([]);
  });

  it("expands the tree lazily", async () => {
    const parents: string[] = [];
    server.use(
      meHandler(withComm([])),
      ...quiet(),
      http.get("*/api/v1/documents/folders", ({ request }) => {
        const parent = new URL(request.url).searchParams.get("parent");
        parents.push(parent ?? "top");
        return HttpResponse.json(
          parent === "f1" ? [{ ...FOLDER, id: "f3", name: "Forms", parent_id: "f1" }] : [FOLDER],
        );
      }),
    );
    renderApp("/documents");
    const tree = await screen.findByRole("navigation", { name: "Folders" });
    await within(tree).findByRole("link", { name: "Company policies" });
    expect(parents).toEqual(["top"]);
    fireEvent.click(
      within(tree).getByRole("button", { name: "Show the folders in Company policies" }),
    );
    expect(await within(tree).findByRole("link", { name: "Forms" })).toBeTruthy();
    expect(parents).toContain("f1");
  });

  it("makes a department folder and a subfolder only for someone who may", async () => {
    const made: unknown[] = [];
    server.use(
      meHandler(withComm(["documents.folder.create", "documents.document.upload"])),
      ...quiet(),
      csrf,
      folders([FOLDER]),
      http.get("*/api/v1/departments", () =>
        page([
          {
            id: "d1",
            name: "Sales",
            code: "S",
            description: "",
            parent_id: null,
            head_id: null,
            is_active: true,
          },
        ]),
      ),
      http.post("*/api/v1/documents/folders", async ({ request }) => {
        made.push(await request.json());
        return HttpResponse.json(
          { ...FOLDER_DETAIL, id: "f9", name: "Sales files", department_id: "d1" },
          { status: 201 },
        );
      }),
      http.get("*/api/v1/documents/folders/f9", () =>
        HttpResponse.json({
          ...FOLDER_DETAIL,
          id: "f9",
          name: "Sales files",
          department_id: "d1",
          can_upload: true,
          can_create_folder: true,
        }),
      ),
      http.get("*/api/v1/documents/folders/f9/documents", () => page([])),
    );
    renderApp("/documents");
    fireEvent.click(await screen.findByRole("button", { name: "New folder" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Folder name"), {
      target: { value: "Sales files" },
    });
    fireEvent.click(within(dialog).getByRole("combobox", { name: "Department" }));
    fireEvent.click(await screen.findByRole("option", { name: "Sales" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(made).toHaveLength(1));
    expect(made[0]).toMatchObject({
      name: "Sales files",
      department_id: "d1",
      parent_id: null,
      is_confidential: false,
    });
    expect(await screen.findByRole("heading", { name: "Sales files", level: 1 })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Upload a document" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "New subfolder" })).toBeTruthy();
  });

  it("uploads a document into the folder", async () => {
    let posted: unknown = null;
    server.use(
      meHandler(withComm(["documents.document.upload"])),
      ...quiet(),
      csrf,
      folders([FOLDER]),
      http.get("*/api/v1/documents/folders/f1", () =>
        HttpResponse.json({ ...FOLDER_DETAIL, can_upload: true, my_level: "edit" }),
      ),
      http.get("*/api/v1/documents/folders/f1/documents", () => page([])),
      http.post("*/api/v1/files", () =>
        HttpResponse.json(
          { id: "file1", name: "handbook.pdf", size: 10, content_type: "application/pdf" },
          { status: 201 },
        ),
      ),
      http.post("*/api/v1/documents/folders/f1/documents", async ({ request }) => {
        posted = await request.json();
        return HttpResponse.json(
          {
            ...DOC,
            id: "d9",
            title: "handbook",
            versions: [],
            can_edit: true,
            can_delete: true,
            is_confidential: false,
            path: [],
          },
          { status: 201 },
        );
      }),
      http.get("*/api/v1/documents/documents/d9", () =>
        HttpResponse.json({
          ...DOC,
          id: "d9",
          title: "handbook",
          versions: [],
          can_edit: true,
          can_delete: true,
          is_confidential: false,
          path: [{ id: "f1", name: "Company policies" }],
        }),
      ),
    );
    renderApp("/documents/folders/f1");
    fireEvent.click(await screen.findByRole("button", { name: "Upload a document" }));
    const dialog = await screen.findByRole("dialog");
    const upload = within(dialog).getByRole("button", { name: "Upload" }) as HTMLButtonElement;
    expect(upload.disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText("File"), {
      target: { files: [new File(["x"], "handbook.pdf", { type: "application/pdf" })] },
    });
    expect((within(dialog).getByLabelText("Title") as HTMLInputElement).value).toBe("handbook");
    fireEvent.click(upload);
    expect(await screen.findByRole("heading", { name: "handbook", level: 1 })).toBeTruthy();
    expect(posted).toMatchObject({ title: "handbook", file_id: "file1" });
  });

  it("sets who may open a folder", async () => {
    let body: unknown = null;
    server.use(
      meHandler(withComm(["documents.admin.manage"])),
      ...quiet(),
      csrf,
      folders([FOLDER]),
      http.get("*/api/v1/departments", () =>
        page([
          {
            id: "d1",
            name: "Sales",
            code: "S",
            description: "",
            parent_id: null,
            head_id: null,
            is_active: true,
          },
        ]),
      ),
      http.get("*/api/v1/folders-unused", () => page([])),
      http.get("*/api/v1/documents/folders/f1", () =>
        HttpResponse.json({
          ...FOLDER_DETAIL,
          can_set_access: true,
          can_delete: true,
          entries: [{ kind: "everyone", id: null, name: "Everyone", level: "view" }],
          inherited_from: null,
          department_default: null,
        }),
      ),
      http.get("*/api/v1/documents/folders/f1/documents", () => page([])),
      http.put("*/api/v1/documents/folders/f1/access", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(FOLDER_DETAIL);
      }),
    );
    renderApp("/documents/folders/f1");
    fireEvent.click(await screen.findByRole("button", { name: "More actions" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Manage access" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("list", { name: "People with access" })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("combobox", { name: "Department" }));
    fireEvent.click(await screen.findByRole("option", { name: "Sales" }));
    // The same department chosen again at another level replaces the first entry.
    fireEvent.change(within(dialog).getByLabelText("What they may do"), {
      target: { value: "edit" },
    });
    fireEvent.click(within(dialog).getByRole("combobox", { name: "Department" }));
    fireEvent.click(await screen.findByRole("option", { name: "Sales" }));
    expect(within(dialog).getByRole("list", { name: "People with access" }).children).toHaveLength(
      2,
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(body).not.toBeNull());
    expect(body).toEqual({
      mode: "own",
      entries: [
        { kind: "everyone", level: "view" },
        { kind: "department", id: "d1", level: "edit" },
      ],
    });
  });

  it("shows a confidential folder's notice, the versions and a version download", async () => {
    const downloads: string[] = [];
    URL.createObjectURL = vi.fn(() => "blob:x");
    URL.revokeObjectURL = vi.fn();
    server.use(
      meHandler(withComm([])),
      ...quiet(),
      csrf,
      http.get("*/api/v1/documents/documents/d1", () =>
        HttpResponse.json({
          ...DOC,
          is_confidential: true,
          can_edit: true,
          can_delete: false,
          path: [{ id: "f1", name: "Company policies" }],
          versions: [
            {
              number: 2,
              note: "New wording",
              uploaded_by: MINA,
              created_at: "2026-12-10T08:00:00Z",
              name: "leave-policy.pdf",
              content_type: "application/pdf",
              size: 20480,
              available: true,
              previewable: true,
              can_download: true,
            },
            {
              number: 1,
              note: "",
              uploaded_by: MINA,
              created_at: "2026-11-01T08:00:00Z",
              name: "leave-policy-v1.pdf",
              content_type: "application/pdf",
              size: 10240,
              available: true,
              previewable: true,
              can_download: true,
            },
          ],
        }),
      ),
      http.get("*/api/v1/documents/documents/d1/download", ({ request }) => {
        downloads.push(new URL(request.url).searchParams.get("version") ?? "current");
        return new HttpResponse("data", { headers: { "content-type": "application/pdf" } });
      }),
    );
    renderApp("/documents/documents/d1");
    expect(await screen.findByRole("heading", { name: "Leave policy", level: 1 })).toBeTruthy();
    expect(screen.getByText("Every download is recorded in the audit log.")).toBeTruthy();
    const versions = screen.getByRole("region", { name: "Version history" });
    expect(within(versions).getByText("(current)")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Upload a new version" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
    fireEvent.click(within(versions).getByRole("button", { name: /Download\s*v1/ }));
    await waitFor(() => expect(downloads).toEqual(["1"]));
  });

  it("lets a person with the open-only level open a document with a watermark and never download it", async () => {
    server.use(
      meHandler(withComm([])),
      ...quiet(),
      csrf,
      http.get("*/api/v1/documents/documents/d1", () =>
        HttpResponse.json({
          ...DOC,
          can_download: false,
          my_level: "view_only",
          is_confidential: false,
          can_edit: false,
          can_delete: false,
          path: [{ id: "f1", name: "Company policies" }],
          versions: [
            {
              number: 2,
              note: "",
              uploaded_by: MINA,
              created_at: "2026-12-10T08:00:00Z",
              name: "leave-policy.pdf",
              content_type: "application/pdf",
              size: 20480,
              available: true,
              previewable: true,
              can_download: false,
            },
          ],
        }),
      ),
    );
    renderApp("/documents/documents/d1");
    expect(await screen.findByRole("heading", { name: "Leave policy", level: 1 })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Download/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Upload a new version" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
    fireEvent.click(
      screen.getAllByRole("button", { name: /^Open\s*Leave policy/ })[0] as HTMLElement,
    );
    const frame = await screen.findByTitle("leave-policy.pdf");
    expect(frame.getAttribute("src")).toBe("/api/v1/documents/documents/d1/view");
    expect(screen.getByTestId("watermark").textContent).toContain(ADMIN.user.email);
    expect(screen.queryByRole("button", { name: /Download/ })).toBeNull();
  });

  it("uploads a new version with a note", async () => {
    let body: unknown = null;
    server.use(
      meHandler(withComm(["documents.document.upload"])),
      ...quiet(),
      csrf,
      http.get("*/api/v1/documents/documents/d1", () =>
        HttpResponse.json({
          ...DOC,
          is_confidential: false,
          can_edit: true,
          can_delete: true,
          path: [{ id: "f1", name: "Company policies" }],
          versions: [],
        }),
      ),
      http.post("*/api/v1/files", () =>
        HttpResponse.json(
          { id: "file7", name: "v3.pdf", size: 4, content_type: "application/pdf" },
          { status: 201 },
        ),
      ),
      http.post("*/api/v1/documents/documents/d1/versions", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({ ...DOC });
      }),
    );
    renderApp("/documents/documents/d1");
    fireEvent.click(await screen.findByRole("button", { name: "Upload a new version" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("File"), {
      target: { files: [new File(["x"], "v3.pdf", { type: "application/pdf" })] },
    });
    fireEvent.change(within(dialog).getByLabelText("Note about this version (optional)"), {
      target: { value: "Fixed a typo" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Upload" }));
    await waitFor(() => expect(body).toEqual({ file_id: "file7", note: "Fixed a typo" }));
  });

  it("searches documents once two letters are typed", async () => {
    const asked: string[] = [];
    server.use(
      meHandler(withComm([])),
      ...quiet(),
      folders([FOLDER]),
      http.get("*/api/v1/documents/search", ({ request }) => {
        asked.push(new URL(request.url).searchParams.get("q") ?? "");
        return page([DOC]);
      }),
    );
    renderApp("/documents");
    await screen.findByRole("list", { name: "Folders" });
    fireEvent.change(screen.getByLabelText("Search documents"), { target: { value: "leave" } });
    expect(await screen.findByRole("link", { name: /Leave policy/ })).toBeTruthy();
    expect(asked).toEqual(["leave"]);
  });

  it("answers not found for a folder the person cannot open", async () => {
    server.use(
      meHandler(withComm([])),
      ...quiet(),
      folders([FOLDER]),
      http.get("*/api/v1/documents/folders/f404", () =>
        HttpResponse.json(
          { error: { code: "NOT_FOUND", message: "x", details: [], request_id: "r" } },
          { status: 404 },
        ),
      ),
    );
    renderApp("/documents/folders/f404");
    expect(await screen.findByText(/not found/i)).toBeTruthy();
  });
});

// --- calendar --------------------------------------------------------------------------------------

const EVENT: Occurrence = {
  id: "ev1",
  title: "Sales meeting",
  location: "Room 2",
  all_day: false,
  start: "2026-12-14T10:00:00Z",
  end: "2026-12-14T11:00:00Z",
  calendar: { kind: "department", department_id: "d1", department: "Sales" },
  recurrence: "weekly",
  organizer: MINA,
  my_response: "pending",
};

const feedOf = (events: Occurrence[], extra: Record<string, unknown> = {}) => ({
  time_zone: "UTC",
  from: "2026-12-01",
  to: "2026-12-31",
  events,
  holidays: [],
  leave: [],
  tasks: [],
  ...extra,
});

const EVENT_DETAIL = {
  ...EVENT,
  description: "Weekly pipeline review",
  recurrence_until: null,
  reminder_minutes: 15,
  time_zone: "UTC",
  my_reminder_minutes: null,
  can_edit: false,
  can_invite: false,
  invitees: [
    { ...ME, response: "pending", responded_at: null },
    { ...MINA, response: "accepted", responded_at: "2026-12-10T08:00:00Z" },
  ],
  created_at: "2026-12-01T08:00:00Z",
};

const invitations = (rows: unknown[] = []) =>
  http.get("*/api/v1/calendar/invitations", () => page(rows));

describe("calendar", () => {
  it("shows the month with events and the overlays a person switches on and off", async () => {
    const sources: string[] = [];
    server.use(
      meHandler(
        withComm(["calendar.event.create"], MODULES, {
          modules: [...withComm([]).modules, { key: "leave", features: ["leave.applications"] }],
        }),
      ),
      ...quiet(),
      invitations(),
      http.get("*/api/v1/calendar/events", ({ request }) => {
        sources.push(new URL(request.url).searchParams.get("sources") ?? "");
        return HttpResponse.json(
          feedOf(
            [EVENT, { ...EVENT, start: "2026-12-21T10:00:00Z", end: "2026-12-21T11:00:00Z" }],
            {
              holidays: [{ date: "2026-12-16", name: "Victory Day" }],
              leave: [
                {
                  employee_id: "e5",
                  name: "Kabir Ahmed",
                  start_date: "2026-12-22",
                  end_date: "2026-12-23",
                  label: "Annual",
                },
              ],
            },
          ),
        );
      }),
    );
    renderApp("/calendar?view=month&date=2026-12-18");
    expect(await screen.findByRole("heading", { name: "December 2026" })).toBeTruthy();
    const grid = await screen.findByRole("table");
    expect(within(grid).getAllByRole("link", { name: /Sales meeting/ })).toHaveLength(2);
    expect(within(grid).getByText("Holiday: Victory Day")).toBeTruthy();
    expect(within(grid).getAllByRole("button", { name: /^1 on leave, / })).toHaveLength(2);
    expect(sources[0]).toBe("events,holidays,leave");
    // The tasks switch exists only while Tasks is on.
    expect(screen.queryByRole("switch", { name: "My task due dates" })).toBeNull();
    fireEvent.click(screen.getByRole("switch", { name: "Holidays" }));
    await waitFor(() => expect(sources.at(-1)).toBe("events,leave"));
    expect(screen.getByRole("link", { name: "New event" })).toBeTruthy();
  });

  it("shows a repeating event on the week it falls in and each day with its weekday", async () => {
    const asked: string[] = [];
    server.use(
      meHandler(withComm([])),
      ...quiet(),
      invitations(),
      http.get("*/api/v1/calendar/events", ({ request }) => {
        const from = new URL(request.url).searchParams.get("from") ?? "";
        asked.push(from);
        return HttpResponse.json(
          feedOf([{ ...EVENT, start: "2026-12-21T10:00:00Z", end: "2026-12-21T11:00:00Z" }]),
        );
      }),
    );
    renderApp("/calendar?view=week&date=2026-12-23");
    const week = await screen.findByRole("list", { name: /Week of Dec 21/ });
    const monday = within(week).getAllByRole("listitem")[0]!;
    expect(within(monday).getByRole("link", { name: /Sales meeting/ })).toBeTruthy();
    expect(within(monday).getByText("10:00")).toBeTruthy();
    expect(asked[0]).toBe("2026-12-21");
    // Another week is another request.
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(asked).toContain("2026-12-28"));
  });

  it("lists upcoming days in the agenda and says when nothing is on", async () => {
    server.use(
      meHandler(withComm([])),
      ...quiet(),
      invitations(),
      http.get("*/api/v1/calendar/events", () => HttpResponse.json(feedOf([]))),
    );
    renderApp("/calendar?view=agenda&date=2026-12-18");
    expect(await screen.findByText("Nothing on the calendar")).toBeTruthy();
  });

  it("answers an invitation from the calendar and sends the answer", async () => {
    const sent: unknown[] = [];
    server.use(
      meHandler(withComm([])),
      ...quiet(),
      csrf,
      invitations([{ ...EVENT, response: "pending" }]),
      http.get("*/api/v1/calendar/events", () => HttpResponse.json(feedOf([EVENT]))),
      http.post("*/api/v1/calendar/events/ev1/respond", async ({ request }) => {
        sent.push(await request.json());
        return HttpResponse.json(EVENT_DETAIL);
      }),
    );
    renderApp("/calendar?view=month&date=2026-12-18");
    const panel = await screen.findByRole("region", { name: "Invitations" });
    // A repeating event says how it repeats, not only when it first happened.
    expect(within(panel).getByText(/Every week, 10:00, from Mon, Dec 14/)).toBeTruthy();
    fireEvent.click(within(panel).getByRole("button", { name: /Accept\s*Sales meeting/ }));
    await waitFor(() => expect(sent).toEqual([{ response: "accepted" }]));
  });

  it("opens an event with its invitees and lets an invited person answer and set a reminder", async () => {
    const sent: unknown[] = [];
    server.use(
      meHandler(withComm([])),
      ...quiet(),
      csrf,
      http.get("*/api/v1/calendar/events/ev1", () => HttpResponse.json(EVENT_DETAIL)),
      http.post("*/api/v1/calendar/events/ev1/respond", async ({ request }) => {
        sent.push(await request.json());
        return HttpResponse.json(EVENT_DETAIL);
      }),
    );
    renderApp("/calendar/events/ev1");
    expect(await screen.findByRole("heading", { name: "Sales meeting", level: 1 })).toBeTruthy();
    expect(screen.getByText("Weekly pipeline review")).toBeTruthy();
    expect(screen.getByText("Every week")).toBeTruthy();
    expect(screen.getByText("Invited (2)")).toBeTruthy();
    // No edit or delete for someone who may not change it.
    expect(screen.queryByRole("link", { name: "Edit" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    await waitFor(() => expect(sent).toContainEqual({ response: "accepted" }));
    fireEvent.change(screen.getByLabelText("Remind me"), { target: { value: "30" } });
    await waitFor(() => expect(sent).toContainEqual({ reminder_minutes: 30 }));
  });

  it("shows an event another module keeps as read-only with a way back to its source", async () => {
    server.use(
      meHandler(withComm(["calendar.event.create"])),
      ...quiet(),
      csrf,
      http.get("*/api/v1/calendar/events", () => HttpResponse.json(feedOf([]))),
      invitations(),
      http.get("*/api/v1/calendar/events/ev1", () =>
        HttpResponse.json({
          ...EVENT_DETAIL,
          title: "Interview: Nadia for Sales Executive",
          source: { module: "recruitment", link: "/recruitment/interviews/i1" },
        }),
      ),
    );
    renderApp("/calendar/events/ev1");
    await screen.findByRole("heading", { name: /Interview: Nadia/, level: 1 });
    expect(screen.queryByRole("link", { name: "Edit" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
    const back = screen.getByRole("link", { name: "Open the interview" });
    expect(back.getAttribute("href")).toBe("/recruitment/interviews/i1");
  });

  it("lets the organizer invite and remove people and delete the event", async () => {
    const calls: string[] = [];
    server.use(
      meHandler(withComm(["calendar.event.create", "calendar.department.manage"])),
      ...quiet(),
      csrf,
      http.get("*/api/v1/calendar/events", () => HttpResponse.json(feedOf([]))),
      invitations(),
      http.get("*/api/v1/calendar/events/ev1", () =>
        HttpResponse.json({ ...EVENT_DETAIL, my_response: null, can_edit: true, can_invite: true }),
      ),
      http.get("*/api/v1/calendar/people", () =>
        page([{ id: "u5", name: "Kabir Ahmed", employee_id: "e5", job_title: "" }]),
      ),
      http.post("*/api/v1/calendar/events/ev1/invitees", async ({ request }) => {
        calls.push(`invite:${JSON.stringify(await request.json())}`);
        return HttpResponse.json(EVENT_DETAIL);
      }),
      http.delete("*/api/v1/calendar/events/ev1/invitees/u2", () => {
        calls.push("uninvite");
        return new HttpResponse(null, { status: 204 });
      }),
      http.delete("*/api/v1/calendar/events/ev1", () => {
        calls.push("delete");
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderApp("/calendar/events/ev1");
    await screen.findByRole("heading", { name: "Sales meeting", level: 1 });
    fireEvent.click(screen.getByRole("combobox", { name: "Invite a person" }));
    fireEvent.click(await screen.findByRole("option", { name: /Kabir Ahmed/ }));
    await waitFor(() => expect(calls).toContain('invite:{"user_ids":["u5"]}'));
    fireEvent.click(
      screen.getByRole("button", { name: "Take Mina Chowdhury off the invitations" }),
    );
    await waitFor(() => expect(calls).toContain("uninvite"));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(calls).toContain("delete"));
  });

  it("creates a weekly event with an invitation", async () => {
    let body: unknown = null;
    server.use(
      meHandler(withComm(["calendar.event.create"])),
      ...quiet(),
      csrf,
      invitations(),
      http.get("*/api/v1/calendar/events", () => HttpResponse.json(feedOf([]))),
      http.get("*/api/v1/calendar/people", () =>
        page([{ id: "u5", name: "Kabir Ahmed", employee_id: "e5", job_title: "" }]),
      ),
      http.post("*/api/v1/calendar/events", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(
          { ...EVENT_DETAIL, id: "ev9", my_response: null },
          { status: 201 },
        );
      }),
      http.get("*/api/v1/calendar/events/ev9", () =>
        HttpResponse.json({ ...EVENT_DETAIL, id: "ev9", my_response: null }),
      ),
    );
    renderApp("/calendar/events/new?date=2026-12-21");
    fireEvent.change(await screen.findByLabelText("Title"), {
      target: { value: "Pipeline review" },
    });
    expect((screen.getByLabelText("Starts") as HTMLInputElement).value).toBe("2026-12-21T09:00");
    fireEvent.change(screen.getByLabelText("Repeats"), { target: { value: "weekly" } });
    fireEvent.change(screen.getByLabelText("Repeat until"), { target: { value: "2027-03-01" } });
    fireEvent.change(screen.getByLabelText("Reminder"), { target: { value: "15" } });
    fireEvent.click(screen.getByRole("combobox", { name: "Invite a person" }));
    fireEvent.click(await screen.findByRole("option", { name: /Kabir Ahmed/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(body).not.toBeNull());
    expect(body).toMatchObject({
      title: "Pipeline review",
      calendar: "personal",
      all_day: false,
      start: "2026-12-21T09:00:00.000Z",
      end: "2026-12-21T10:00:00.000Z",
      recurrence: { kind: "weekly", until: "2027-03-01" },
      reminder_minutes: 15,
      invitee_ids: ["u5"],
    });
    expect(await screen.findByRole("heading", { name: "Sales meeting", level: 1 })).toBeTruthy();
  });

  it("sends whole days for an all-day event and the department it belongs to", async () => {
    let body: Record<string, unknown> | null = null;
    server.use(
      meHandler(withComm(["calendar.department.manage"])),
      ...quiet(),
      csrf,
      invitations(),
      http.get("*/api/v1/calendar/events", () => HttpResponse.json(feedOf([]))),
      http.get("*/api/v1/departments", () =>
        page([
          {
            id: "d1",
            name: "Sales",
            code: "S",
            description: "",
            parent_id: null,
            head_id: null,
            is_active: true,
          },
        ]),
      ),
      http.post("*/api/v1/calendar/events", async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ ...EVENT_DETAIL, id: "ev9" }, { status: 201 });
      }),
      http.get("*/api/v1/calendar/events/ev9", () =>
        HttpResponse.json({ ...EVENT_DETAIL, id: "ev9" }),
      ),
    );
    renderApp("/calendar/events/new?date=2026-12-21");
    fireEvent.change(await screen.findByLabelText("Title"), { target: { value: "Sales retreat" } });
    expect(screen.getByRole("button", { name: "Save" })).toHaveProperty("disabled", false);
    fireEvent.click(screen.getByRole("combobox", { name: "Department" }));
    fireEvent.click(await screen.findByRole("option", { name: "Sales" }));
    fireEvent.click(screen.getByRole("switch", { name: "All day" }));
    fireEvent.change(screen.getByLabelText("Last day"), { target: { value: "2026-12-23" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(body).not.toBeNull());
    expect(body).toMatchObject({
      calendar: "department",
      department_id: "d1",
      all_day: true,
      start_date: "2026-12-21",
      end_date: "2026-12-23",
    });
    expect(body).not.toHaveProperty("start");
    await screen.findByRole("heading", { name: "Sales meeting", level: 1 });
  });

  it("offers no editor to someone who may not create events", async () => {
    server.use(meHandler(withComm([])), ...quiet());
    renderApp("/calendar/events/new");
    expect(await screen.findByText(/not found/i)).toBeTruthy();
  });

  it("downloads the calendar as an .ics file", async () => {
    let asked = 0;
    URL.createObjectURL = vi.fn(() => "blob:ics");
    URL.revokeObjectURL = vi.fn();
    server.use(
      meHandler(withComm([])),
      ...quiet(),
      invitations(),
      http.get("*/api/v1/calendar/events", () => HttpResponse.json(feedOf([]))),
      http.get("*/api/v1/calendar/export.ics", () => {
        asked += 1;
        return new HttpResponse("BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n", {
          headers: { "content-type": "text/calendar" },
        });
      }),
    );
    renderApp("/calendar?view=month&date=2026-12-18");
    fireEvent.click(await screen.findByRole("button", { name: "Export (.ics)" }));
    await waitFor(() => expect(asked).toBe(1));
  });
});

describe("home cards", () => {
  it("shows unread announcements and today's events", async () => {
    server.use(
      meHandler(withComm([])),
      ...quiet(2, 1),
      http.get("*/api/v1/announcements", () => page([ANN])),
      http.get("*/api/v1/calendar/events", () =>
        HttpResponse.json(
          feedOf(
            [
              {
                ...EVENT,
                all_day: true,
                start_date: "2026-12-18",
                end_date: "2026-12-18",
                title: "Town hall",
              },
            ].map((e) => ({
              ...e,
              start: new Date().toISOString(),
              end: new Date().toISOString(),
            })),
            {
              holidays: [],
            },
          ),
        ),
      ),
    );
    renderApp("/");
    expect(await screen.findByRole("heading", { name: "Announcements for you" })).toBeTruthy();
    expect(await screen.findByRole("link", { name: "Office closed on Friday" })).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "See all announcements (2 unread, 1 to acknowledge)" }),
    ).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Today's events" })).toBeTruthy();
  });

  it("hides the announcements card when nothing is unread", async () => {
    server.use(meHandler(withComm([], ["announcements"])), ...quiet(0, 0));
    renderApp("/");
    await findNav();
    expect(screen.queryByRole("heading", { name: "Announcements for you" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Today's events" })).toBeNull();
  });

  it("says plainly when nothing is scheduled today", async () => {
    server.use(
      meHandler(withComm([], ["calendar"])),
      ...quiet(),
      http.get("*/api/v1/calendar/events", () => HttpResponse.json(feedOf([]))),
    );
    renderApp("/");
    expect(await screen.findByText("Nothing is scheduled for today.")).toBeTruthy();
  });
});
