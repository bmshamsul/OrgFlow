/** Phase 7 on Android: the Me tab and Home entries, announcements, messages, documents and the
 * calendar. The server is the fake in test-support; assertions read the requests it received. */
import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react-native";
import * as DocumentPicker from "expo-document-picker";
import { router } from "expo-router";
import { renderRouter } from "expo-router/testing-library";
import * as Sharing from "expo-sharing";
import { AppState, Image, Share } from "react-native";

import { SessionManager } from "../src/session";
import { failure, installAdmin } from "../test-support/adminServer";
import {
  ANN_ID,
  COMM_MODULES,
  CONV_ID,
  DOC_ID,
  EVENT_ID,
  FOLDER_ID,
  GROUP_ID,
  SUB_ID,
  announcement,
  conversation,
  conversationDetail,
  documentDetail,
  eventDetail,
  folderDetail,
  installComm,
  message,
  occurrence,
  person,
  type CommFake,
} from "../test-support/commServer";
import { FakeServer, meBody, memoryStorage } from "../test-support/fakeServer";

jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));
jest.mock("expo-document-picker", () => ({ getDocumentAsync: jest.fn() }));
jest.mock("expo-sharing", () => ({
  isAvailableAsync: jest.fn(async () => true),
  shareAsync: jest.fn(async () => undefined),
}));
jest.mock("expo-file-system", () => {
  const join = (parts: unknown[]) =>
    parts.map((x) => (typeof x === "string" ? x : (x as { uri: string }).uri)).join("/");
  class Directory {
    uri: string;
    constructor(...parts: unknown[]) {
      this.uri = join(parts);
    }
    exists = true;
    create() {}
    delete() {}
  }
  class File {
    uri: string;
    exists = false;
    constructor(...parts: unknown[]) {
      this.uri = join(parts);
    }
    delete() {}
    create() {}
    write() {}
  }
  return { Directory, File, Paths: { cache: { uri: "file:///cache" } } };
});

let mockManager: SessionManager;
jest.mock("../src/defaultSession", () => ({ createSessionManager: () => mockManager }));

const BASE = "https://orgflow.example.org";
let server: FakeServer;
let fake: CommFake;
let store: ReturnType<typeof memoryStorage>;
const pick = DocumentPicker.getDocumentAsync as unknown as jest.Mock<() => Promise<unknown>>;

const EMPLOYEE = {
  id: "e1",
  employee_code: "E00001",
  full_name: "Ana Silva",
  job_title: "Analyst",
};
const ORG = {
  name: "Example",
  timezone: "UTC",
  language: "en",
  base_currency: "BDT",
  weekly_off_days: [],
};
const ORGWIDE = ["organization"];
const TODAY = new Date().toISOString().slice(0, 10);
const FILE_ID = "00000000-0000-4000-8000-0000000000f1";

function asUser(permissions: Record<string, string[]>, modules = COMM_MODULES) {
  server.me = meBody({ modules, permissions, employee: EMPLOYEE, organization: ORG });
}

async function app() {
  store.data.set("server", BASE);
  mockManager = new SessionManager({
    fetch: server.fetch as unknown as typeof fetch,
    storage: store.storage,
    upload: async (url, headers, form) => {
      const full = url.startsWith("/") ? `${BASE}${url}` : url;
      const response = await server.fetch(
        new Request(full, { method: "POST", headers, body: form }),
      );
      return { status: response.status, body: await response.text() };
    },
  });
  await renderRouter("./app", { initialUrl: "/" });
  await screen.findByTestId("sign-in");
  await fireEvent.changeText(screen.getByTestId("email"), "ana@example.invalid");
  await fireEvent.changeText(screen.getByTestId("password"), "right password");
  await fireEvent.press(screen.getByTestId("sign-in"));
  await screen.findByTestId("home");
}

const go = async (path: string) => {
  await act(async () => {
    router.push(path as never);
  });
};

beforeEach(() => {
  jest.spyOn(AppState, "addEventListener").mockReturnValue({ remove: () => undefined } as never);
  server = new FakeServer();
  installAdmin(server);
  fake = installComm(server);
  store = memoryStorage();
  server.routes.employees = () => [];
  server.departments = [
    { id: "d1", name: "Sales", code: "SAL", parent_id: null, is_active: true },
    { id: "d2", name: "Support", code: "SUP", parent_id: null, is_active: true },
  ];
  pick.mockReset();
  (Sharing.shareAsync as unknown as jest.Mock).mockClear();
});

afterEach(() => {
  jest.restoreAllMocks();
});

const everything = {
  "messaging.message.send": ["own"],
  "messaging.group.create": ["own"],
  "documents.document.upload": ["own"],
  "documents.folder.create": ORGWIDE,
  "calendar.event.create": ["own"],
  "people.employee.view": ORGWIDE,
};

// --- the Me tab and Home ------------------------------------------------------------------------

describe("the Me tab", () => {
  it("lists every area the person may open", async () => {
    asUser(everything);
    await app();
    await go("/profile");
    await screen.findByTestId("section-communication");
    for (const id of ["open-announcements", "open-messages", "open-documents", "open-calendar"])
      expect(screen.getByTestId(id)).toBeTruthy();
    expect(screen.queryByTestId("open-message-reports")).toBeNull();
  });

  it("offers the reported messages to a moderator only", async () => {
    asUser({ ...everything, "messaging.admin.moderate": ORGWIDE });
    await app();
    await go("/profile");
    expect(await screen.findByTestId("open-message-reports")).toBeTruthy();
  });

  it("shows the unread counts", async () => {
    asUser(everything);
    fake.msgSummary = { unread_messages: 3, unread_conversations: 2 };
    fake.summary = { unread: 2, to_acknowledge: 1 };
    fake.invitations = [occurrence({ my_response: "pending" })];
    await app();
    await go("/profile");
    expect(await screen.findByText("3 unread")).toBeTruthy();
    expect(screen.getByText("2 unread")).toBeTruthy();
    expect(screen.getByText("1 to answer")).toBeTruthy();
  });

  it("hides the Messages row without the right to send", async () => {
    asUser({});
    await app();
    await go("/profile");
    await screen.findByTestId("me");
    expect(screen.queryByTestId("open-messages")).toBeNull();
    expect(screen.getByTestId("open-announcements")).toBeTruthy();
  });

  it("shows no section while the four modules are off", async () => {
    asUser(everything, COMM_MODULES.slice(0, 2));
    await app();
    await go("/profile");
    await screen.findByTestId("me");
    expect(screen.queryByTestId("section-communication")).toBeNull();
  });

  it("refuses a page of a module that is off", async () => {
    asUser(everything, COMM_MODULES.slice(0, 2));
    await app();
    await go("/documents");
    expect(await screen.findByTestId("not-allowed")).toBeTruthy();
    await go("/messages");
    expect(await screen.findByTestId("not-allowed")).toBeTruthy();
  });
});

describe("top bar shortcuts and the short menu", () => {
  it("shows Messages with its unread count beside the bell, and no separate Announcements button", async () => {
    asUser(everything);
    fake.msgSummary = { unread_messages: 4, unread_conversations: 1 };
    fake.summary = { unread: 2, to_acknowledge: 0 };
    await app();
    const messages = await screen.findByTestId("shortcut-messages");
    await waitFor(() =>
      expect(screen.getByTestId("shortcut-messages").props.accessibilityLabel).toBe(
        "Messages, 4 unread",
      ),
    );
    expect(await screen.findByTestId("shortcut-messages-badge")).toHaveTextContent("4");
    expect(screen.queryByTestId("shortcut-announcements")).toBeNull();
    await fireEvent.press(messages);
    expect(await screen.findByTestId("messages")).toBeTruthy();
  });

  it("leaves a shortcut out where the module or the right is missing", async () => {
    asUser({});
    await app();
    await screen.findByTestId("home");
    expect(screen.queryByTestId("shortcut-messages")).toBeNull();
    expect(screen.queryByTestId("shortcut-announcements")).toBeNull();
  });

  it("shows only Home and Me, and no People shortcut, to someone who sees only their own record", async () => {
    asUser({ "people.employee.view": ["own"], "messaging.message.send": ["own"] });
    await app();
    await screen.findByTestId("home");
    expect(screen.queryByTestId("section-directory")).toBeNull();
    expect(screen.queryByTestId("section-structure")).toBeNull();
    expect(screen.queryByTestId("shortcut-directory")).toBeNull();
    expect(screen.queryByTestId("shortcut-org-chart")).toBeNull();
    expect(screen.queryByTestId("shortcut-structure")).toBeNull();
    await go("/profile");
    await screen.findByTestId("section-communication");
    expect(screen.queryByTestId("section-administration")).toBeNull();
    expect(screen.queryByTestId("open-reports")).toBeNull();
  });

  it("keeps People and Organization for someone who sees other people", async () => {
    asUser({ "people.employee.view": ["reports"] });
    await app();
    await screen.findByTestId("home");
    expect(screen.getByTestId("section-directory")).toBeTruthy();
    expect(screen.getByTestId("section-structure")).toBeTruthy();
    expect(screen.getByTestId("shortcut-directory")).toBeTruthy();
  });
});

describe("Home", () => {
  it("shows unread messages, announcements and today's events while they exist", async () => {
    asUser(everything);
    fake.msgSummary = { unread_messages: 2, unread_conversations: 1 };
    fake.summary = { unread: 1, to_acknowledge: 0 };
    fake.announcements = [announcement({ read: false })];
    fake.feed = {
      ...fake.feed,
      events: [occurrence({ start: `${TODAY}T09:00:00Z`, end: `${TODAY}T10:00:00Z` })],
    };
    await app();
    expect(await screen.findByTestId("home-messages")).toBeTruthy();
    expect(await screen.findByTestId(`home-announcement-${ANN_ID}`)).toBeTruthy();
    expect(await screen.findByTestId(`home-event-${EVENT_ID}`)).toBeTruthy();
  });

  it("shows nothing when there is nothing to show", async () => {
    asUser(everything);
    await app();
    await act(async () => {});
    expect(screen.queryByTestId("home-messages")).toBeNull();
    expect(screen.queryByTestId("home-announcements")).toBeNull();
    expect(screen.queryByTestId("home-events")).toBeNull();
  });
});

// --- announcements ------------------------------------------------------------------------------

describe("announcements", () => {
  it("lists the feed and asks only for the unread ones when filtered", async () => {
    asUser({});
    fake.announcements = [
      announcement({ read: false }),
      announcement({ id: "a2", title: "Needs you", requires_acknowledgement: true }),
    ];
    await app();
    await go("/announcements");
    expect(await screen.findByText("Office closed on Friday")).toBeTruthy();
    expect(screen.getByText("Needs acknowledgement")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("announcements-filter-unread"));
    await waitFor(() =>
      expect(fake.calls("GET", /\/announcements\?.*unread=true/).length).toBeGreaterThan(0),
    );
    await fireEvent.press(screen.getByTestId("announcements-filter-pending"));
    await waitFor(() =>
      expect(fake.calls("GET", /\/announcements\?.*pending=true/).length).toBeGreaterThan(0),
    );
  });

  it("shows an announcement as paragraphs and bullets and marks it read", async () => {
    asUser({});
    fake.annDetail = announcement({ read: false });
    await app();
    await go(`/announcement/${ANN_ID}`);
    expect(await screen.findByText("Back on Saturday")).toBeTruthy();
    expect(screen.getByText("Mail goes unanswered")).toBeTruthy();
    await waitFor(() => expect(fake.calls("POST", /\/read$/)).toHaveLength(1));
  });

  describe("with the bell on", () => {
    const BELL_MODULES = [
      ...COMM_MODULES,
      { key: "notifications", features: ["notifications.in-app"] },
    ];
    const note = (id: string, link: string) => ({
      id,
      kind: "announcements.published",
      title: "Back on Saturday",
      body: "",
      link,
      source_module: "announcements",
      subject_type: "announcement",
      subject_id: ANN_ID,
      read_at: null,
      created_at: new Date().toISOString(),
    });
    function bell(rows: unknown[]) {
      const base = server.override;
      server.override = (r) => {
        const path = r.path.split("?")[0] ?? "";
        if (r.method === "GET" && path === "/api/v1/notifications/unread-count")
          return { status: 200, body: { count: rows.length } };
        if (r.method === "GET" && path === "/api/v1/notifications")
          return {
            status: 200,
            body: { count: rows.length, page: 1, page_size: 25, results: rows },
          };
        if (r.method === "POST" && /^\/api\/v1\/notifications\/[^/]+\/read$/.test(path))
          return { status: 200, body: {} };
        return base?.(r);
      };
    }

    it("marks the announcement's notification read when it is opened", async () => {
      asUser({}, BELL_MODULES);
      bell([note("n1", `/announcements/${ANN_ID}`), note("n2", "/announcements/other")]);
      fake.annDetail = announcement({ read: false });
      await app();
      await go(`/announcement/${ANN_ID}`);
      expect(await screen.findByText("Back on Saturday")).toBeTruthy();
      await waitFor(() => expect(fake.calls("POST", /notifications\/n1\/read$/)).toHaveLength(1));
      expect(fake.calls("POST", /notifications\/n2\/read$/)).toHaveLength(0);
    });

    it("lists announcements and notifications together, with a link to all announcements", async () => {
      asUser({}, BELL_MODULES);
      bell([note("n1", `/announcements/${ANN_ID}`)]);
      await app();
      await go("/notifications");
      expect(await screen.findByTestId("notification-icon-announcement-n1")).toBeTruthy();
      expect(screen.getByTestId("notification-kind-n1")).toHaveTextContent("Announcement");
      await fireEvent.press(screen.getByTestId("notifications-all-announcements"));
      expect(await screen.findByTestId("announcements")).toBeTruthy();
    });
  });

  it("acknowledges an announcement that asks for it", async () => {
    asUser({});
    fake.annDetail = announcement({ requires_acknowledgement: true, acknowledged: false });
    await app();
    await go(`/announcement/${ANN_ID}`);
    await fireEvent.press(await screen.findByTestId("announcement-acknowledge"));
    await waitFor(() => expect(fake.calls("POST", /\/acknowledge$/)).toHaveLength(1));
    expect(await screen.findByTestId("announcement-acknowledged")).toBeTruthy();
    expect(screen.queryByTestId("announcement-acknowledge")).toBeNull();
  });

  it("shows no write buttons to a plain reader", async () => {
    asUser({});
    await app();
    await go(`/announcement/${ANN_ID}`);
    await screen.findByTestId("announcement-body");
    for (const id of [
      "announcement-edit",
      "announcement-publish",
      "announcement-archive",
      "announcement-delete",
    ])
      expect(screen.queryByTestId(id)).toBeNull();
    await go("/announcements");
    expect(screen.queryByTestId("announcement-new")).toBeNull();
  });

  it("refuses the editor without the right to publish", async () => {
    asUser({});
    await app();
    await go("/announcements/new");
    expect(await screen.findByTestId("not-allowed")).toBeTruthy();
  });

  it("writes an announcement for a department and publishes it", async () => {
    asUser({ "announcements.announcement.publish": ["department"] });
    await app();
    await go("/announcements/new");
    await fireEvent.changeText(await screen.findByTestId("announcement-title"), "Quarter close");
    await fireEvent.changeText(screen.getByTestId("announcement-text"), "Send invoices by Monday.");
    await fireEvent.press(screen.getByTestId("add-department"));
    await fireEvent.press(await screen.findByTestId("add-department-picker-option-d1"));
    expect(await screen.findByTestId("chosen-department-d1")).toBeTruthy();
    await fireEvent(screen.getByTestId("announcement-require-ack"), "valueChange", true);
    await fireEvent.press(screen.getByTestId("announcement-publish-now"));
    await waitFor(() => expect(fake.calls("POST", /\/announcements$/)).toHaveLength(1));
    expect(fake.calls("POST", /\/announcements$/)[0]?.body).toMatchObject({
      title: "Quarter close",
      body: "Send invoices by Monday.",
      audience: "targeted",
      requires_acknowledgement: true,
      targets: [{ kind: "department", id: "d1" }],
    });
    await waitFor(() => expect(fake.calls("POST", /\/a9\/publish$/)).toHaveLength(1));
    expect(fake.calls("POST", /\/a9\/publish$/)[0]?.body).toEqual({});
  });

  it("saves a draft without publishing", async () => {
    asUser({ "announcements.announcement.publish": ORGWIDE });
    await app();
    await go("/announcements/new");
    await fireEvent.changeText(await screen.findByTestId("announcement-title"), "Draft");
    await fireEvent.changeText(screen.getByTestId("announcement-text"), "Later");
    await fireEvent.press(screen.getByTestId("announcement-save"));
    await waitFor(() => expect(fake.calls("POST", /\/announcements$/)).toHaveLength(1));
    expect(fake.calls("POST", /\/announcements$/)[0]?.body).toMatchObject({
      audience: "organization",
      targets: [],
    });
    expect(fake.calls("POST", /publish$/)).toHaveLength(0);
  });

  it("lets a publisher with department scope choose only targeted audiences", async () => {
    asUser({ "announcements.announcement.publish": ["department"] });
    await app();
    await go("/announcements/new");
    await screen.findByTestId("announcement-title");
    expect(screen.queryByTestId("audience-everyone")).toBeNull();
    expect(screen.getByTestId("add-department")).toBeTruthy();
  });

  it("shows the read report to the author", async () => {
    asUser({ "announcements.announcement.publish": ORGWIDE });
    fake.annDetail = announcement({ can_see_report: true, requires_acknowledgement: true });
    fake.readers = [
      {
        ...person(),
        department: "Sales",
        branch: null,
        read_at: "2026-12-17T09:00:00Z",
        acknowledged_at: null,
      },
    ];
    await app();
    await go(`/announcement/${ANN_ID}`);
    expect(await screen.findByTestId("report-read")).toHaveTextContent("Read: 6 of 10");
    expect(screen.getByTestId("report-acknowledged")).toHaveTextContent("Acknowledged: 4 of 10");
    expect(await screen.findByTestId("report-department-d1")).toBeTruthy();
    expect(await screen.findByTestId(`reader-${person().id}`)).toBeTruthy();
    await fireEvent.press(screen.getByTestId("readers-filter"));
    await fireEvent.press(await screen.findByTestId("readers-filter-picker-option-unacknowledged"));
    await waitFor(() =>
      expect(fake.calls("GET", /readers\?.*which=unacknowledged/).length).toBeGreaterThan(0),
    );
  });

  it("archives through a confirmation", async () => {
    asUser({ "announcements.announcement.publish": ORGWIDE });
    fake.annDetail = announcement({ can_archive: true, can_edit: true });
    await app();
    await go(`/announcement/${ANN_ID}`);
    await fireEvent.press(await screen.findByTestId("announcement-archive"));
    await fireEvent.press(await screen.findByTestId("announcement-archive-confirm-confirm"));
    await waitFor(() => expect(fake.calls("POST", /\/archive$/)).toHaveLength(1));
  });

  it("publishes a draft now after a confirmation", async () => {
    asUser({ "announcements.announcement.publish": ORGWIDE });
    fake.annDetail = announcement({ status: "draft", can_publish: true, can_edit: true });
    await app();
    await go(`/announcement/${ANN_ID}`);
    await fireEvent.press(await screen.findByTestId("announcement-publish"));
    await fireEvent.press(await screen.findByTestId("announcement-publish-confirm-confirm"));
    await waitFor(() => expect(fake.calls("POST", /\/publish$/)).toHaveLength(1));
    expect(fake.calls("POST", /\/publish$/)[0]?.body).toEqual({});
  });
});

// --- messages -----------------------------------------------------------------------------------

describe("messages", () => {
  const SEND = { "messaging.message.send": ["own"] };

  it("lists conversations with their unread count", async () => {
    asUser(SEND);
    fake.conversations = [
      conversation({ unread: 2 }),
      conversation({
        id: GROUP_ID,
        kind: "group",
        title: "Sales team",
        muted: true,
        last_message: null,
      }),
    ];
    await app();
    await go("/messages");
    expect(await screen.findByText("2 unread")).toBeTruthy();
    expect(screen.getByText("Sales team")).toBeTruthy();
    expect(screen.getByText("Muted")).toBeTruthy();
    expect(screen.getByText("No messages yet")).toBeTruthy();
  });

  it("says so when there are no conversations", async () => {
    asUser(SEND);
    fake.conversations = [];
    await app();
    await go("/messages");
    expect(await screen.findByTestId("conversations-empty")).toBeTruthy();
  });

  it("searches messages from two letters on", async () => {
    asUser(SEND);
    fake.hits = [
      {
        id: "h1",
        conversation: { id: CONV_ID, kind: "direct", title: "Rina Ahmed" },
        sender: person(),
        mine: false,
        body: "the budget is ready",
        created_at: "2026-12-17T08:00:00Z",
      },
    ];
    await app();
    await go("/messages");
    await fireEvent.changeText(await screen.findByTestId("messages-search"), "bu");
    expect(await screen.findByText(/the budget is ready/)).toBeTruthy();
    expect(fake.calls("GET", /messaging\/search\?q=bu/).length).toBeGreaterThan(0);
  });

  it("opens a conversation, shows its messages and tells the server they were read", async () => {
    asUser(SEND);
    await app();
    await go(`/messages/${CONV_ID}`);
    expect(await screen.findByText("Hello there")).toBeTruthy();
    await waitFor(() => expect(fake.calls("POST", /\/read$/)).toHaveLength(1));
    expect(screen.getByTestId("conversation-title")).toHaveTextContent("Rina Ahmed");
  });

  it("shows a quote of a message from before the reader joined without its text or sender", async () => {
    asUser(SEND);
    fake.messages = [
      message({
        id: "m2",
        seq: 2,
        rev: 2,
        body: "Answer",
        reply_to: { id: null, sender: null, excerpt: "", deleted: false, unavailable: true },
      }),
    ];
    await app();
    await go(`/messages/${CONV_ID}`);
    expect(await screen.findByText("Answer")).toBeTruthy();
    expect(screen.getByText("A message from before you joined")).toBeTruthy();
    expect(screen.queryByText("Secret before")).toBeNull();
  });

  it("sends a message", async () => {
    asUser(SEND);
    await app();
    await go(`/messages/${CONV_ID}`);
    await fireEvent.changeText(await screen.findByTestId("message-input"), "On my way");
    await fireEvent.press(screen.getByTestId("message-send"));
    await waitFor(() => expect(fake.calls("POST", /\/messages$/)).toHaveLength(1));
    expect(fake.calls("POST", /\/messages$/)[0]?.body).toEqual({
      body: "On my way",
      reply_to_id: null,
      file_ids: [],
    });
    expect(await screen.findByText("On my way")).toBeTruthy();
    expect(screen.getByTestId("message-input").props.value).toBe("");
  });

  it("keeps the text when the message is refused", async () => {
    asUser(SEND);
    fake.fail.set(
      `POST /api/v1/messaging/conversations/${CONV_ID}/messages`,
      failure(409, "STATE_INVALID", "This conversation is archived.", []),
    );
    await app();
    await go(`/messages/${CONV_ID}`);
    await fireEvent.changeText(await screen.findByTestId("message-input"), "Please keep me");
    await fireEvent.press(screen.getByTestId("message-send"));
    expect(await screen.findByTestId("composer-error")).toBeTruthy();
    expect(screen.getByTestId("message-input").props.value).toBe("Please keep me");
  });

  it("replies to a message", async () => {
    asUser(SEND);
    await app();
    await go(`/messages/${CONV_ID}`);
    await fireEvent.press(await screen.findByTestId("message-actions-m1"));
    await fireEvent.press(await screen.findByTestId("message-actions-option-reply"));
    expect(await screen.findByText("Replying to Rina Ahmed")).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("message-input"), "Thanks");
    await fireEvent.press(screen.getByTestId("message-send"));
    await waitFor(() => expect(fake.calls("POST", /\/messages$/)).toHaveLength(1));
    expect(fake.calls("POST", /\/messages$/)[0]?.body).toMatchObject({
      body: "Thanks",
      reply_to_id: "m1",
    });
  });

  it("edits and deletes only my own messages", async () => {
    asUser(SEND);
    fake.messages = [message({ id: "m1", mine: true, body: "First draft" })];
    await app();
    await go(`/messages/${CONV_ID}`);
    await fireEvent.press(await screen.findByTestId("message-actions-m1"));
    expect(screen.queryByTestId("message-actions-option-report")).toBeNull();
    await fireEvent.press(await screen.findByTestId("message-actions-option-edit"));
    expect(screen.getByTestId("message-input").props.value).toBe("First draft");
    await fireEvent.changeText(screen.getByTestId("message-input"), "Second draft");
    await fireEvent.press(screen.getByTestId("message-send"));
    await waitFor(() => expect(fake.calls("PATCH", /\/messaging\/messages\/m1$/)).toHaveLength(1));
    expect(fake.calls("PATCH", /\/messaging\/messages\/m1$/)[0]?.body).toEqual({
      body: "Second draft",
    });
    await fireEvent.press(await screen.findByTestId("message-actions-m1"));
    await fireEvent.press(await screen.findByTestId("message-actions-option-delete"));
    await fireEvent.press(await screen.findByTestId("message-delete-confirm-confirm"));
    await waitFor(() => expect(fake.calls("DELETE", /\/messaging\/messages\/m1$/)).toHaveLength(1));
    expect(await screen.findByText("This message was deleted")).toBeTruthy();
  });

  it("reports somebody else's message with a reason", async () => {
    asUser(SEND);
    await app();
    await go(`/messages/${CONV_ID}`);
    await fireEvent.press(await screen.findByTestId("message-actions-m1"));
    expect(screen.queryByTestId("message-actions-option-edit")).toBeNull();
    await fireEvent.press(await screen.findByTestId("message-actions-option-report"));
    await fireEvent.changeText(await screen.findByTestId("message-report-reason"), "Rude");
    await fireEvent.press(screen.getByTestId("message-report-confirm-confirm"));
    await waitFor(() => expect(fake.calls("POST", /messages\/m1\/report$/)).toHaveLength(1));
    expect(fake.calls("POST", /messages\/m1\/report$/)[0]?.body).toEqual({ reason: "Rude" });
  });

  it("attaches a file to a message", async () => {
    asUser(SEND);
    pick.mockResolvedValue({
      canceled: false,
      assets: [
        {
          name: "plan.pdf",
          uri: "file:///cache/plan.pdf",
          size: 2048,
          mimeType: "application/pdf",
        },
      ],
    });
    await app();
    await go(`/messages/${CONV_ID}`);
    await fireEvent.press(await screen.findByTestId("message-attach"));
    expect(await screen.findByText(/plan\.pdf/)).toBeTruthy();
    await fireEvent.press(screen.getByTestId("message-send"));
    await waitFor(() => expect(fake.calls("POST", /\/messages$/)).toHaveLength(1));
    expect(fake.calls("POST", /\/messages$/)[0]?.body).toMatchObject({ file_ids: [FILE_ID] });
  });

  it("shows no composer in an archived conversation", async () => {
    asUser(SEND);
    fake.convDetail = conversationDetail({ archived: true });
    await app();
    await go(`/messages/${CONV_ID}`);
    expect(await screen.findByTestId("conversation-archived")).toBeTruthy();
    expect(screen.queryByTestId("message-input")).toBeNull();
  });

  it("mutes a direct conversation", async () => {
    asUser(SEND);
    await app();
    await go(`/messages/${CONV_ID}`);
    await fireEvent(await screen.findByTestId("conversation-mute"), "valueChange", true);
    await waitFor(() => expect(fake.calls("PATCH", /conversations\/[^/]+$/)).toHaveLength(1));
    expect(fake.calls("PATCH", /conversations\/[^/]+$/)[0]?.body).toEqual({ muted: true });
  });

  it("starts a direct conversation with a person found by name", async () => {
    asUser({ ...SEND, "messaging.group.create": ["own"] });
    await app();
    await go("/messages/new");
    await fireEvent.press(await screen.findByTestId(`new-person-${person().id}`));
    await waitFor(() => expect(fake.calls("POST", /messaging\/conversations$/)).toHaveLength(1));
    expect(fake.calls("POST", /messaging\/conversations$/)[0]?.body).toEqual({
      kind: "direct",
      user_id: "u2",
    });
  });

  it("makes a group", async () => {
    asUser({ ...SEND, "messaging.group.create": ["own"] });
    await app();
    await go("/messages/new");
    await fireEvent.press(await screen.findByTestId("new-group"));
    await fireEvent.changeText(screen.getByTestId("new-group-name"), "Launch team");
    await fireEvent.press(screen.getByTestId("new-group-add"));
    await fireEvent.press(await screen.findByTestId(`new-group-add-picker-option-${person().id}`));
    await fireEvent.press(screen.getByTestId("new-group-create"));
    await waitFor(() => expect(fake.calls("POST", /messaging\/conversations$/)).toHaveLength(1));
    expect(fake.calls("POST", /messaging\/conversations$/)[0]?.body).toEqual({
      kind: "group",
      title: "Launch team",
      member_ids: ["u2"],
    });
  });

  it("offers no new group without the group right", async () => {
    asUser(SEND);
    await app();
    await go("/messages/new");
    await screen.findByTestId("new-direct-search");
    expect(screen.queryByTestId("new-group")).toBeNull();
  });

  it("manages the members of a group an admin made", async () => {
    asUser({ ...SEND, "messaging.group.create": ["own"] });
    fake.convDetail = conversationDetail({
      kind: "group",
      title: "Sales team",
      role: "admin",
      can_manage: true,
      members: [
        { ...person({ id: "u1", name: "Ana Silva" }), role: "admin", joined_at: "", muted: false },
        { ...person(), role: "member", joined_at: "", muted: false },
      ],
    });
    await app();
    await go(`/messages/${CONV_ID}`);
    await fireEvent.press(await screen.findByTestId("conversation-members"));
    await fireEvent.press(await screen.findByTestId("member-role-u2"));
    await waitFor(() => expect(fake.calls("PATCH", /members\/u2$/)).toHaveLength(1));
    expect(fake.calls("PATCH", /members\/u2$/)[0]?.body).toEqual({ role: "admin" });
    await fireEvent.press(screen.getByTestId("member-remove-u2"));
    await waitFor(() => expect(fake.calls("DELETE", /members\/u2$/)).toHaveLength(1));
    await fireEvent.changeText(screen.getByTestId("group-name"), "Sales crew");
    await fireEvent.press(screen.getByTestId("group-rename"));
    await waitFor(() => expect(fake.calls("PATCH", /conversations\/[^/]+$/)).toHaveLength(1));
    expect(fake.calls("PATCH", /conversations\/[^/]+$/)[0]?.body).toEqual({ title: "Sales crew" });
  });

  it("shows member controls only to a group admin", async () => {
    asUser(SEND);
    fake.convDetail = conversationDetail({
      kind: "group",
      title: "Sales team",
      members: [
        { ...person({ id: "u1", name: "Ana Silva" }), role: "member", joined_at: "", muted: false },
        { ...person(), role: "admin", joined_at: "", muted: false },
      ],
    });
    await app();
    await go(`/messages/${CONV_ID}`);
    await fireEvent.press(await screen.findByTestId("conversation-members"));
    await screen.findByTestId("group-leave");
    expect(screen.queryByTestId("group-rename")).toBeNull();
    expect(screen.queryByTestId("member-role-u2")).toBeNull();
    expect(screen.queryByTestId("group-archive")).toBeNull();
  });

  it("leaves a group after a confirmation", async () => {
    asUser(SEND);
    fake.convDetail = conversationDetail({ kind: "group", title: "Sales team" });
    await app();
    await go(`/messages/${CONV_ID}`);
    await fireEvent.press(await screen.findByTestId("conversation-members"));
    await fireEvent.press(await screen.findByTestId("group-leave"));
    await fireEvent.press(await screen.findByTestId("group-leave-confirm-confirm"));
    await waitFor(() => expect(fake.calls("POST", /\/leave$/)).toHaveLength(1));
  });

  it("lets a moderator dismiss and remove reported messages", async () => {
    asUser({ ...SEND, "messaging.admin.moderate": ORGWIDE });
    fake.reports = [
      {
        id: "rp1",
        status: "open",
        reason: "Rude",
        reporter: { name: "Hana Khan" },
        created_at: "2026-12-17T08:30:00Z",
        message: {
          id: "m7",
          body: "Not nice",
          deleted: false,
          sender: { name: "Rina Ahmed" },
          written_at: "2026-12-17T08:00:00Z",
          conversation: { id: CONV_ID, kind: "direct", title: "Rina Ahmed" },
        },
      },
    ];
    await app();
    await go("/messages/reports");
    expect(await screen.findByText("Not nice")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("report-dismiss-rp1"));
    await waitFor(() => expect(fake.calls("POST", /reports\/rp1\/dismiss$/)).toHaveLength(1));
    await fireEvent.press(screen.getByTestId("report-remove-rp1"));
    await fireEvent.changeText(await screen.findByTestId("report-reason"), "Against the rules");
    await fireEvent.press(screen.getByTestId("report-remove-confirm-confirm"));
    await waitFor(() => expect(fake.calls("POST", /messages\/m7\/remove$/)).toHaveLength(1));
    expect(fake.calls("POST", /messages\/m7\/remove$/)[0]?.body).toEqual({
      reason: "Against the rules",
    });
  });

  it("refuses the reported messages to everybody else", async () => {
    asUser(SEND);
    await app();
    await go("/messages/reports");
    expect(await screen.findByTestId("not-allowed")).toBeTruthy();
  });
});

// --- documents ----------------------------------------------------------------------------------

describe("documents", () => {
  const DOCS = { "documents.document.upload": ["own"], "documents.folder.create": ORGWIDE };

  it("lists the folders and opens one with its documents", async () => {
    asUser(DOCS);
    await app();
    await go("/documents");
    await fireEvent.press(await screen.findByTestId(`folder-${FOLDER_ID}`));
    expect(await screen.findByTestId("folder")).toBeTruthy();
    expect(await screen.findByTestId(`document-${DOC_ID}`)).toBeTruthy();
    expect(screen.getByText("You can edit")).toBeTruthy();
  });

  it("says so when no folder may be opened", async () => {
    asUser(DOCS);
    fake.folders = [];
    await app();
    await go("/documents");
    expect(await screen.findByTestId("folders-empty")).toBeTruthy();
    // The person may create folders, so the empty list offers it (M9).
    expect(within(screen.getByTestId("folders-empty")).getByText("New folder")).toBeTruthy();
  });

  it("searches documents", async () => {
    asUser(DOCS);
    await app();
    await go("/documents");
    await fireEvent.changeText(await screen.findByTestId("documents-search"), "leave");
    expect(await screen.findByTestId(`document-${DOC_ID}`)).toBeTruthy();
    expect(fake.calls("GET", /documents\/search\?q=leave/).length).toBeGreaterThan(0);
  });

  it("opens a document through the share sheet", async () => {
    asUser(DOCS);
    await app();
    await go(`/documents/document/${DOC_ID}`);
    await fireEvent.press(await screen.findByTestId("document-open"));
    await waitFor(() => expect(Sharing.shareAsync).toHaveBeenCalledTimes(1));
    expect((Sharing.shareAsync as unknown as jest.Mock).mock.calls[0]?.[0]).toContain(
      `attachments/${DOC_ID}/leave-policy.docx`,
    );
    expect(fake.calls("GET", /documents\/documents\/[^/]+\/download\?version=2/)).toHaveLength(1);
  });

  it("shows an image of a document inside the app, with a watermark for open only", async () => {
    asUser(DOCS);
    fake.docDetail = documentDetail({
      name: "scan.png",
      content_type: "image/png",
      previewable: true,
      can_download: false,
      versions: [
        {
          number: 2,
          note: "",
          uploaded_by: person(),
          created_at: "2026-12-16T09:00:00Z",
          name: "scan.png",
          content_type: "image/png",
          size: 2048,
          available: true,
          previewable: true,
          can_download: false,
        },
      ],
      can_edit: false,
      can_delete: false,
    });
    jest
      .spyOn(Image, "getSize")
      .mockImplementation(((_uri: string, ok: (w: number, h: number) => void) =>
        ok(200, 100)) as never);
    await app();
    await go(`/documents/document/${DOC_ID}`);
    await fireEvent.press(await screen.findByTestId("document-open"));
    expect(await screen.findByTestId("file-viewer-watermark")).toBeTruthy();
    expect(screen.queryByTestId("file-viewer-share")).toBeNull();
    expect(fake.calls("GET", /documents\/documents\/[^/]+\/view\?version=2/)).toHaveLength(1);
    expect(fake.calls("GET", /\/download/)).toHaveLength(0);
    expect(Sharing.shareAsync).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId("file-viewer-close"));
    expect(screen.queryByTestId("file-viewer")).toBeNull();
  });

  it("shows an open-only PDF inside the app with a watermark and no copy", async () => {
    asUser(DOCS);
    const pdf = {
      name: "price-list.pdf",
      content_type: "application/pdf",
      previewable: true,
      can_download: false,
    };
    fake.docDetail = documentDetail({
      ...pdf,
      versions: [
        {
          number: 2,
          note: "",
          uploaded_by: person(),
          created_at: "2026-12-16T09:00:00Z",
          size: 2048,
          available: true,
          ...pdf,
        },
      ],
      can_edit: false,
      can_delete: false,
    });
    await app();
    await go(`/documents/document/${DOC_ID}`);
    await fireEvent.press(await screen.findByTestId("document-open"));
    expect(await screen.findByTestId("file-viewer-pdf")).toBeTruthy();
    expect(await screen.findByTestId("file-viewer-watermark")).toBeTruthy();
    expect(screen.queryByTestId("file-viewer-share")).toBeNull();
    expect(fake.calls("GET", /\/download/)).toHaveLength(0);
  });

  it("offers neither a viewer nor a download for an open-only Word file", async () => {
    asUser(DOCS);
    const versions = (documentDetail().versions as { number: number }[]).map((v) => ({
      ...v,
      can_download: false,
    }));
    fake.docDetail = documentDetail({
      can_download: false,
      can_edit: false,
      can_delete: false,
      versions,
    });
    await app();
    await go(`/documents/document/${DOC_ID}`);
    await fireEvent.press(await screen.findByTestId("version-1"));
    expect(await screen.findByTestId("document-error")).toBeTruthy();
    expect(fake.calls("GET", /\/(download|view)/)).toHaveLength(0);
    expect(Sharing.shareAsync).not.toHaveBeenCalled();
  });

  it("opens an older version", async () => {
    asUser(DOCS);
    await app();
    await go(`/documents/document/${DOC_ID}`);
    await fireEvent.press(await screen.findByTestId("version-1"));
    await waitFor(() => expect(Sharing.shareAsync).toHaveBeenCalledTimes(1));
    expect(fake.calls("GET", /download\?version=1/)).toHaveLength(1);
  });

  it("says so when the file cannot be opened", async () => {
    asUser(DOCS);
    fake.fail.set(
      `GET /api/v1/documents/documents/${DOC_ID}/download`,
      failure(404, "NOT_FOUND", "Not found", []),
    );
    await app();
    await go(`/documents/document/${DOC_ID}`);
    await fireEvent.press(await screen.findByTestId("document-open"));
    expect(await screen.findByTestId("document-error")).toBeTruthy();
    expect(Sharing.shareAsync).not.toHaveBeenCalled();
  });

  it("uploads a document into a folder", async () => {
    asUser(DOCS);
    pick.mockResolvedValue({
      canceled: false,
      assets: [
        {
          name: "handbook.pdf",
          uri: "file:///cache/h.pdf",
          size: 4096,
          mimeType: "application/pdf",
        },
      ],
    });
    await app();
    await go(`/documents/folder/${FOLDER_ID}`);
    await fireEvent.press(await screen.findByTestId("document-upload"));
    await fireEvent.press(await screen.findByTestId("upload-file-choose"));
    await waitFor(() => expect(screen.getByTestId("upload-title").props.value).toBe("plan"));
    await fireEvent.press(screen.getByTestId("upload-send"));
    await waitFor(() => expect(fake.calls("POST", /folders\/[^/]+\/documents$/)).toHaveLength(1));
    expect(fake.calls("POST", /folders\/[^/]+\/documents$/)[0]?.body).toEqual({
      title: "plan",
      file_id: FILE_ID,
      note: "",
    });
  });

  it("offers no upload to a person who only views the folder", async () => {
    asUser(DOCS);
    fake.folderDetail = folderDetail({
      my_level: "view",
      can_upload: false,
      can_create_folder: false,
      can_set_access: false,
      can_delete: false,
    });
    await app();
    await go(`/documents/folder/${FOLDER_ID}`);
    await screen.findByTestId("folder-header");
    for (const id of ["document-upload", "folder-new-sub", "folder-access", "folder-delete"])
      expect(screen.queryByTestId(id)).toBeNull();
  });

  it("does not ask for the documents of a folder the person only administers", async () => {
    asUser(DOCS);
    fake.folderDetail = folderDetail({ can_read: false, my_level: null, can_upload: false });
    await app();
    await go(`/documents/folder/${FOLDER_ID}`);
    await screen.findByTestId("folder-header");
    expect(await screen.findByText(/You manage this folder's access/)).toBeTruthy();
    expect(fake.calls("GET", /\/documents\/folders\/[^/]+\/documents/)).toHaveLength(0);
  });

  it("makes a subfolder", async () => {
    asUser(DOCS);
    await app();
    await go(`/documents/folder/${FOLDER_ID}`);
    await fireEvent.press(await screen.findByTestId("folder-new-sub"));
    await fireEvent.changeText(await screen.findByTestId("folder-name"), "Forms");
    await fireEvent.press(screen.getByTestId("folder-save"));
    await waitFor(() => expect(fake.calls("POST", /documents\/folders$/)).toHaveLength(1));
    expect(fake.calls("POST", /documents\/folders$/)[0]?.body).toEqual({
      name: "Forms",
      parent_id: FOLDER_ID,
      is_confidential: false,
    });
  });

  it("makes a top-level folder for a department", async () => {
    asUser(DOCS);
    await app();
    await go("/documents");
    await fireEvent.press(await screen.findByTestId("folder-new"));
    await fireEvent.changeText(await screen.findByTestId("folder-name"), "Sales");
    await fireEvent.press(screen.getByTestId("folder-department"));
    await fireEvent.press(await screen.findByTestId("folder-department-picker-option-d1"));
    await fireEvent.press(screen.getByTestId("folder-save"));
    await waitFor(() => expect(fake.calls("POST", /documents\/folders$/)).toHaveLength(1));
    expect(fake.calls("POST", /documents\/folders$/)[0]?.body).toMatchObject({
      name: "Sales",
      parent_id: null,
      department_id: "d1",
    });
  });

  it("edits who may open a folder", async () => {
    asUser(DOCS);
    await app();
    await go(`/documents/folder/${FOLDER_ID}`);
    await fireEvent.press(await screen.findByTestId("folder-access"));
    await fireEvent.press(await screen.findByTestId("access-add-department"));
    await fireEvent.press(await screen.findByTestId("access-add-department-picker-option-d1"));
    await fireEvent.press(screen.getByTestId("access-save"));
    await waitFor(() => expect(fake.calls("PUT", /folders\/[^/]+\/access$/)).toHaveLength(1));
    expect(fake.calls("PUT", /folders\/[^/]+\/access$/)[0]?.body).toEqual({
      mode: "own",
      entries: [
        { kind: "everyone", level: "view" },
        { kind: "department", id: "d1", level: "view" },
      ],
    });
  });

  it("lets a subfolder follow the folder above", async () => {
    asUser(DOCS);
    fake.folderDetail = folderDetail({
      id: SUB_ID,
      parent_id: FOLDER_ID,
      access_mode: "inherit",
      inherited_from: { id: FOLDER_ID, name: "Company policies" },
      entries: [],
    });
    await app();
    await go(`/documents/folder/${SUB_ID}`);
    await fireEvent.press(await screen.findByTestId("folder-access"));
    expect(await screen.findByText("The same people as Company policies")).toBeTruthy();
    expect(screen.queryByTestId("access-kind")).toBeNull();
    await fireEvent.press(screen.getByTestId("access-save"));
    await waitFor(() => expect(fake.calls("PUT", /access$/)).toHaveLength(1));
    expect(fake.calls("PUT", /access$/)[0]?.body).toEqual({ mode: "inherit", entries: [] });
  });

  it("does not offer manage to 'everyone'", async () => {
    asUser(DOCS);
    await app();
    await go(`/documents/folder/${FOLDER_ID}`);
    await fireEvent.press(await screen.findByTestId("folder-access"));
    await fireEvent.press(await screen.findByTestId("access-kind"));
    await fireEvent.press(await screen.findByTestId("access-kind-picker-option-everyone"));
    await fireEvent.press(screen.getByTestId("access-level"));
    expect(await screen.findByTestId("access-level-picker-option-edit")).toBeTruthy();
    expect(screen.queryByTestId("access-level-picker-option-manage")).toBeNull();
  });

  it("uploads a new version and renames a document", async () => {
    asUser(DOCS);
    pick.mockResolvedValue({
      canceled: false,
      assets: [
        { name: "v3.pdf", uri: "file:///cache/v3.pdf", size: 4096, mimeType: "application/pdf" },
      ],
    });
    await app();
    await go(`/documents/document/${DOC_ID}`);
    await fireEvent.press(await screen.findByTestId("document-new-version"));
    await fireEvent.press(await screen.findByTestId("version-file-choose"));
    await fireEvent.changeText(screen.getByTestId("version-note"), "Updated rates");
    await fireEvent.press(screen.getByTestId("version-send"));
    await waitFor(() => expect(fake.calls("POST", /\/versions$/)).toHaveLength(1));
    expect(fake.calls("POST", /\/versions$/)[0]?.body).toEqual({
      file_id: FILE_ID,
      note: "Updated rates",
    });
    await fireEvent.press(await screen.findByTestId("document-rename"));
    await fireEvent.changeText(await screen.findByTestId("rename-title"), "Leave rules");
    await fireEvent.press(screen.getByTestId("rename-save"));
    await waitFor(() =>
      expect(fake.calls("PATCH", /documents\/documents\/[^/]+$/)).toHaveLength(1),
    );
    expect(fake.calls("PATCH", /documents\/documents\/[^/]+$/)[0]?.body).toEqual({
      title: "Leave rules",
    });
  });

  it("deletes a document after a confirmation", async () => {
    asUser(DOCS);
    await app();
    await go(`/documents/document/${DOC_ID}`);
    await fireEvent.press(await screen.findByTestId("document-delete"));
    await fireEvent.press(await screen.findByTestId("document-delete-confirm-confirm"));
    await waitFor(() =>
      expect(fake.calls("DELETE", /documents\/documents\/[^/]+$/)).toHaveLength(1),
    );
  });

  it("says a confidential download is recorded", async () => {
    asUser(DOCS);
    fake.docDetail = documentDetail({ is_confidential: true });
    await app();
    await go(`/documents/document/${DOC_ID}`);
    expect(await screen.findByText("Every download is recorded in the audit log.")).toBeTruthy();
  });

  it("shows no edit buttons on a document the person may only read", async () => {
    asUser(DOCS);
    fake.docDetail = documentDetail({ can_edit: false, can_delete: false });
    await app();
    await go(`/documents/document/${DOC_ID}`);
    await screen.findByTestId("document-open");
    expect(screen.queryByTestId("document-new-version")).toBeNull();
    expect(screen.queryByTestId("document-delete")).toBeNull();
  });
});

// --- the calendar -------------------------------------------------------------------------------

describe("calendar", () => {
  const CAL = { "calendar.event.create": ["own"] };

  it("shows an event on its day of the month", async () => {
    asUser(CAL);
    fake.feed = {
      ...fake.feed,
      events: [occurrence({ start: `${TODAY}T09:00:00Z`, end: `${TODAY}T10:00:00Z` })],
    };
    await app();
    await go("/calendar");
    expect(await screen.findByText("Sales meeting")).toBeTruthy();
    expect(screen.getByText(/09:00 – 10:00/)).toBeTruthy();
    expect(screen.getByTestId(`day-${TODAY}`)).toBeTruthy();
  });

  it("asks for the month shown and moves to the next one", async () => {
    asUser(CAL);
    await app();
    await go("/calendar");
    await screen.findByTestId("month-grid");
    const month = (c: { path: string }) => c.path.includes(`from=${TODAY.slice(0, 7)}-01`);
    const first = fake.calls("GET", /calendar\/events\?/).find(month)?.path ?? "";
    expect(first).toContain(`from=${TODAY.slice(0, 7)}-01`);
    await fireEvent.press(screen.getByTestId("calendar-next"));
    await waitFor(() =>
      expect(
        fake
          .calls("GET", /calendar\/events\?/)
          .some((c) => c.path !== first && c.path.includes("-01&")),
      ).toBe(true),
    );
  });

  it("shows the agenda of the next 30 days", async () => {
    asUser(CAL);
    fake.feed = {
      ...fake.feed,
      events: [occurrence({ start: `${TODAY}T09:00:00Z`, end: `${TODAY}T10:00:00Z` })],
    };
    await app();
    await go("/calendar");
    await fireEvent.press(await screen.findByTestId("calendar-view-agenda"));
    expect(await screen.findByText("Sales meeting")).toBeTruthy();
    expect(
      fake.calls("GET", new RegExp(`calendar/events\\?.*from=${TODAY}`)).length,
    ).toBeGreaterThan(0);
  });

  it("says so when the agenda is empty", async () => {
    asUser(CAL);
    await app();
    await go("/calendar");
    await fireEvent.press(await screen.findByTestId("calendar-view-agenda"));
    expect(await screen.findByTestId("agenda-empty")).toBeTruthy();
  });

  it("leaves out an overlay that is switched off", async () => {
    asUser(CAL, [...COMM_MODULES, { key: "leave", features: [] }, { key: "tasks", features: [] }]);
    await app();
    await go("/calendar");
    await screen.findByTestId("month-grid");
    expect(
      fake
        .calls("GET", /calendar\/events\?/)
        .some((c) => c.path.includes("sources=events%2Cholidays%2Cleave%2Ctasks")),
    ).toBe(true);
    await fireEvent(screen.getByTestId("overlay-leave"), "valueChange", false);
    await waitFor(() =>
      expect(
        fake
          .calls("GET", /calendar\/events\?/)
          .some((c) => c.path.includes("sources=events%2Cholidays%2Ctasks")),
      ).toBe(true),
    );
  });

  it("offers no overlay of a module that is off", async () => {
    asUser(CAL);
    await app();
    await go("/calendar");
    await screen.findByTestId("overlay-holidays");
    expect(screen.queryByTestId("overlay-leave")).toBeNull();
    expect(screen.queryByTestId("overlay-tasks")).toBeNull();
  });

  it("shows holidays on their day", async () => {
    asUser(CAL);
    fake.feed = { ...fake.feed, holidays: [{ date: TODAY, name: "Victory Day" }] };
    await app();
    await go("/calendar");
    expect(await screen.findByText("Holiday: Victory Day")).toBeTruthy();
  });

  it("answers an invitation from the calendar", async () => {
    asUser({});
    fake.invitations = [occurrence({ my_response: "pending", id: EVENT_ID })];
    await app();
    await go("/calendar");
    await fireEvent.press(await screen.findByTestId(`invitation-accepted-${EVENT_ID}`));
    await waitFor(() => expect(fake.calls("POST", /events\/[^/]+\/respond$/)).toHaveLength(1));
    expect(fake.calls("POST", /events\/[^/]+\/respond$/)[0]?.body).toEqual({
      response: "accepted",
    });
    expect(await screen.findByTestId("invitation-done")).toBeTruthy();
  });

  it("shows an event with its details and answers it", async () => {
    asUser({});
    fake.event = eventDetail({
      my_response: "pending",
      recurrence: "weekly",
      recurrence_until: "2027-03-01",
      invitees: [{ ...person(), response: "accepted", responded_at: null }],
    });
    await app();
    await go(`/calendar/event/${EVENT_ID}`);
    expect(await screen.findByTestId("event-my-response")).toHaveTextContent("No answer yet");
    expect(screen.getByText("Room 2")).toBeTruthy();
    expect(screen.getByText(/Every week until/)).toBeTruthy();
    expect(screen.getByTestId(`invitee-${person().id}`)).toBeTruthy();
    await fireEvent.press(screen.getByTestId("event-respond-tentative"));
    await waitFor(() => expect(fake.calls("POST", /respond$/)).toHaveLength(1));
    expect(fake.calls("POST", /respond$/)[0]?.body).toEqual({ response: "tentative" });
    await waitFor(() => expect(screen.getByTestId("event-my-response")).toHaveTextContent("Maybe"));
  });

  it("shows an event another module keeps without edit buttons and with a way to the interview", async () => {
    asUser({});
    fake.event = eventDetail({
      my_response: "pending",
      title: "Interview: Nadia for Sales Executive",
      source: { module: "recruitment", link: "/recruitment/interviews/i1" },
    });
    await app();
    await go(`/calendar/event/${EVENT_ID}`);
    expect(await screen.findByTestId("event-source")).toBeTruthy();
    expect(screen.queryByTestId("event-edit")).toBeNull();
    expect(screen.queryByTestId("event-delete")).toBeNull();
    await fireEvent.press(screen.getByTestId("event-source"));
    await waitFor(() => expect(screen).toHavePathname("/recruitment/scorecard/i1"));
  });

  it("sets my own reminder", async () => {
    asUser({});
    fake.event = eventDetail({ my_response: "accepted" });
    await app();
    await go(`/calendar/event/${EVENT_ID}`);
    await fireEvent.press(await screen.findByTestId("event-my-reminder"));
    await fireEvent.press(await screen.findByTestId("event-my-reminder-picker-option-15"));
    await waitFor(() => expect(fake.calls("POST", /respond$/)).toHaveLength(1));
    expect(fake.calls("POST", /respond$/)[0]?.body).toEqual({ reminder_minutes: 15 });
  });

  it("shows no answer buttons for an event the person is not invited to", async () => {
    asUser({});
    await app();
    await go(`/calendar/event/${EVENT_ID}`);
    await screen.findByTestId("event-header");
    expect(screen.queryByTestId("event-respond-accepted")).toBeNull();
    expect(screen.queryByTestId("event-edit")).toBeNull();
  });

  it("invites and uninvites people to an event I may change", async () => {
    asUser(CAL);
    fake.event = eventDetail({
      can_edit: true,
      can_invite: true,
      invitees: [
        { ...person({ id: "u5", name: "Omar Faruk" }), response: "pending", responded_at: null },
      ],
    });
    await app();
    await go(`/calendar/event/${EVENT_ID}`);
    await fireEvent.press(await screen.findByTestId("event-invite"));
    await fireEvent.press(await screen.findByTestId(`event-invite-picker-option-${person().id}`));
    await waitFor(() => expect(fake.calls("POST", /invitees$/)).toHaveLength(1));
    expect(fake.calls("POST", /invitees$/)[0]?.body).toEqual({ user_ids: ["u2"] });
    await fireEvent.press(screen.getByTestId("uninvite-u5"));
    await waitFor(() => expect(fake.calls("DELETE", /invitees\/u5$/)).toHaveLength(1));
  });

  it("deletes an event after a confirmation", async () => {
    asUser(CAL);
    fake.event = eventDetail({ can_edit: true });
    await app();
    await go(`/calendar/event/${EVENT_ID}`);
    await fireEvent.press(await screen.findByTestId("event-delete"));
    await fireEvent.press(await screen.findByTestId("event-delete-confirm-confirm"));
    await waitFor(() => expect(fake.calls("DELETE", /calendar\/events\/[^/]+$/)).toHaveLength(1));
  });

  it("makes a repeating event and invites a person", async () => {
    asUser(CAL);
    await app();
    await go("/calendar/events/new?date=2026-12-21");
    await fireEvent.changeText(await screen.findByTestId("event-title"), "Standup");
    await fireEvent.press(screen.getByTestId("event-repeat"));
    await fireEvent.press(await screen.findByTestId("event-repeat-picker-option-weekly"));
    await fireEvent.press(screen.getByTestId("event-reminder"));
    await fireEvent.press(await screen.findByTestId("event-reminder-picker-option-15"));
    await fireEvent.press(screen.getByTestId("event-invite-add"));
    await fireEvent.press(
      await screen.findByTestId(`event-invite-add-picker-option-${person().id}`),
    );
    await fireEvent.press(screen.getByTestId("event-save"));
    await waitFor(() => expect(fake.calls("POST", /calendar\/events$/)).toHaveLength(1));
    expect(fake.calls("POST", /calendar\/events$/)[0]?.body).toEqual({
      title: "Standup",
      description: "",
      location: "",
      calendar: "personal",
      all_day: false,
      start: "2026-12-21T09:00:00.000Z",
      end: "2026-12-21T10:00:00.000Z",
      recurrence: { kind: "weekly", until: null },
      reminder_minutes: 15,
      invitee_ids: ["u2"],
    });
  });

  it("types times in the organization's zone", async () => {
    asUser(CAL);
    server.me = meBody({
      modules: COMM_MODULES,
      permissions: CAL,
      employee: EMPLOYEE,
      organization: { ...ORG, timezone: "Asia/Dhaka" },
    });
    await app();
    await go("/calendar/events/new?date=2026-12-21");
    await fireEvent.changeText(await screen.findByTestId("event-title"), "Dhaka call");
    await fireEvent.press(screen.getByTestId("event-save"));
    await waitFor(() => expect(fake.calls("POST", /calendar\/events$/)).toHaveLength(1));
    expect(fake.calls("POST", /calendar\/events$/)[0]?.body).toMatchObject({
      start: "2026-12-21T03:00:00.000Z",
      end: "2026-12-21T04:00:00.000Z",
    });
  });

  it("refuses an end that is not after the start", async () => {
    asUser(CAL);
    await app();
    await go("/calendar/events/new");
    await fireEvent.changeText(await screen.findByTestId("event-title"), "Backwards");
    await fireEvent.changeText(screen.getByTestId("event-end-time"), "08:00");
    await fireEvent.press(screen.getByTestId("event-save"));
    expect(await screen.findByTestId("event-editor-error")).toBeTruthy();
    expect(fake.calls("POST", /calendar\/events$/)).toHaveLength(0);
  });

  it("refuses a time that is not a time", async () => {
    asUser(CAL);
    await app();
    await go("/calendar/events/new");
    await fireEvent.changeText(await screen.findByTestId("event-title"), "Odd");
    await fireEvent.changeText(screen.getByTestId("event-start-time"), "25:99");
    await fireEvent.press(screen.getByTestId("event-save"));
    expect(await screen.findByTestId("event-editor-error")).toBeTruthy();
    expect(fake.calls("POST", /calendar\/events$/)).toHaveLength(0);
  });

  it("makes an all-day event with a first and a last day", async () => {
    asUser(CAL);
    await app();
    await go("/calendar/events/new?date=2026-12-24");
    await fireEvent.changeText(await screen.findByTestId("event-title"), "Retreat");
    await fireEvent(screen.getByTestId("event-all-day"), "valueChange", true);
    await fireEvent.press(screen.getByTestId("event-save"));
    await waitFor(() => expect(fake.calls("POST", /calendar\/events$/)).toHaveLength(1));
    expect(fake.calls("POST", /calendar\/events$/)[0]?.body).toMatchObject({
      all_day: true,
      start_date: "2026-12-24",
      end_date: "2026-12-24",
    });
  });

  it("offers only the kinds of calendar the person may write to", async () => {
    asUser({ "calendar.event.create": ["own"], "calendar.organization.manage": ORGWIDE });
    await app();
    await go("/calendar/events/new");
    await screen.findByTestId("event-kind-personal");
    expect(screen.getByTestId("event-kind-organization")).toBeTruthy();
    expect(screen.queryByTestId("event-kind-department")).toBeNull();
  });

  it("refuses the editor without a right to write events", async () => {
    asUser({});
    await app();
    await go("/calendar/events/new");
    expect(await screen.findByTestId("not-allowed")).toBeTruthy();
    await go("/calendar");
    expect(screen.queryByTestId("event-new")).toBeNull();
  });

  it("shares the calendar file", async () => {
    asUser(CAL);
    const share = jest.spyOn(Share, "share").mockResolvedValue({ action: "sharedAction" } as never);
    await app();
    await go("/calendar");
    await fireEvent.press(await screen.findByTestId("calendar-export"));
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    expect((share.mock.calls[0]?.[0] as { message: string }).message).toContain("BEGIN:VCALENDAR");
  });
});
