/** Notifications, approvals and leave on Android (P2-A): the bell, the inbox and decisions, the
 * leave request with its live preview, cancelling, leave types, holidays, balance adjustment, the
 * report and the workflow editor. Nothing shows unless the module is on and the permission held. */
import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import * as DocumentPicker from "expo-document-picker";
import { router } from "expo-router";
import * as Sharing from "expo-sharing";
import { renderRouter } from "expo-router/testing-library";
import { AppState, Image, Share } from "react-native";

import { SessionManager } from "../src/session";
import { installAdmin, type AdminFake } from "../test-support/adminServer";
import { FakeServer, memoryStorage, meBody } from "../test-support/fakeServer";
import {
  ENABLED_MODULES,
  application,
  approvalDetail,
  approvalRow,
  balance,
  installLeave,
  leaveType,
  type LeaveFake,
} from "../test-support/leaveServer";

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
const mockWritten: { uri: string; bytes: number }[] = [];
jest.mock("expo-file-system", () => {
  const join = (parts: unknown[]) =>
    parts.map((x) => (typeof x === "string" ? x : (x as { uri: string }).uri)).join("/");
  class Directory {
    uri: string;
    constructor(...parts: unknown[]) {
      this.uri = join(parts);
    }
    create() {}
  }
  class File {
    uri: string;
    exists = false;
    constructor(...parts: unknown[]) {
      this.uri = join(parts);
    }
    delete() {}
    create() {}
    write(bytes: Uint8Array) {
      mockWritten.push({ uri: this.uri, bytes: bytes.byteLength });
    }
  }
  return { Directory, File, Paths: { cache: { uri: "file:///cache" } } };
});

let mockManager: SessionManager;
jest.mock("../src/defaultSession", () => ({ createSessionManager: () => mockManager }));

const BASE = "https://orgflow.example.org";
let server: FakeServer;
let admin: AdminFake;
let fake: LeaveFake;
let store: ReturnType<typeof memoryStorage>;

const own = ["own"];
const now = new Date();
/** The month the request calendar opens on, as yyyy-mm. */
const MONTH = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
const all = ["organization"];
const EMPLOYEE = {
  id: "e1",
  employee_code: "E00001",
  full_name: "Ana Silva",
  job_title: "Analyst",
};

function asUser(permissions: Record<string, string[]>, modules = ENABLED_MODULES) {
  server.me = meBody({ modules, permissions, employee: EMPLOYEE });
}

async function app() {
  store.data.set("server", BASE);
  mockManager = new SessionManager({
    fetch: server.fetch as unknown as typeof fetch,
    storage: store.storage,
    upload: async (url, headers, form) => {
      const response = await server.fetch(
        new Request(url, { method: "POST", headers, body: form }),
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
  admin = installAdmin(server);
  fake = installLeave(server);
  store = memoryStorage();
  server.routes.employees = () => [];
});

const notification = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  source_module: "approvals",
  kind: "approval.requested",
  subject_type: "leave.application",
  subject_id: "a1",
  title: "Leave request from Ben Okoye",
  body: "Annual, 21 Dec to 22 Dec 2026",
  link: "/approvals/ar1",
  created_at: new Date().toISOString(),
  read_at: null,
  ...extra,
});

describe("visibility", () => {
  it("shows nothing when the modules are off", async () => {
    asUser({}, [{ key: "people", features: ["people.directory"] }]);
    await app();
    expect(screen.queryByTestId("notification-bell")).toBeNull();
    expect(screen.queryByTestId("home-approvals")).toBeNull();
    expect(screen.queryByTestId("home-leave")).toBeNull();
    await fireEvent.press(await screen.findByTestId("section-profile"));
    expect(screen.queryByTestId("section-leave")).toBeNull();
    expect(fake.calls("GET", /notifications|approvals|leave/)).toHaveLength(0);
  });

  it("hides a leave feature that is switched off and a permission that is not held", async () => {
    asUser(
      { "leave.application.apply": own, "leave.type.manage": all },
      ENABLED_MODULES.map((m) =>
        m.key === "leave" ? { ...m, features: ["leave.applications", "leave.balances"] } : m,
      ),
    );
    await app();
    // Types are off: the request form needs them, and managing types is not offered.
    expect(await screen.findByTestId("home-leave")).toBeTruthy();
    expect(screen.queryByTestId("home-leave-request")).toBeNull();
    await fireEvent.press(screen.getByTestId("section-profile"));
    expect(await screen.findByTestId("open-leave")).toBeTruthy();
    expect(screen.queryByTestId("admin-leave-types")).toBeNull();
    expect(screen.queryByTestId("admin-leave-report")).toBeNull();
  });
});

describe("notifications", () => {
  beforeEach(() => {
    asUser({});
    fake.unread = 2;
    fake.notifications = [
      notification("n1"),
      notification("n2", { title: "Your leave was approved", link: "/leave/applications/a1" }),
      notification("n3", { title: "Old news", read_at: "2026-12-01T00:00:00Z", link: "" }),
    ];
  });

  it("shows the unread count on the bell and opens the list", async () => {
    await app();
    const bell = await screen.findByTestId("notification-bell");
    expect(bell.props.accessibilityLabel).toBe("Notifications, 2 unread");
    expect(screen.getByTestId("notification-badge")).toHaveTextContent("2");
    await fireEvent.press(bell);
    expect(await screen.findByTestId("notifications")).toBeTruthy();
    expect(screen.getAllByTestId("notification-unread")).toHaveLength(2);
    expect(screen.getByText("Old news")).toBeTruthy();
  });

  it("labels each notification by kind and opens an announcement", async () => {
    fake.notifications = [
      notification("n1", {
        kind: "announcements.published",
        title: "Office closed on Friday",
        link: "/announcements/a1",
      }),
      notification("n2", {
        kind: "payroll.payslip_published",
        title: "Your payslip is ready",
        link: "",
      }),
    ];
    await app();
    await fireEvent.press(await screen.findByTestId("notification-bell"));
    expect(await screen.findByTestId("notification-kind-n1")).toHaveTextContent("Announcement");
    expect(screen.getByTestId("notification-kind-n2")).toHaveTextContent("Notification");
    expect(screen.getByTestId("notification-icon-announcement-n1")).toBeTruthy();
    expect(screen.getByTestId("notification-icon-other-n2")).toBeTruthy();
    expect(screen.queryByTestId("notification-icon-announcement-n2")).toBeNull();
    await fireEvent.press(screen.getByTestId("notification-n1"));
    await waitFor(() => expect(fake.calls("POST", /notifications\/n1\/read$/)).toHaveLength(1));
  });

  it("marks a notification read and opens the screen it links to", async () => {
    fake.details.ar1 = approvalDetail("ar1");
    asUser({});
    await app();
    await fireEvent.press(await screen.findByTestId("notification-bell"));
    await fireEvent.press(await screen.findByTestId("notification-n1"));
    await waitFor(() => expect(fake.calls("POST", /notifications\/n1\/read$/)).toHaveLength(1));
    expect(await screen.findByTestId("approval-detail")).toBeTruthy();
  });

  it("marks everything read and clears the badge", async () => {
    await app();
    await fireEvent.press(await screen.findByTestId("notification-bell"));
    await fireEvent.press(await screen.findByTestId("notifications-read-all"));
    await waitFor(() => expect(fake.calls("POST", /read-all$/)).toHaveLength(1));
    expect(await screen.findByText("All notifications marked as read.")).toBeTruthy();
    await waitFor(() => expect(screen.queryByTestId("notifications-read-all")).toBeNull());
    expect(screen.queryByTestId("notification-unread")).toBeNull();
  });

  it("filters to unread", async () => {
    await app();
    await fireEvent.press(await screen.findByTestId("notification-bell"));
    await fireEvent.press(await screen.findByTestId("notifications-unread"));
    await waitFor(() => expect(screen.queryByText("Old news")).toBeNull());
    expect(screen.getByText("Your leave was approved")).toBeTruthy();
  });

  it("re-reads the unread count when the app returns to the foreground", async () => {
    let onChange: ((state: string) => void) | undefined;
    const spy = jest.spyOn(AppState, "addEventListener").mockImplementation(((
      _event: string,
      listener: (state: string) => void,
    ) => {
      onChange = listener;
      return { remove: () => undefined };
    }) as never);
    await app();
    await screen.findByTestId("notification-badge");
    fake.unread = 7;
    await act(async () => {
      onChange?.("background");
      onChange?.("active");
    });
    await waitFor(() => expect(screen.getByTestId("notification-badge")).toHaveTextContent("7"));
    spy.mockReturnValue({ remove: () => undefined } as never);
  });
});

describe("approvals", () => {
  beforeEach(() => {
    asUser({});
    fake.unread = 0;
    fake.inbox = [approvalRow("ar1"), approvalRow("ar2", { title: "Leave request from Chen" })];
    fake.details.ar1 = approvalDetail("ar1");
    fake.details.ar2 = approvalDetail("ar2");
    fake.history = [approvalRow("ar3", { status: "approved" })];
  });

  it("counts the requests waiting on Home and opens the inbox", async () => {
    await app();
    expect(await screen.findByText("2 waiting for you")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("home-approvals-open"));
    expect(await screen.findByTestId("approval-ar1")).toBeTruthy();
    expect(screen.getByTestId("approval-ar2")).toBeTruthy();
  });

  it("is reached from Me as well", async () => {
    await app();
    await fireEvent.press(await screen.findByTestId("section-profile"));
    await fireEvent.press(await screen.findByTestId("open-approvals"));
    expect(await screen.findByTestId("approvals")).toBeTruthy();
  });

  it("approves after a confirmation", async () => {
    await app();
    await go("/approval/ar1");
    expect(await screen.findByTestId("approval-field-employee")).toBeTruthy();
    expect(screen.getByTestId("approval-field-leave_type")).toBeTruthy();
    expect(screen.getByTestId("approval-step-0")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("approval-approve"));
    await fireEvent.changeText(await screen.findByTestId("approval-comment"), "Enjoy");
    await fireEvent.press(screen.getByTestId("approval-confirm-confirm"));
    await waitFor(() => expect(fake.calls("POST", /requests\/ar1\/approve$/)).toHaveLength(1));
    expect(fake.calls("POST", /requests\/ar1\/approve$/)[0]?.body).toEqual({
      comment: "Enjoy",
      level: 1,
    });
    expect(await screen.findByText("Request approved.")).toBeTruthy();
    await waitFor(() => expect(screen.queryByTestId("approval-approve")).toBeNull());
  });

  it("will not reject without a comment", async () => {
    await app();
    await go("/approval/ar1");
    await fireEvent.press(await screen.findByTestId("approval-reject"));
    await fireEvent.press(await screen.findByTestId("approval-confirm-confirm"));
    expect(await screen.findByText("Write a comment for the requester.")).toBeTruthy();
    expect(fake.calls("POST", /reject$/)).toHaveLength(0);
    await fireEvent.changeText(screen.getByTestId("approval-comment"), "Busy week");
    await fireEvent.press(screen.getByTestId("approval-confirm-confirm"));
    await waitFor(() => expect(fake.calls("POST", /requests\/ar1\/reject$/)).toHaveLength(1));
    expect(fake.calls("POST", /reject$/)[0]?.body).toEqual({ comment: "Busy week", level: 1 });
    expect(await screen.findByText("Request rejected.")).toBeTruthy();
  });

  it("shows the server's message when a decision fails", async () => {
    await app();
    await go("/approval/ar1");
    fake.fail.set("POST /api/v1/approvals/requests/ar1/approve", {
      status: 409,
      body: {
        error: { code: "STATE_INVALID", message: "Already decided.", details: [], request_id: "r" },
      },
    });
    await fireEvent.press(await screen.findByTestId("approval-approve"));
    await fireEvent.press(await screen.findByTestId("approval-confirm-confirm"));
    // The dialog closes and the message is shown, so a second press cannot decide unseen.
    expect(await screen.findByTestId("approval-error")).toHaveTextContent("Already decided.");
    expect(screen.queryByTestId("approval-confirm-confirm")).toBeNull();
  });

  it("lets the requester withdraw and lists my requests", async () => {
    fake.details.ar9 = approvalDetail("ar9", {
      can_decide: false,
      can_cancel: true,
      is_requester: true,
    });
    await app();
    await go("/approval/ar9");
    expect(screen.queryByTestId("approval-approve")).toBeNull();
    await fireEvent.press(await screen.findByTestId("approval-withdraw"));
    await fireEvent.press(await screen.findByTestId("approval-confirm-confirm"));
    await waitFor(() => expect(fake.calls("POST", /requests\/ar9\/cancel$/)).toHaveLength(1));
  });

  it("shows Waiting for only while the level is open, not for approvers another one replaced", async () => {
    fake.details.ar5 = approvalDetail("ar5", {
      current_level: 2,
      levels: [
        { order: 1, name: "Team", rule: "role" },
        { order: 2, name: "Head", rule: "department_head" },
      ],
      can_decide: false,
      steps: [
        {
          level: 1,
          approver: { id: "u2", name: "Karim" },
          decision: "approved",
          closed: false,
          comment: "",
          decided_at: "2026-12-14T08:30:00Z",
        },
        {
          level: 1,
          approver: { id: "u3", name: "Rina" },
          decision: null,
          closed: true,
          comment: "",
          decided_at: null,
        },
        {
          level: 2,
          approver: { id: "u4", name: "Sam" },
          decision: null,
          closed: false,
          comment: "",
          decided_at: null,
        },
      ],
    });
    await app();
    await go("/approval/ar5");
    expect(await screen.findByText("Waiting for Sam")).toBeTruthy();
    expect(screen.queryByText("Waiting for Rina")).toBeNull();
    expect(screen.getByTestId("approval-step-0")).toBeTruthy();
    expect(screen.getByTestId("approval-step-1")).toBeTruthy();
    expect(screen.queryByTestId("approval-step-2")).toBeNull();
  });

  it("shows no waiting step once the request has ended", async () => {
    fake.details.ar6 = approvalDetail("ar6", {
      status: "rejected",
      can_decide: false,
      steps: [
        {
          level: 1,
          approver: { id: "u2", name: "Karim" },
          decision: "rejected",
          closed: false,
          comment: "No",
          decided_at: "2026-12-14T08:30:00Z",
        },
        {
          level: 1,
          approver: { id: "u3", name: "Rina" },
          decision: null,
          closed: true,
          comment: "",
          decided_at: null,
        },
      ],
    });
    await app();
    await go("/approval/ar6");
    expect(await screen.findByTestId("approval-step-0")).toBeTruthy();
    expect(screen.queryByTestId("approval-step-1")).toBeNull();
    expect(screen.queryByText(/Waiting for/)).toBeNull();
  });

  it("lists an attachment as a downloadable row", async () => {
    fake.details.ar7 = approvalDetail("ar7", {
      subject: {
        fields: [{ key: "days", label: "Days", value: "2" }],
        attachments: [{ id: "f1", name: "note.pdf", size: 2048 }],
      },
    });
    await app();
    await go("/approval/ar7");
    expect(await screen.findByText("note.pdf")).toBeTruthy();
    expect(screen.getByTestId("attachment-f1")).toBeTruthy();
    // No attachment, no row.
    await go("/approval/ar1");
    await waitFor(() => expect(screen.queryByText("note.pdf")).toBeNull());
    expect(screen.queryByTestId("attachment-f1")).toBeNull();
  });

  it("shows an image attachment inside the app and keeps a Word file that cannot be downloaded closed", async () => {
    const IMG = "00000000-0000-4000-8000-0000000000a1";
    const PDF = "00000000-0000-4000-8000-0000000000a2";
    fake.details.ar8 = approvalDetail("ar8", {
      subject: {
        fields: [{ key: "days", label: "Days", value: "2" }],
        attachments: [
          {
            id: IMG,
            name: "scan.png",
            size: 2048,
            content_type: "image/png",
            previewable: true,
            can_download: true,
          },
          {
            id: PDF,
            name: "secret.docx",
            size: 4096,
            content_type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            previewable: false,
            can_download: false,
          },
        ],
      },
    });
    jest
      .spyOn(Image, "getSize")
      .mockImplementation(((_uri: string, ok: (w: number, h: number) => void) =>
        ok(10, 10)) as never);
    const before = server.override;
    server.override = (r) =>
      r.path.includes(`/files/${IMG}/view`) ? { status: 200, body: "PNG" } : before?.(r);
    await app();
    await go("/approval/ar8");
    expect(await screen.findByText("scan.png")).toBeTruthy();
    expect(screen.getByText(/only in the app/)).toBeTruthy();
    await fireEvent.press(screen.getByTestId(`attachment-${PDF}`));
    expect(screen.queryByTestId("file-viewer")).toBeNull();
    await fireEvent.press(screen.getByTestId(`attachment-${IMG}`));
    expect(await screen.findByTestId("file-viewer-fit")).toBeTruthy();
    expect(screen.getByTestId("file-viewer-share")).toBeTruthy();
    expect(screen.queryByTestId("file-viewer-watermark")).toBeNull();
    await fireEvent.press(screen.getByTestId("file-viewer-close"));
    expect(screen.queryByTestId("file-viewer")).toBeNull();
    expect(server.requests.some((r) => r.path.includes(`/files/${PDF}`))).toBe(false);
  });

  it("shows My requests", async () => {
    await app();
    await go("/approvals");
    await fireEvent.press(await screen.findByTestId("approvals-mine"));
    expect(await screen.findByTestId("approval-ar3")).toBeTruthy();
  });
});

describe("leave", () => {
  beforeEach(() => {
    asUser({
      "leave.application.apply": own,
      "leave.application.view": all,
      "leave.balance.view": all,
    });
    fake.types = [
      leaveType("t1", "Annual", { code: "ANN", allows_half_day: true }),
      leaveType("t2", "Medical", { code: "MED", requires_attachment: true }),
    ];
    fake.balances = [balance(fake.types[0] as never)];
  });

  it("shows balances on Home and who is away today", async () => {
    const today = new Date();
    const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    fake.calendar = [
      {
        application_id: "a7",
        employee: { id: "e7", full_name: "Chen Wei" },
        leave_type: { id: "t1", name: "Annual", color: 0 },
        start_date: iso,
        end_date: iso,
        half_day: true,
        days: "0.50",
        status: "approved",
      },
    ];
    await app();
    expect(await screen.findByTestId("balance-available-ANN")).toHaveTextContent("16 days left");
    expect(await screen.findByText("Chen Wei")).toBeTruthy();
  });

  it("requests leave with a live preview and submits", async () => {
    await app();
    await go("/leave/request");
    await fireEvent.press(await screen.findByTestId("leave-type"));
    await fireEvent.press(await screen.findByTestId("leave-type-picker-option-t1"));
    await fireEvent.press(await screen.findByTestId("leave-calendar-today"));
    expect(await screen.findByTestId("leave-preview-days")).toHaveTextContent(/1 working day/);
    expect(screen.getByTestId("leave-preview-2026")).toHaveTextContent(/15 after/);
    await fireEvent.changeText(screen.getByTestId("leave-reason"), "Family");
    await fireEvent.press(screen.getByTestId("leave-submit"));
    await waitFor(() => expect(fake.calls("POST", /me\/applications$/)).toHaveLength(1));
    const body = fake.calls("POST", /me\/applications$/)[0]?.body as Record<string, unknown>;
    expect(body).toMatchObject({ leave_type_id: "t1", reason: "Family", half_day: false });
    expect(body.start_date).toBe(body.end_date);
    expect(await screen.findByText("Leave requested.")).toBeTruthy();
  });

  it("offers a half day only for a type that allows it", async () => {
    await app();
    await go("/leave/request");
    await fireEvent.press(await screen.findByTestId("leave-type"));
    await fireEvent.press(await screen.findByTestId("leave-type-picker-option-t2"));
    expect(screen.queryByTestId("leave-half")).toBeNull();
    await fireEvent.press(screen.getByTestId("leave-type"));
    await fireEvent.press(await screen.findByTestId("leave-type-picker-option-t1"));
    // The option appears with one day chosen, not before and not for a range.
    expect(screen.queryByTestId("leave-half")).toBeNull();
    await fireEvent.press(await screen.findByTestId(`leave-day-${MONTH}-10`));
    expect(await screen.findByTestId("leave-half")).toBeTruthy();
    await fireEvent.press(screen.getByTestId(`leave-day-${MONTH}-12`));
    await waitFor(() => expect(screen.queryByTestId("leave-half")).toBeNull());
  });

  it('asks "Discard changes?" on back once something was typed, and not before', async () => {
    await app();
    await go("/leave/request");
    await screen.findByTestId("leave-form");
    // Nothing typed yet: Back leaves at once.
    await act(async () => {
      router.back();
    });
    await waitFor(() => expect(screen.queryByTestId("leave-form")).toBeNull());
    await go("/leave/request");
    await fireEvent.changeText(await screen.findByTestId("leave-reason"), "Trip");
    await act(async () => {
      router.back();
    });
    expect(await screen.findByText("Discard changes?")).toBeTruthy();
    expect(screen.getByTestId("leave-form")).toBeTruthy();
    await fireEvent.press(screen.getByText("Keep editing"));
    await waitFor(() => expect(screen.queryByText("Discard changes?")).toBeNull());
    await act(async () => {
      router.back();
    });
    await fireEvent.press(await screen.findByText("Discard"));
    await waitFor(() => expect(screen.queryByTestId("leave-form")).toBeNull());
  });

  it("chooses the days in one calendar: one tap is one day, two taps a range, a third starts over", async () => {
    await app();
    await go("/leave/request");
    await fireEvent.press(await screen.findByTestId("leave-type"));
    await fireEvent.press(await screen.findByTestId("leave-type-picker-option-t1"));
    expect(screen.queryByTestId("leave-start")).toBeNull();
    expect(screen.queryByTestId("leave-end")).toBeNull();
    await fireEvent.press(await screen.findByTestId(`leave-day-${MONTH}-14`));
    expect(await screen.findByTestId("leave-preview-days")).toHaveTextContent(/1 working day/);
    await fireEvent.press(screen.getByTestId(`leave-day-${MONTH}-11`)); // earlier than the first tap
    expect(await screen.findByTestId("leave-preview-days")).toHaveTextContent(
      /11 to 14 .*4 working days/,
    );
    expect(screen.getByTestId(`leave-day-${MONTH}-12`).props.accessibilityState).toMatchObject({
      selected: true,
    });
    await fireEvent.press(screen.getByTestId(`leave-day-${MONTH}-20`)); // a third tap starts over
    expect(await screen.findByTestId("leave-preview-days")).toHaveTextContent(/1 working day/);
    await fireEvent.press(screen.getByTestId(`leave-day-${MONTH}-21`));
    await fireEvent.changeText(screen.getByTestId("leave-reason"), "Trip");
    // The preview for the new days has to come back before the request can be sent.
    await waitFor(() =>
      expect(fake.calls("POST", /applications\/preview/).length).toBeGreaterThan(1),
    );
    await screen.findByTestId("leave-preview-days");
    await fireEvent.press(screen.getByTestId("leave-submit"));
    await waitFor(() => expect(fake.calls("POST", /me\/applications$/)).toHaveLength(1));
    expect(fake.calls("POST", /me\/applications$/)[0]?.body).toMatchObject({
      start_date: `${MONTH}-20`,
      end_date: `${MONTH}-21`,
      half_day: false,
    });
  });

  it("marks days off, holidays and leave I already have, in the label of each day", async () => {
    asUser({ "leave.application.apply": own });
    server.me = {
      ...server.me,
      organization: {
        name: "Example",
        timezone: "UTC",
        language: "en",
        base_currency: "",
        weekly_off_days: ["friday", "saturday"],
      },
    } as never;
    fake.holidays = [{ id: "h1", date: `${MONTH}-17`, name: "Founders Day" }];
    fake.myApplications = [
      application("a1", { start_date: `${MONTH}-22`, end_date: `${MONTH}-23`, status: "approved" }),
      application("a2", { start_date: `${MONTH}-25`, end_date: `${MONTH}-25`, status: "pending" }),
      application("a3", { start_date: `${MONTH}-27`, end_date: `${MONTH}-27`, status: "rejected" }),
    ];
    await app();
    await go("/leave/request");
    const label = (day: number) =>
      screen.getByTestId(`leave-day-${MONTH}-${String(day).padStart(2, "0")}`).props
        .accessibilityLabel as string;
    await screen.findByTestId(`leave-day-${MONTH}-10`);
    await waitFor(() => expect(label(17)).toContain("holiday, Founders Day"));
    await waitFor(() => expect(label(22)).toContain("leave already approved"));
    expect(label(23)).toContain("leave already approved");
    expect(label(25)).toContain("waiting for approval");
    expect(label(27)).not.toContain("leave already");
    const friday = Array.from({ length: 28 }, (_, i) => i + 1).find(
      (d) => new Date(`${MONTH}-${String(d).padStart(2, "0")}T00:00:00`).getDay() === 5,
    );
    expect(label(friday ?? 1)).toContain("weekly day off");
    expect(label(10)).toMatch(/^\w+day, 10 \w+ \d{4}/);
  });

  it("moves between months and says the range across them", async () => {
    await app();
    await go("/leave/request");
    await fireEvent.press(await screen.findByTestId("leave-type"));
    await fireEvent.press(await screen.findByTestId("leave-type-picker-option-t1"));
    await fireEvent.press(await screen.findByTestId(`leave-day-${MONTH}-28`));
    await fireEvent.press(screen.getByTestId("leave-calendar-next"));
    const next = new Date(`${MONTH}-01T00:00:00`);
    next.setMonth(next.getMonth() + 1);
    const key = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}`;
    await fireEvent.press(await screen.findByTestId(`leave-day-${key}-02`));
    expect(await screen.findByTestId("leave-preview-days")).toHaveTextContent(
      /28 \w+ to 2 \w+, 6 working days/,
    );
  });

  it("blocks submitting when the preview reports a problem", async () => {
    fake.problems = [{ field: "days", code: "INSUFFICIENT_BALANCE", message: "x" }];
    await app();
    await go("/leave/request");
    await fireEvent.press(await screen.findByTestId("leave-type"));
    await fireEvent.press(await screen.findByTestId("leave-type-picker-option-t1"));
    await fireEvent.press(await screen.findByTestId("leave-calendar-today"));
    expect(await screen.findByText("Not enough leave left for these dates.")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("leave-submit"));
    expect(await screen.findByTestId("leave-submit-missing")).toBeTruthy();
    expect(fake.calls("POST", /leave\/applications$/)).toHaveLength(0);
  });

  it("lists my applications and cancels one after a confirmation", async () => {
    fake.myApplications = [application("a1")];
    await app();
    await go("/leave");
    await fireEvent.press(await screen.findByTestId("application-a1"));
    await fireEvent.press(await screen.findByTestId("application-cancel"));
    await fireEvent.press(await screen.findByTestId("application-confirm-confirm"));
    await waitFor(() =>
      expect(fake.calls("POST", /me\/applications\/a1\/cancel$/)).toHaveLength(1),
    );
    expect(await screen.findByText("Leave cancelled.")).toBeTruthy();
    await waitFor(() => expect(screen.queryByTestId("application-cancel")).toBeNull());
  });

  it("offers Apply again on a rejected application and sends it as a resubmission", async () => {
    fake.myApplications = [
      application("a1", { status: "rejected", can_cancel: false, can_resubmit: true }),
    ];
    await app();
    await go("/leave/application/a1");
    await fireEvent.press(await screen.findByTestId("application-again"));
    expect(await screen.findByTestId("leave-again-note")).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId("leave-reason").props.value).toBe("Family trip"));
    expect(await screen.findByTestId("leave-preview-days")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("leave-submit"));
    await waitFor(() =>
      expect(fake.calls("POST", /me\/applications\/a1\/resubmit$/)).toHaveLength(1),
    );
    expect(fake.calls("POST", /resubmit$/)[0]?.body).toMatchObject({
      leave_type_id: "t1",
      start_date: "2026-12-21",
      end_date: "2026-12-22",
      reason: "Family trip",
    });
    expect(fake.calls("POST", /me\/applications$/)).toHaveLength(0);
    expect(await screen.findByText("Leave requested.")).toBeTruthy();
  });

  it("does not offer Apply again once it was used, or on other people's applications", async () => {
    fake.myApplications = [
      application("a1", { status: "rejected", can_cancel: false, can_resubmit: false }),
    ];
    await app();
    await go("/leave/application/a1");
    expect(await screen.findByTestId("application")).toBeTruthy();
    expect(screen.queryByTestId("application-again")).toBeNull();
    await go("/leave/request?again=a1");
    expect(await screen.findByTestId("leave-again-unavailable")).toBeTruthy();
    expect(screen.queryByTestId("leave-submit")).toBeNull();
  });

  it("opens an application whose reason and documents the server leaves out", async () => {
    fake.myApplications = [application("a1", { reason: "", attachments: [] })];
    await app();
    await go("/leave/application/a1");
    expect(await screen.findByTestId("application")).toBeTruthy();
    expect(screen.getByTestId("application-days")).toBeTruthy();
    expect(screen.queryByText("Reason")).toBeNull();
  });

  it("shows the team calendar by day and the team's requests", async () => {
    const start = new Date();
    const iso = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, "0")}-${String(start.getDate()).padStart(2, "0")}`;
    fake.calendar = [
      {
        application_id: "a7",
        employee: { id: "e7", full_name: "Chen Wei" },
        leave_type: { id: "t1", name: "Annual", color: 0 },
        start_date: iso,
        end_date: iso,
        half_day: false,
        days: "1.00",
        status: "pending",
      },
    ];
    fake.applications = [
      application("a8", { employee: { id: "e8", full_name: "Dara Khan" }, status: "pending" }),
      application("a9", { employee: { id: "e9", full_name: "Eli Park" }, status: "approved" }),
    ];
    await app();
    await go("/leave");
    await fireEvent.press(await screen.findByTestId("leave-tab-calendar"));
    expect(await screen.findByTestId("calendar-a7")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("leave-tab-team"));
    expect(await screen.findByTestId("team-application-a8")).toBeTruthy();
    expect(screen.queryByTestId("team-application-a9")).toBeNull();
  });
});

describe("HR", () => {
  beforeEach(() => {
    asUser({
      "leave.type.manage": all,
      "leave.balance.view": all,
      "leave.balance.adjust": all,
      "leave.report.view": all,
      "people.employee.view": all,
    });
    fake.types = [leaveType("t1", "Annual", { code: "ANN" })];
    fake.balances = [balance(fake.types[0] as never)];
  });

  it("creates, edits and deletes a leave type", async () => {
    await app();
    await go("/leave/types");
    expect(await screen.findByTestId("leave-type-ANN")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("add-leave-type"));
    await fireEvent.changeText(await screen.findByTestId("leave-type-name"), "Study");
    await fireEvent.changeText(screen.getByTestId("leave-type-code"), "STU");
    await fireEvent.changeText(screen.getByTestId("leave-type-annual"), "5");
    await fireEvent(screen.getByTestId("leave-type-half"), "valueChange", true);
    await fireEvent.press(screen.getByTestId("leave-type-color-3"));
    await fireEvent.press(screen.getByTestId("leave-type-save"));
    await waitFor(() => expect(fake.calls("POST", /leave\/types$/)).toHaveLength(1));
    expect(fake.calls("POST", /leave\/types$/)[0]?.body).toMatchObject({
      name: "Study",
      code: "STU",
      annual_days: "5",
      allows_half_day: true,
      color: 3,
    });
    expect(await screen.findByText("Leave type saved.")).toBeTruthy();
    const created = await screen.findByTestId("leave-type-STU");
    await fireEvent.press(created);
    await fireEvent.changeText(await screen.findByTestId("leave-type-name"), "Study leave");
    await fireEvent.press(screen.getByTestId("leave-type-save"));
    await waitFor(() => expect(fake.calls("PATCH", /leave\/types\/t\d+$/)).toHaveLength(1));
    await fireEvent.press(await screen.findByTestId("leave-type-STU"));
    await fireEvent.press(await screen.findByTestId("leave-type-delete"));
    await fireEvent.press(await screen.findByTestId("leave-type-confirm-confirm"));
    await waitFor(() => expect(fake.calls("DELETE", /leave\/types\/t\d+$/)).toHaveLength(1));
  });

  it("shows the server's message when a type cannot be deleted", async () => {
    await app();
    await go("/leave/type/t1");
    fake.fail.set("DELETE /api/v1/leave/types/t1", {
      status: 409,
      body: {
        error: {
          code: "DEPENDENCY_VIOLATION",
          message: "This type is in use.",
          details: [],
          request_id: "r",
        },
      },
    });
    await fireEvent.press(await screen.findByTestId("leave-type-delete"));
    await fireEvent.press(await screen.findByTestId("leave-type-confirm-confirm"));
    expect(await screen.findByTestId("leave-type-confirm-error")).toHaveTextContent(
      "This type is in use.",
    );
  });

  it("adds a holiday", async () => {
    await app();
    await go("/leave/holidays");
    await fireEvent.press(await screen.findByTestId("add-holiday"));
    await fireEvent.press(await screen.findByTestId("holiday-date"));
    await fireEvent.press(await screen.findByTestId("holiday-date-today"));
    await fireEvent.changeText(screen.getByTestId("holiday-name"), "Founders Day");
    await fireEvent.press(screen.getByTestId("holiday-dialog-confirm"));
    await waitFor(() => expect(fake.calls("POST", /leave\/holidays$/)).toHaveLength(1));
    expect(fake.calls("POST", /leave\/holidays$/)[0]?.body).toMatchObject({ name: "Founders Day" });
    expect(await screen.findByText("Holiday saved.")).toBeTruthy();
  });

  it("adjusts a balance from the employee profile, with a reason", async () => {
    server.employeeDetails.e5 = {
      id: "e5",
      employee_code: "E00005",
      first_name: "Ben",
      last_name: "Okoye",
      full_name: "Ben Okoye",
      job_title: "Clerk",
      work_email: "",
      work_phone: "",
      department: null,
      branch: null,
      manager: null,
      dotted_line_manager: null,
      status: "active",
      joined_on: "2024-01-01",
      left_on: null,
      reports_count: 0,
    };
    fake.ledger = [
      {
        id: "l1",
        leave_type: { id: "t1", name: "Annual" },
        year: 2026,
        delta: "18.00",
        reason: "entitlement",
        ref: "",
        note: "",
        created_at: "2026-01-01T00:00:00Z",
      },
    ];
    await app();
    await go("/employee/e5");
    await fireEvent.press(await screen.findByTestId("tab-leave"));
    expect(await screen.findByText(/Yearly entitlement/)).toBeTruthy();
    await fireEvent.press(await screen.findByTestId("leave-adjust"));
    await fireEvent.press(await screen.findByTestId("adjust-dialog-confirm"));
    expect(await screen.findByText("Write why the balance changes.")).toBeTruthy();
    expect(fake.calls("POST", /adjustments$/)).toHaveLength(0);
    await fireEvent.press(screen.getByTestId("adjust-type"));
    await fireEvent.press(await screen.findByTestId("adjust-type-picker-option-t1"));
    await fireEvent.changeText(screen.getByTestId("adjust-days"), "-1.5");
    await fireEvent.changeText(screen.getByTestId("adjust-note"), "Correction");
    await fireEvent.press(screen.getByTestId("adjust-dialog-confirm"));
    await waitFor(() => expect(fake.calls("POST", /employees\/e5\/adjustments$/)).toHaveLength(1));
    expect(fake.calls("POST", /adjustments$/)[0]?.body).toEqual({
      leave_type_id: "t1",
      year: new Date().getFullYear(),
      days: "-1.5",
      note: "Correction",
    });
  });

  it("shows the report and shares the CSV", async () => {
    fake.report = {
      from: "2026-01-01",
      to: "2026-12-14",
      status: "approved",
      total_days: "7.50",
      rows: [
        {
          department: { id: "d1", name: "Sales" },
          leave_type: { id: "t1", name: "Annual", color: 0 },
          days: "7.50",
          applications: 3,
        },
      ],
    };
    fake.csv = "Department,Leave type,Days,Applications\r\nSales,Annual,7.5,3\r\n";
    const share = jest
      .spyOn(Share, "share")
      .mockResolvedValue({ action: "sharedAction", activityType: undefined });
    await app();
    await go("/leave/report");
    expect(await screen.findByText(/Sales · Annual/)).toBeTruthy();
    await fireEvent.press(screen.getByTestId("report-share"));
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    expect(share.mock.calls[0]?.[0]?.message).toContain("Sales,Annual,7.5,3");
    share.mockRestore();
  });
});

describe("workflow settings", () => {
  beforeEach(() => {
    asUser({ "approvals.workflow.manage": all });
    admin.roles = [
      {
        id: "r-hr",
        name: "HR",
        description: "",
        is_system: false,
        is_active: true,
        grants: [],
        active_holders: 1,
      },
    ];
  });

  it("is offered under Administration, and edits the levels", async () => {
    await app();
    await fireEvent.press(await screen.findByTestId("section-profile"));
    await fireEvent.press(await screen.findByTestId("admin-workflows"));
    await fireEvent.press(await screen.findByTestId("workflow-leave.application"));
    await fireEvent.press(await screen.findByTestId("workflow-add-level"));
    await fireEvent.press(await screen.findByTestId("workflow-rule-2"));
    await fireEvent.press(await screen.findByTestId("workflow-rule-picker-option-role"));
    await fireEvent.press(await screen.findByTestId("workflow-role-2"));
    await fireEvent.press(await screen.findByTestId("workflow-role-picker-option-r-hr"));
    await fireEvent.changeText(screen.getByTestId("workflow-level-name-2"), "HR review");
    await fireEvent.press(screen.getByTestId("workflow-save"));
    await waitFor(() =>
      expect(fake.calls("PUT", /workflows\/leave\.application$/)).toHaveLength(1),
    );
    expect(fake.calls("PUT", /workflows/)[0]?.body).toEqual({
      name: "Leave approval",
      is_active: true,
      notice_only_role_ids: [],
      levels: [
        {
          approver_rule: "line_manager",
          rule_param: "",
          name: "Line manager",
          when_unavailable: "pass_up",
        },
        {
          approver_rule: "role",
          rule_param: "r-hr",
          name: "HR review",
          when_unavailable: "pass_up",
        },
      ],
    });
    expect(await screen.findByText("Workflow saved.")).toBeTruthy();
  });

  it("chooses what happens when the approver is away and saves it", async () => {
    await app();
    await go("/admin/workflow/leave.application");
    expect(await screen.findByTestId("workflow-when-1")).toHaveTextContent(
      "Pass to their manager (chain of command)",
    );
    await fireEvent.press(screen.getByTestId("workflow-when-1"));
    await fireEvent.press(await screen.findByTestId("workflow-when-picker-option-wait"));
    expect(screen.getByTestId("workflow-when-1")).toHaveTextContent("Wait");
    await fireEvent.press(screen.getByTestId("workflow-save"));
    await waitFor(() =>
      expect(fake.calls("PUT", /workflows\/leave\.application$/)).toHaveLength(1),
    );
    expect(
      (fake.calls("PUT", /workflows/)[0]?.body as { levels: { when_unavailable: string }[] })
        .levels[0]?.when_unavailable,
    ).toBe("wait");
  });

  it("moves a level up and down", async () => {
    await app();
    await go("/admin/workflow/leave.application");
    await fireEvent.press(await screen.findByTestId("workflow-add-level"));
    await fireEvent.press(await screen.findByTestId("workflow-rule-2"));
    await fireEvent.press(await screen.findByTestId("workflow-rule-picker-option-department_head"));
    expect(screen.getByTestId("workflow-up-1").props.accessibilityState?.disabled).toBe(true);
    expect(screen.getByTestId("workflow-down-2").props.accessibilityState?.disabled).toBe(true);
    await fireEvent.press(screen.getByTestId("workflow-up-2"));
    await fireEvent.press(screen.getByTestId("workflow-save"));
    await waitFor(() =>
      expect(fake.calls("PUT", /workflows\/leave\.application$/)).toHaveLength(1),
    );
    expect(
      (
        fake.calls("PUT", /workflows/)[0]?.body as { levels: { approver_rule: string }[] }
      ).levels.map((l) => l.approver_rule),
    ).toEqual(["department_head", "line_manager"]);
  });

  it("does not offer the Administrator access level or yourself as an approver", async () => {
    admin.roles = [
      ...admin.roles,
      {
        id: "r-admin",
        name: "Administrator",
        description: "",
        is_system: true,
        is_active: true,
        grants: [],
        active_holders: 1,
      },
    ];
    fake.users = [
      { id: "u1", email: "ana@example.invalid", display_name: "Ana" },
      { id: "u2", email: "ben@example.invalid", display_name: "Ben" },
    ];
    await app();
    await go("/admin/workflow/leave.application");
    await fireEvent.press(await screen.findByTestId("workflow-add-level"));
    await fireEvent.press(await screen.findByTestId("workflow-rule-2"));
    await fireEvent.press(await screen.findByTestId("workflow-rule-picker-option-role"));
    await fireEvent.press(await screen.findByTestId("workflow-role-2"));
    expect(await screen.findByTestId("workflow-role-picker-option-r-hr")).toBeTruthy();
    expect(screen.queryByTestId("workflow-role-picker-option-r-admin")).toBeNull();
    await fireEvent.press(screen.getByTestId("workflow-role-picker-option-r-hr"));
    await fireEvent.press(screen.getByTestId("workflow-rule-2"));
    await fireEvent.press(await screen.findByTestId("workflow-rule-picker-option-user"));
    await fireEvent.press(await screen.findByTestId("workflow-user-2"));
    await fireEvent.changeText(await screen.findByTestId("workflow-user-2-picker-search"), "n");
    expect(await screen.findByTestId("workflow-user-2-picker-option-u2")).toBeTruthy();
    expect(screen.queryByTestId("workflow-user-2-picker-option-u1")).toBeNull();
  });

  it("shows why a named approver was refused", async () => {
    fake.fail.set("PUT /api/v1/approvals/workflows/leave.application", {
      status: 400,
      body: {
        error: {
          code: "VALIDATION_ERROR",
          message: "One or more fields are invalid.",
          details: [
            {
              field: "levels[0].rule_param",
              code: "NOT_AN_APPROVER",
              message: "This access level does not include approving this kind of request.",
            },
          ],
          request_id: "r",
        },
      },
    });
    await app();
    await go("/admin/workflow/leave.application");
    await fireEvent.press(await screen.findByTestId("workflow-rule-1"));
    await fireEvent.press(await screen.findByTestId("workflow-rule-picker-option-role"));
    await fireEvent.press(await screen.findByTestId("workflow-role-1"));
    await fireEvent.press(await screen.findByTestId("workflow-role-picker-option-r-hr"));
    await fireEvent.press(screen.getByTestId("workflow-save"));
    expect(
      await screen.findByText("This access level does not include approving this kind of request."),
    ).toBeTruthy();
  });

  it("is not offered without the permission", async () => {
    asUser({});
    await app();
    await fireEvent.press(await screen.findByTestId("section-profile"));
    expect(screen.queryByTestId("admin-workflows")).toBeNull();
  });

  it("removes a level but keeps at least one", async () => {
    await app();
    await go("/admin/workflow/leave.application");
    expect(await screen.findByTestId("workflow-level-1")).toBeTruthy();
    expect(screen.queryByTestId("workflow-remove-1")).toBeNull();
    await fireEvent.press(screen.getByTestId("workflow-add-level"));
    await fireEvent.press(await screen.findByTestId("workflow-remove-2"));
    expect(screen.queryByTestId("workflow-level-2")).toBeNull();
  });
});

// --- PO decision 2026-12-14: superiors, escalation and leave notices ------------------------------

describe("superiors and notices", () => {
  it("has the tabs Assigned to me, My team's requests and My requests", async () => {
    asUser({});
    fake.team = [
      approvalRow("ar7", {
        title: "Leave request from Dina",
        requester: { id: "e7", name: "Dina Das" },
      }),
    ];
    await app();
    await go("/approvals");
    expect(await screen.findByTestId("approvals-inbox")).toBeTruthy();
    expect(screen.getByTestId("approvals-mine")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("approvals-team"));
    expect(await screen.findByTestId("approval-ar7")).toBeTruthy();
    expect(screen.getByText(/For Dina Das/)).toBeTruthy();
    expect(fake.calls("GET", /approvals\/inbox\?.*scope=team/).length).toBeGreaterThan(0);
  });

  it("says so when nobody in the team has an open request", async () => {
    asUser({});
    await app();
    await go("/approvals");
    await fireEvent.press(await screen.findByTestId("approvals-team"));
    expect(await screen.findByText("No open requests from your team.")).toBeTruthy();
  });

  it("names whose superior I am before I decide", async () => {
    asUser({});
    fake.details.ar8 = approvalDetail("ar8", {
      decide_as: "superior",
      requester: { id: "e7", name: "Dina Das" },
    });
    await app();
    await go("/approval/ar8");
    expect(await screen.findByTestId("approval-superior-note")).toHaveTextContent(
      "You are not the assigned approver. You may decide this as Dina Das's superior.",
    );
    await fireEvent.press(screen.getByTestId("approval-approve"));
    expect(await screen.findByText(/You are deciding as Dina Das's superior\./)).toBeTruthy();
    await fireEvent.press(screen.getByTestId("approval-confirm-confirm"));
    await waitFor(() => expect(fake.calls("POST", /requests\/ar8\/approve$/)).toHaveLength(1));
    expect(fake.calls("POST", /requests\/ar8\/approve$/)[0]?.body).toEqual({
      comment: "",
      level: 1,
    });
  });

  it("does not mention superiors to the assigned approver", async () => {
    asUser({});
    fake.details.ar1 = approvalDetail("ar1");
    await app();
    await go("/approval/ar1");
    await fireEvent.press(await screen.findByTestId("approval-approve"));
    expect(screen.queryByText(/deciding as/)).toBeNull();
    expect(screen.queryByTestId("approval-superior-note")).toBeNull();
  });

  it("shows the escalation, a decision as a superior and a leave notice in the history", async () => {
    asUser({});
    const base = {
      level: 1,
      closed: false,
      comment: "",
      decided_at: "2026-12-14T08:30:00Z",
    };
    fake.details.ar9 = approvalDetail("ar9", {
      status: "approved",
      can_decide: false,
      decide_as: null,
      requester: { id: "e7", name: "Dina Das" },
      steps: [
        {
          ...base,
          approver: { id: "u2", name: "Alice Roy" },
          decided_as: "approver",
          escalated_from: { id: "e3", name: "Carol Khan" },
          escalation_reason: "no_account",
          decision: null,
          closed: true,
          decided_at: null,
        },
        {
          ...base,
          approver: { id: "u3", name: "Zara Ahmed" },
          decided_as: "superior",
          escalated_from: null,
          escalation_reason: "",
          decision: "approved",
        },
      ],
    });
    fake.details.ar10 = approvalDetail("ar10", {
      status: "approved",
      is_notice: true,
      can_decide: false,
      decide_as: null,
      steps: [
        {
          ...base,
          approver: null,
          decided_as: "notice",
          escalated_from: null,
          escalation_reason: "",
          decision: "approved",
        },
      ],
    });
    await app();
    await go("/approval/ar9");
    expect(await screen.findByText("Zara Ahmed (superior of Dina Das)")).toBeTruthy();
    await go("/approval/ar10");
    expect(await screen.findByTestId("approval-notice-step")).toHaveTextContent(
      "Recorded as a leave notice. Nobody was asked.",
    );
  });

  it("shows the escalation of a waiting step", async () => {
    asUser({});
    fake.details.ar11 = approvalDetail("ar11", {
      steps: [
        {
          level: 1,
          approver: { id: "u2", name: "Alice Roy" },
          decided_as: "approver",
          escalated_from: { id: "e3", name: "Carol Khan" },
          escalation_reason: "no_account",
          decision: null,
          closed: false,
          comment: "",
          decided_at: null,
        },
      ],
    });
    await app();
    await go("/approval/ar11");
    expect(
      await screen.findByText("Sent to Alice Roy because Carol Khan has no account"),
    ).toBeTruthy();
  });

  it("words the escalation by its reason", async () => {
    asUser({});
    const step = (reason: string, id: string) => ({
      level: 1,
      approver: { id, name: "Alice Roy" },
      decided_as: "approver",
      escalated_from: { id: "e3", name: "Carol Khan" },
      escalation_reason: reason,
      decision: null,
      closed: false,
      comment: "",
      decided_at: null,
    });
    fake.details.ar12 = approvalDetail("ar12", {
      steps: [step("inactive_employee", "u2"), step("decided_earlier", "u4")],
    });
    await app();
    await go("/approval/ar12");
    expect(
      await screen.findByText("Sent to Alice Roy because Carol Khan is no longer active"),
    ).toBeTruthy();
    expect(
      screen.getByText("Sent to Alice Roy because Carol Khan already decided an earlier level"),
    ).toBeTruthy();
  });

  it("words an escalation because of leave", async () => {
    asUser({});
    fake.details.ar13 = approvalDetail("ar13", {
      steps: [
        {
          level: 1,
          approver: { id: "u2", name: "Alice Roy" },
          decided_as: "approver",
          escalated_from: { id: "e3", name: "Carol Khan" },
          escalation_reason: "on_leave",
          decision: null,
          closed: false,
          comment: "",
          decided_at: null,
        },
      ],
    });
    await app();
    await go("/approval/ar13");
    expect(
      await screen.findByText("Sent to Alice Roy because Carol Khan is on leave"),
    ).toBeTruthy();
  });

  it("tells a superior on the team tab that they can act and are not notified", async () => {
    asUser({});
    await app();
    await go("/approvals");
    await fireEvent.press(await screen.findByTestId("approvals-team"));
    expect(await screen.findByTestId("approvals-team-hint")).toHaveTextContent(
      "You can act on requests of anyone below you. You are not notified about them.",
    );
  });

  describe("leave notice", () => {
    async function fillRequest() {
      await app();
      await go("/leave/request");
      await fireEvent.press(await screen.findByTestId("leave-type"));
      await fireEvent.press(await screen.findByTestId("leave-type-picker-option-t1"));
      await fireEvent.press(await screen.findByTestId("leave-calendar-today"));
      expect(await screen.findByTestId("leave-preview-days")).toBeTruthy();
    }

    it("says no approval is needed and records the leave", async () => {
      asUser({ "leave.application.apply": own });
      fake.noticeOnly = true;
      await fillRequest();
      expect(await screen.findByTestId("leave-notice-note")).toHaveTextContent(
        "Your leave is recorded and your team is informed; no approval is needed.",
      );
      expect(screen.getByTestId("leave-submit")).toHaveTextContent("Record leave");
      await fireEvent.press(screen.getByTestId("leave-submit"));
      await waitFor(() => expect(fake.calls("POST", /me\/applications$/)).toHaveLength(1));
      expect(await screen.findByText("Leave recorded and your team informed.")).toBeTruthy();
    });

    it("does not say it for someone who asks", async () => {
      asUser({ "leave.application.apply": own });
      await fillRequest();
      expect(screen.queryByTestId("leave-notice-note")).toBeNull();
      expect(screen.getByTestId("leave-submit")).toHaveTextContent("Submit request");
    });

    it("calls such leave a Leave notice instead of Approved", async () => {
      asUser({ "leave.application.apply": own });
      fake.myApplications = [application("a7", { status: "approved", is_notice: true })];
      await app();
      await go("/leave");
      expect(await screen.findByText("Leave notice")).toBeTruthy();
      expect(screen.queryByText("Approved")).toBeNull();
    });
  });

  describe("workflow notice roles", () => {
    it("adds and removes the access levels that give notice, never Administrator", async () => {
      asUser({ "approvals.workflow.manage": all });
      admin.roles = [
        { id: "r-admin", name: "Administrator", is_system: true, is_active: true, grants: [] },
        { id: "r-mgmt", name: "Management", is_system: false, is_active: true, grants: [] },
        { id: "r-hr", name: "HR", is_system: false, is_active: true, grants: [] },
      ];
      await app();
      await go("/admin/workflow/leave.application");
      await fireEvent.press(await screen.findByTestId("workflow-notice-add"));
      expect(await screen.findByTestId("workflow-notice-picker-option-r-mgmt")).toBeTruthy();
      expect(screen.queryByTestId("workflow-notice-picker-option-r-admin")).toBeNull();
      await fireEvent.press(screen.getByTestId("workflow-notice-picker-option-r-mgmt"));
      await fireEvent.press(screen.getByTestId("workflow-notice-add"));
      await fireEvent.press(await screen.findByTestId("workflow-notice-picker-option-r-hr"));
      await fireEvent.press(screen.getByTestId("workflow-notice-remove-HR"));
      await fireEvent.press(screen.getByTestId("workflow-save"));
      await waitFor(() =>
        expect(fake.calls("PUT", /workflows\/leave\.application$/)).toHaveLength(1),
      );
      expect(fake.calls("PUT", /workflows/)[0]?.body).toMatchObject({
        notice_only_role_ids: ["r-mgmt"],
      });
    });
  });
});

// --- Attachments on Android (PO decision 2026-12-14 17:42) ----------------------------------------

describe("attachments", () => {
  const PICKED = {
    canceled: false,
    assets: [
      {
        name: "certificate.pdf",
        uri: "file:///cache/DocumentPicker/certificate.pdf",
        size: 2048,
        mimeType: "application/pdf",
        lastModified: 0,
      },
    ],
  };
  const appended: [string, unknown][] = [];
  let appendSpy: { mockRestore: () => void } | null = null;
  afterEach(() => appendSpy?.mockRestore());
  const pick = DocumentPicker.getDocumentAsync as unknown as jest.Mock<() => Promise<unknown>>;

  beforeEach(() => {
    asUser({ "leave.application.apply": own });
    fake.types = [
      leaveType("t1", "Annual", { code: "ANN", allows_half_day: true }),
      leaveType("t2", "Medical", { code: "MED", requires_attachment: true }),
    ];
    mockWritten.length = 0;
    appended.length = 0;
    const original = FormData.prototype.append;
    appendSpy = jest.spyOn(FormData.prototype, "append").mockImplementation(function (
      this: FormData,
      ...args: unknown[]
    ) {
      appended.push([String(args[0]), args[1]]);
      return (original as (...a: unknown[]) => void).apply(this, args);
    });
    pick.mockReset();
    (Sharing.shareAsync as unknown as jest.Mock).mockClear();
  });

  async function fillMedicalRequest() {
    await app();
    await go("/leave/request");
    await fireEvent.press(await screen.findByTestId("leave-type"));
    await fireEvent.press(await screen.findByTestId("leave-type-picker-option-t2"));
    await fireEvent.press(await screen.findByTestId("leave-calendar-today"));
    expect(await screen.findByTestId("leave-preview-days")).toBeTruthy();
  }

  it("needs a file for a type that requires one, uploads it and sends its ID", async () => {
    pick.mockResolvedValue(PICKED);
    await fillMedicalRequest();
    expect(screen.queryByText(/Attachments can be added on the web/)).toBeNull();
    expect(screen.getByText("Attachment (required)")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("leave-submit"));
    expect(await screen.findByTestId("leave-submit-missing")).toHaveTextContent(
      "Choose a file first.",
    );
    await fireEvent.press(screen.getByTestId("leave-attachment-choose"));
    expect(await screen.findByTestId("leave-attachment-name")).toHaveTextContent("certificate.pdf");
    expect(screen.getByTestId("leave-attachment-size")).toHaveTextContent("2 KB");
    const upload = fake.calls("POST", /\/files$/);
    expect(upload).toHaveLength(1);
    // The part is a React Native file descriptor; the native layer streams the file.
    expect(appended.find(([name]) => name === "file")?.[1]).toEqual({
      uri: "file:///cache/DocumentPicker/certificate.pdf",
      name: "certificate.pdf",
      type: "application/pdf",
    });
    expect(appended.find(([name]) => name === "purpose")?.[1]).toBe("leave.attachment");
    expect(upload[0]?.headers.authorization).toMatch(/^Bearer /);
    await fireEvent.press(screen.getByTestId("leave-submit"));
    await waitFor(() => expect(fake.calls("POST", /me\/applications$/)).toHaveLength(1));
    expect(fake.calls("POST", /me\/applications$/)[0]?.body).toMatchObject({
      leave_type_id: "t2",
      attachment_file_id: Object.keys(fake.files)[0],
    });
  });

  it("takes the size limit from the server, in the hint and before uploading", async () => {
    server.me = { ...server.me, files_max_bytes: 50 * 1024 * 1024 };
    pick.mockResolvedValue({
      ...PICKED,
      assets: [{ ...PICKED.assets[0], size: 51 * 1024 * 1024 }],
    });
    await fillMedicalRequest();
    expect(screen.getByText(/video or audio file, up to 50 MB\./)).toBeTruthy();
    await fireEvent.press(screen.getByTestId("leave-attachment-choose"));
    expect(await screen.findByTestId("leave-attachment-error")).toHaveTextContent(
      "This file is larger than 50 MB. Choose a smaller one.",
    );
    expect(fake.calls("POST", /\/files$/)).toHaveLength(0);
  });

  it("removes the chosen file, which makes the form incomplete again", async () => {
    pick.mockResolvedValue(PICKED);
    await fillMedicalRequest();
    await fireEvent.press(screen.getByTestId("leave-attachment-choose"));
    await fireEvent.press(await screen.findByTestId("leave-attachment-remove"));
    expect(screen.queryByTestId("leave-attachment-name")).toBeNull();
    await fireEvent.press(screen.getByTestId("leave-submit"));
    expect(await screen.findByTestId("leave-submit-missing")).toHaveTextContent(
      "Choose a file first.",
    );
  });

  it("leaves the form alone when the person backs out of the chooser", async () => {
    pick.mockResolvedValue({ canceled: true, assets: null });
    await fillMedicalRequest();
    await fireEvent.press(screen.getByTestId("leave-attachment-choose"));
    await waitFor(() => expect(pick).toHaveBeenCalledTimes(1));
    expect(fake.calls("POST", /\/files$/)).toHaveLength(0);
    expect(screen.queryByTestId("leave-attachment-name")).toBeNull();
  });

  it("shows the server's message on the field when the upload is refused", async () => {
    pick.mockResolvedValue(PICKED);
    fake.fail.set("POST /api/v1/files", {
      status: 400,
      body: {
        error: {
          code: "VALIDATION_ERROR",
          message: "Invalid",
          details: [
            { field: "file", code: "TYPE_NOT_ALLOWED", message: "This file type is not allowed." },
          ],
          request_id: "r",
        },
      },
    });
    await fillMedicalRequest();
    await fireEvent.press(screen.getByTestId("leave-attachment-choose"));
    expect(await screen.findByTestId("leave-attachment-error")).toHaveTextContent(
      "This file type is not allowed.",
    );
    expect(screen.queryByTestId("leave-attachment-name")).toBeNull();
  });

  it("offers an optional attachment for a type that does not require one", async () => {
    await app();
    await go("/leave/request");
    await fireEvent.press(await screen.findByTestId("leave-type"));
    await fireEvent.press(await screen.findByTestId("leave-type-picker-option-t1"));
    expect(screen.getByText("Attachment (optional)")).toBeTruthy();
  });

  it("downloads an attachment with the session token and opens the share sheet", async () => {
    fake.files["0194c4a2-8b1e-7f00-8a3c-000000000009"] = {
      name: "certificate.pdf",
      size: 2048,
      content: "file-bytes",
    };
    fake.myApplications = [
      application("a1", {
        attachments: [
          { id: "0194c4a2-8b1e-7f00-8a3c-000000000009", name: "certificate.pdf", size: 2048 },
        ],
      }),
    ];
    await app();
    await go("/leave/application/a1");
    await fireEvent.press(
      await screen.findByTestId("attachment-0194c4a2-8b1e-7f00-8a3c-000000000009"),
    );
    await waitFor(() => expect(Sharing.shareAsync).toHaveBeenCalledTimes(1));
    const get = fake.calls("GET", /\/files\/0194c4a2-8b1e-7f00-8a3c-000000000009$/);
    expect(get).toHaveLength(1);
    expect(get[0]?.headers.authorization).toMatch(/^Bearer /);
    expect(mockWritten).toHaveLength(1);
    expect(mockWritten[0]?.uri).toBe(
      "file:///cache/attachments/0194c4a2-8b1e-7f00-8a3c-000000000009/certificate.pdf",
    );
    expect(mockWritten[0]?.bytes).toBeGreaterThan(0);
    expect((Sharing.shareAsync as unknown as jest.Mock).mock.calls[0]).toEqual([
      "file:///cache/attachments/0194c4a2-8b1e-7f00-8a3c-000000000009/certificate.pdf",
      { mimeType: "application/pdf", dialogTitle: "certificate.pdf" },
    ]);
  });

  it("opens an attachment from the approval, without any hint about the web", async () => {
    asUser({});
    fake.files["0194c4a2-8b1e-7f00-8a3c-000000000007"] = {
      name: "scan.png",
      size: 100,
      content: "png-bytes",
    };
    fake.details.ar5 = approvalDetail("ar5", {
      subject: {
        fields: [{ key: "employee", label: "Employee", value: "Ben Okoye" }],
        attachments: [{ id: "0194c4a2-8b1e-7f00-8a3c-000000000007", name: "scan.png", size: 100 }],
      },
    });
    await app();
    await go("/approval/ar5");
    expect(screen.queryByText(/on the web/)).toBeNull();
    await fireEvent.press(
      await screen.findByTestId("attachment-0194c4a2-8b1e-7f00-8a3c-000000000007"),
    );
    await waitFor(() => expect(Sharing.shareAsync).toHaveBeenCalledTimes(1));
    expect(mockWritten[0]?.uri).toBe(
      "file:///cache/attachments/0194c4a2-8b1e-7f00-8a3c-000000000007/scan.png",
    );
  });

  it("says so when the file cannot be downloaded", async () => {
    fake.myApplications = [
      application("a1", { attachments: [{ id: "gone", name: "lost.pdf", size: 10 }] }),
    ];
    await app();
    await go("/leave/application/a1");
    await fireEvent.press(await screen.findByTestId("attachment-gone"));
    expect(await screen.findByTestId("attachment-gone-error")).toHaveTextContent(
      "The file could not be downloaded or opened.",
    );
    expect(Sharing.shareAsync).not.toHaveBeenCalled();
  });
});

describe("print / PDF", () => {
  it("opens my leave application as a PDF in the viewer", async () => {
    asUser({ "leave.application.apply": own });
    fake.types = [leaveType("t1", "Annual", { code: "ANN", allows_half_day: true })];
    fake.myApplications = [application("a1")];
    await app();
    await go("/leave/application/a1");
    await fireEvent.press(await screen.findByTestId("application-print"));
    expect(await screen.findByTestId("file-viewer-pdf")).toBeTruthy();
    expect(fake.calls("GET", /me\/applications\/a1\/pdf$/)).toHaveLength(1);
  });
});
