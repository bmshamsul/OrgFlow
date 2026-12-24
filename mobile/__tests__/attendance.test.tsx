/** Attendance on Android (P2-D): the Check in / Check out card with its offline queue, my month,
 * corrections, the team board, an employee's attendance, corrections in Approvals, and the
 * administration screens. Nothing shows unless the module is on and the permission held. */
import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import * as Location from "expo-location";
import { router } from "expo-router";
import { renderRouter } from "expo-router/testing-library";
import { AppState, Share } from "react-native";

import { attendanceQueue } from "../src/attendance/queue";
import { SessionManager } from "../src/session";
import { installAdmin, type AdminFake } from "../test-support/adminServer";
import {
  ATTENDANCE_MODULES,
  TODAY,
  correction,
  day,
  installAttendance,
  person,
  record,
  type AttendanceFake,
} from "../test-support/attendanceServer";
import { FakeServer, memoryStorage, meBody } from "../test-support/fakeServer";
import {
  approvalDetail,
  approvalRow,
  installLeave,
  type LeaveFake,
} from "../test-support/leaveServer";

const mockSecure = new Map<string, string>();
jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(async (key: string) => mockSecure.get(key) ?? null),
  setItemAsync: jest.fn(async (key: string, value: string) => void mockSecure.set(key, value)),
  deleteItemAsync: jest.fn(async (key: string) => void mockSecure.delete(key)),
}));
beforeEach(() => mockSecure.clear());
jest.mock("expo-document-picker", () => ({ getDocumentAsync: jest.fn() }));
jest.mock("expo-sharing", () => ({
  isAvailableAsync: jest.fn(async () => true),
  shareAsync: jest.fn(async () => undefined),
}));
// The queue file: an in-memory folder, emptied before every test.
const mockDisk = new Map<string, string>();
jest.mock("expo-file-system", () => {
  const join = (parts: unknown[]) =>
    parts.map((x) => (typeof x === "string" ? x : (x as { uri: string }).uri)).join("/");
  class Directory {
    uri: string;
    constructor(...parts: unknown[]) {
      this.uri = join(parts);
    }
    create() {}
    delete() {}
  }
  class File {
    uri: string;
    constructor(...parts: unknown[]) {
      this.uri = join(parts);
    }
    get exists() {
      return mockDisk.has(this.uri);
    }
    create() {
      mockDisk.set(this.uri, "");
    }
    delete() {
      mockDisk.delete(this.uri);
    }
    async text() {
      return mockDisk.get(this.uri) ?? "";
    }
    async write(text: string) {
      mockDisk.set(this.uri, text);
    }
  }
  return {
    Directory,
    File,
    Paths: { cache: { uri: "file:///cache" }, document: { uri: "file:///doc" } },
  };
});

let mockManager: SessionManager;
jest.mock("../src/defaultSession", () => ({ createSessionManager: () => mockManager }));

const BASE = "https://orgflow.example.org";
let server: FakeServer;
let leave: LeaveFake;
let admin: AdminFake;
let fake: AttendanceFake;
let store: ReturnType<typeof memoryStorage>;
const appListeners: ((state: string) => void)[] = [];
const emitAppState = (state: string) => appListeners.forEach((listener) => listener(state));
const has = (text: string) => new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));

const own = ["own"];
const all = ["organization"];
const EMPLOYEE = {
  id: "e1",
  employee_code: "E00001",
  full_name: "Ana Silva",
  job_title: "Analyst",
};

function asUser(
  permissions: Record<string, string[]>,
  modules: { key: string; features: string[] }[] = ATTENDANCE_MODULES,
) {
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
  mockDisk.clear();
  attendanceQueue.reset();
  appListeners.length = 0;
  jest.spyOn(AppState, "addEventListener").mockImplementation(((
    _event: string,
    listener: (state: string) => void,
  ) => {
    appListeners.push(listener);
    return { remove: () => undefined };
  }) as never);
  server = new FakeServer();
  admin = installAdmin(server);
  leave = installLeave(server);
  fake = installAttendance(server);
  store = memoryStorage();
  server.routes.employees = () => [];
});

afterEach(() => {
  jest.restoreAllMocks();
});

const CHECKIN = {
  "attendance.record.checkin": own,
  "attendance.correction.request": own,
};

describe("visibility", () => {
  it("shows nothing when the module is off", async () => {
    asUser(CHECKIN, [{ key: "people", features: ["people.directory"] }]);
    await app();
    expect(screen.queryByTestId("att-card")).toBeNull();
    await fireEvent.press(await screen.findByTestId("section-profile"));
    expect(screen.queryByTestId("section-attendance")).toBeNull();
    expect(fake.calls("GET", /attendance/)).toHaveLength(0);
  });

  it("shows nothing without the permission", async () => {
    asUser({});
    await app();
    expect(screen.queryByTestId("att-card")).toBeNull();
    expect(fake.calls("GET", /attendance/)).toHaveLength(0);
  });

  it("offers only what the person may do on the Me tab", async () => {
    asUser({
      "attendance.record.view": all,
      "attendance.report.view": all,
      "people.employee.view": ["reports"],
    });
    await app();
    expect(screen.queryByTestId("att-card")).toBeNull();
    await fireEvent.press(await screen.findByTestId("section-profile"));
    expect(await screen.findByTestId("open-attendance-team")).toBeTruthy();
    expect(screen.getByTestId("admin-attendance-report")).toBeTruthy();
    expect(screen.queryByTestId("open-attendance")).toBeNull();
    expect(screen.queryByTestId("admin-attendance-shifts")).toBeNull();
    expect(screen.queryByTestId("admin-attendance-settings")).toBeNull();
  });
});

describe("check in and out", () => {
  beforeEach(() => asUser(CHECKIN));

  it("checks in with a client ID and lets the server set the time", async () => {
    await app();
    await fireEvent.press(await screen.findByTestId("att-check-in"));
    await waitFor(() => expect(fake.calls("POST", /me\/check-in$/)).toHaveLength(1));
    const sent = fake.calls("POST", /me\/check-in$/)[0]?.body as Record<string, unknown>;
    expect(String(sent.client_id)).toMatch(/^[A-Za-z0-9._:-]{8,64}$/);
    expect(sent.recorded_at).toBeUndefined();
    expect(await screen.findByTestId("att-check-out")).toBeTruthy();
    expect(screen.getByTestId("att-elapsed")).toBeTruthy();
    expect(screen.queryByTestId("att-check-in")).toBeNull();
    expect(screen.queryByTestId("att-saved")).toBeNull();
  });

  it("runs a clock while the person is checked in", async () => {
    fake.open = record("r1", {
      check_in_at: new Date(Date.now() - 3_725_000).toISOString(),
      check_out_at: null,
    });
    await app();
    expect(await screen.findByTestId("att-elapsed")).toHaveTextContent(/^1:02:\d\d$/);
    expect(screen.getByTestId("att-elapsed").parent?.parent?.props.accessibilityLabel).toBe(
      "1 hours 2 minutes at work",
    );
    expect(screen.getByTestId("att-since")).toHaveTextContent(/^Checked in at \d\d:\d\d$/);
  });

  it("checks out and shows the time worked", async () => {
    fake.open = record("r1", { check_out_at: null });
    await app();
    await fireEvent.press(await screen.findByTestId("att-check-out"));
    await waitFor(() => expect(fake.calls("POST", /me\/check-out$/)).toHaveLength(1));
    expect(await screen.findByTestId("att-done")).toBeTruthy();
    expect(await screen.findByTestId("att-worked")).toHaveTextContent(has("Worked today: 8h 05m"));
    expect(screen.queryByTestId("att-check-out")).toBeNull();
  });

  it("says so when the server refuses and does not queue it", async () => {
    await app();
    fake.open = record("r9", { check_out_at: null });
    await fireEvent.press(await screen.findByTestId("att-check-in"));
    expect(await screen.findByTestId("att-error")).toHaveTextContent(
      has("You are already checked in. Check out first."),
    );
    expect(attendanceQueue.snapshot().events).toHaveLength(0);
  });

  it("names the day when it is a holiday or leave", async () => {
    fake.todayDay = day(TODAY, "holiday");
    server.me = meBody({ modules: ATTENDANCE_MODULES, permissions: CHECKIN, employee: EMPLOYEE });
    await app();
    expect(await screen.findByTestId("att-idle")).toHaveTextContent(has("Today is a holiday."));
    // Checking in is still possible (working on a day off is recorded, not blocked).
    expect(screen.getByTestId("att-check-in")).toBeTruthy();
  });

  it("opens my attendance from the card", async () => {
    await app();
    await fireEvent.press(await screen.findByTestId("att-open"));
    expect(await screen.findByTestId("attendance")).toBeTruthy();
  });
});

const location = Location as unknown as {
  getForegroundPermissionsAsync: jest.Mock<() => Promise<unknown>>;
  requestForegroundPermissionsAsync: jest.Mock<() => Promise<unknown>>;
  getCurrentPositionAsync: jest.Mock<(options: unknown) => Promise<unknown>>;
};
const permissionOf = (status: string, canAskAgain = true) => ({
  status,
  granted: status === "granted",
  canAskAgain,
  expires: "never",
});
const FIX = { coords: { latitude: 23.8103, longitude: 90.4125, accuracy: 9.6 }, timestamp: 1 };

describe("location on a check-in", () => {
  afterEach(() => {
    // Back to the default of the rest of this file: location refused, so no position is sent.
    location.getForegroundPermissionsAsync.mockResolvedValue(permissionOf("denied", false));
  });
  beforeEach(() => {
    asUser(CHECKIN);
    location.requestForegroundPermissionsAsync.mockClear();
  });

  it("sends latitude, longitude and accuracy when location is allowed", async () => {
    location.getForegroundPermissionsAsync.mockResolvedValue(permissionOf("granted"));
    location.getCurrentPositionAsync.mockResolvedValue(FIX);
    await app();
    await fireEvent.press(await screen.findByTestId("att-check-in"));
    await waitFor(() => expect(fake.calls("POST", /me\/check-in$/)).toHaveLength(1));
    const sent = fake.calls("POST", /me\/check-in$/)[0]?.body as Record<string, unknown>;
    expect(sent).toMatchObject({ latitude: 23.8103, longitude: 90.4125, accuracy_m: 10 });
    expect(screen.queryByTestId("att-location-note")).toBeNull();
  });

  it("explains once before the system asks, then sends the position", async () => {
    location.getForegroundPermissionsAsync.mockResolvedValue(permissionOf("undetermined"));
    location.requestForegroundPermissionsAsync.mockResolvedValue(permissionOf("granted"));
    location.getCurrentPositionAsync.mockResolvedValue(FIX);
    await app();
    await fireEvent.press(await screen.findByTestId("att-check-in"));
    expect(await screen.findByTestId("att-location-ask")).toBeTruthy();
    expect(location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
    expect(fake.calls("POST", /me\/check-in$/)).toHaveLength(0);
    await fireEvent.press(screen.getByTestId("att-location-ask-confirm"));
    await waitFor(() => expect(fake.calls("POST", /me\/check-in$/)).toHaveLength(1));
    expect(location.requestForegroundPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(fake.calls("POST", /me\/check-in$/)[0]?.body).toMatchObject({ latitude: 23.8103 });
  });

  it("checks in without a position when the person declines, and says so", async () => {
    location.getForegroundPermissionsAsync.mockResolvedValue(permissionOf("undetermined"));
    await app();
    await fireEvent.press(await screen.findByTestId("att-check-in"));
    await fireEvent.press(await screen.findByTestId("att-location-ask-cancel"));
    await waitFor(() => expect(fake.calls("POST", /me\/check-in$/)).toHaveLength(1));
    const sent = fake.calls("POST", /me\/check-in$/)[0]?.body as Record<string, unknown>;
    expect(sent.latitude).toBeUndefined();
    expect(location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
    expect(await screen.findByTestId("att-location-note")).toHaveTextContent(
      has("Location was not shared"),
    );
    expect(await screen.findByTestId("att-check-out")).toBeTruthy();
  });

  it("records the time of the press, not the time the position arrived", async () => {
    location.getForegroundPermissionsAsync.mockResolvedValue(permissionOf("granted"));
    await app();
    const button = await screen.findByTestId("att-check-in");
    server.fail = true;
    jest.useFakeTimers({
      doNotFake: [
        "setTimeout",
        "clearTimeout",
        "setInterval",
        "clearInterval",
        "setImmediate",
        "clearImmediate",
        "nextTick",
        "queueMicrotask",
      ],
      now: new Date("2026-12-15T08:59:58.000Z"),
    });
    location.getCurrentPositionAsync.mockImplementation(async () => {
      jest.setSystemTime(new Date("2026-12-15T09:00:04.000Z")); // the fix takes six seconds
      return FIX;
    });
    await fireEvent.press(button);
    await screen.findByTestId("att-saved");
    jest.useRealTimers();
    expect(attendanceQueue.snapshot().events[0]?.recordedAt).toBe("2026-12-15T08:59:58.000Z");
  });

  it("asks only once when the person says not now", async () => {
    location.getForegroundPermissionsAsync.mockResolvedValue(permissionOf("undetermined"));
    await app();
    await fireEvent.press(await screen.findByTestId("att-check-in"));
    await fireEvent.press(await screen.findByTestId("att-location-ask-cancel"));
    await waitFor(() => expect(fake.calls("POST", /me\/check-in$/)).toHaveLength(1));
    await fireEvent.press(await screen.findByTestId("att-check-out"));
    await waitFor(() => expect(fake.calls("POST", /me\/check-out$/)).toHaveLength(1));
    expect(screen.queryByTestId("att-location-ask")).toBeNull();
  });

  it("never blocks the check-in when the position cannot be read", async () => {
    location.getForegroundPermissionsAsync.mockResolvedValue(permissionOf("granted"));
    location.getCurrentPositionAsync.mockRejectedValue(new Error("no fix"));
    await app();
    await fireEvent.press(await screen.findByTestId("att-check-in"));
    await waitFor(() => expect(fake.calls("POST", /me\/check-in$/)).toHaveLength(1));
    expect(
      (fake.calls("POST", /me\/check-in$/)[0]?.body as Record<string, unknown>).latitude,
    ).toBeUndefined();
    expect(await screen.findByTestId("att-location-note")).toHaveTextContent(
      has("could not be read in time"),
    );
  });

  it("keeps the position in the offline queue and sends it later", async () => {
    location.getForegroundPermissionsAsync.mockResolvedValue(permissionOf("granted"));
    location.getCurrentPositionAsync.mockResolvedValue(FIX);
    await app();
    const button = await screen.findByTestId("att-check-in");
    server.fail = true;
    await fireEvent.press(button);
    await screen.findByTestId("att-saved");
    expect(attendanceQueue.snapshot().events[0]).toMatchObject({
      latitude: 23.8103,
      longitude: 90.4125,
      accuracyM: 10,
    });
    expect(
      JSON.parse(mockDisk.get("file:///doc/attendance-queue.json") ?? "{}").events[0].latitude,
    ).toBe(23.8103);
    server.fail = false;
    await fireEvent.press(await screen.findByTestId("att-send-now"));
    await waitFor(() => expect(fake.calls("POST", /me\/check-in$/)).toHaveLength(1));
    expect(fake.calls("POST", /me\/check-in$/)[0]?.body).toMatchObject({
      latitude: 23.8103,
      longitude: 90.4125,
      accuracy_m: 10,
    });
  });
});

describe("offline", () => {
  beforeEach(() => asUser(CHECKIN));

  it("saves a check-in when there is no connection and sends it later with its own time", async () => {
    await app();
    const button = await screen.findByTestId("att-check-in");
    server.fail = true;
    await fireEvent.press(button);
    expect(await screen.findByTestId("att-saved")).toHaveTextContent(
      has("1 saved on this phone. It is sent when the connection is back."),
    );
    // It already counts for the card: the person is "in".
    expect(await screen.findByTestId("att-check-out")).toBeTruthy();
    const kept = attendanceQueue.snapshot().events;
    expect(kept).toHaveLength(1);
    expect(
      JSON.parse(mockDisk.get("file:///doc/attendance-queue.json") ?? "{}").events,
    ).toHaveLength(1);

    server.fail = false;
    await fireEvent.press(await screen.findByTestId("att-send-now"));
    await waitFor(() => expect(fake.calls("POST", /me\/check-in$/)).toHaveLength(1));
    const sent = fake.calls("POST", /me\/check-in$/)[0]?.body as Record<string, unknown>;
    expect(sent.client_id).toBe(kept[0]?.clientId);
    expect(sent.recorded_at).toBe(kept[0]?.recordedAt);
    await waitFor(() => expect(screen.queryByTestId("att-saved")).toBeNull());
    expect(attendanceQueue.snapshot().events).toHaveLength(0);
  });

  it("puts a second press behind the first, in order", async () => {
    await app();
    server.fail = true;
    await fireEvent.press(await screen.findByTestId("att-check-in"));
    await screen.findByTestId("att-saved");
    await fireEvent.press(await screen.findByTestId("att-check-out"));
    await waitFor(() =>
      expect(attendanceQueue.snapshot().events.map((e) => e.kind)).toEqual([
        "check_in",
        "check_out",
      ]),
    );
    expect(await screen.findByTestId("att-saved")).toHaveTextContent(has("2 saved on this phone"));
    expect(await screen.findByTestId("att-check-in")).toBeTruthy();

    server.fail = false;
    await fireEvent.press(screen.getByTestId("att-send-now"));
    await waitFor(() => expect(fake.calls("POST", /me\/check-out$/)).toHaveLength(1));
    const order = server.requests
      .filter((r) => /me\/check-(in|out)$/.test(r.path))
      .map((r) => r.path.split("/").pop());
    expect(order).toEqual(["check-in", "check-out"]);
  });

  it("sends what waits when the app comes back to the foreground", async () => {
    await app();
    server.fail = true;
    await fireEvent.press(await screen.findByTestId("att-check-in"));
    await screen.findByTestId("att-saved");
    server.fail = false;
    await act(async () => {
      emitAppState("active");
    });
    await waitFor(() => expect(fake.calls("POST", /me\/check-in$/)).toHaveLength(1));
    await waitFor(() => expect(screen.queryByTestId("att-saved")).toBeNull());
  });

  it("sends what waits after the day loads successfully", async () => {
    await attendanceQueue.enqueue({
      clientId: "kept-0001",
      kind: "check_in",
      recordedAt: new Date(Date.now() - 600_000).toISOString(),
      userId: "u1",
    });
    await app();
    await waitFor(() => expect(fake.calls("POST", /me\/check-in$/)).toHaveLength(1));
    expect(
      (fake.calls("POST", /me\/check-in$/)[0]?.body as Record<string, unknown>).client_id,
    ).toBe("kept-0001");
  });

  it("tells the person when a saved check-in is refused and lets them dismiss it", async () => {
    fake.open = record("r1", { check_out_at: null });
    await attendanceQueue.enqueue({
      clientId: "kept-0002",
      kind: "check_in",
      recordedAt: new Date(Date.now() - 600_000).toISOString(),
      userId: "u1",
    });
    await app();
    const notice = await screen.findByTestId("att-rejected-kept-0002");
    expect(notice).toHaveTextContent(has("A saved check-in was not added"));
    expect(notice).toHaveTextContent(has("You are already checked in. Check out first."));
    expect(notice).toHaveTextContent(has("Ask for a correction of that day"));
    await fireEvent.press(screen.getByTestId("att-rejected-dismiss"));
    await waitFor(() => expect(screen.queryByTestId("att-rejected-kept-0002")).toBeNull());
    expect(attendanceQueue.snapshot().rejected).toHaveLength(0);
  });

  it("does not send another person's saved events", async () => {
    await attendanceQueue.enqueue({
      clientId: "theirs-01",
      kind: "check_in",
      recordedAt: new Date(Date.now() - 600_000).toISOString(),
      userId: "someone-else",
    });
    await app();
    await screen.findByTestId("att-check-in");
    expect(fake.calls("POST", /check-in$/)).toHaveLength(0);
    expect(screen.queryByTestId("att-saved")).toBeNull();
  });

  it("keeps a check-in the server could not take for now (a server error)", async () => {
    await app();
    fake.fail.set("POST /api/v1/attendance/me/check-in", {
      status: 503,
      body: { error: { code: "UNAVAILABLE", message: "Busy", details: [], request_id: "r" } },
    });
    await fireEvent.press(await screen.findByTestId("att-check-in"));
    expect(await screen.findByTestId("att-saved")).toBeTruthy();
    expect(attendanceQueue.snapshot().events).toHaveLength(1);
  });
});

describe("my month", () => {
  beforeEach(() => {
    asUser(CHECKIN);
    fake.days = [
      day("2026-12-13", "present", {
        records: [record("r1", { work_date: "2026-12-13", late: true, offline: true })],
        worked_minutes: 485,
      }),
      day("2026-12-14", "absent"),
      day("2026-12-15", "late", { late: true }),
      day("2026-12-10", "on_leave"),
    ];
  });

  it("shows the counts, the calendar and the records of a chosen day", async () => {
    await app();
    await go("/attendance");
    expect(await screen.findByTestId("att-month-title")).toHaveTextContent(has("December 2026"));
    expect(await screen.findByTestId("att-summary")).toBeTruthy();
    expect(screen.getByTestId("att-day-2026-12-14").props.accessibilityLabel).toBe(
      "14 December, Absent",
    );
    expect(screen.getByTestId("att-day-2026-12-13").props.accessibilityLabel).toBe(
      "13 December, Present",
    );
    expect(screen.getByTestId("att-day-2026-12-10").props.accessibilityLabel).toBe(
      "10 December, On leave",
    );
    expect(screen.getByTestId("att-pick-day")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("att-day-2026-12-13"));
    expect(await screen.findByTestId("att-day-detail")).toBeTruthy();
    expect(screen.getByTestId("att-record-r1")).toHaveTextContent(has("03:05 to 12:10"));
    expect(screen.getByTestId("att-record-r1")).toHaveTextContent(has("Sent late"));
    expect(screen.getByTestId("att-day-worked")).toHaveTextContent(has("Worked 8h 05m"));
  });

  it("loads another month", async () => {
    await app();
    await go("/attendance");
    await screen.findByTestId("att-summary");
    await fireEvent.press(screen.getByTestId("att-month-prev"));
    await waitFor(() => expect(fake.months).toContain("2026-11"));
    expect(await screen.findByTestId("att-month-title")).toHaveTextContent(has("November 2026"));
    // The newest month is the current one: there is no next.
    expect(screen.getByTestId("att-month-next").props.accessibilityState.disabled).toBe(false);
    await fireEvent.press(screen.getByTestId("att-month-next"));
    expect(await screen.findByTestId("att-month-title")).toHaveTextContent(has("December 2026"));
    expect(screen.getByTestId("att-month-next").props.accessibilityState.disabled).toBe(true);
  });

  it("offers a correction for a day and opens the form with that day", async () => {
    await app();
    await go("/attendance");
    await fireEvent.press(await screen.findByTestId("att-day-2026-12-13"));
    await fireEvent.press(await screen.findByTestId("att-request-correction"));
    expect(await screen.findByTestId("att-correction-form")).toBeTruthy();
    expect(screen.getByTestId("att-correction-day")).toHaveTextContent(has("13 Dec 2026"));
  });

  it("does not offer a correction without the permission", async () => {
    asUser({ "attendance.record.checkin": own });
    await app();
    await go("/attendance");
    await fireEvent.press(await screen.findByTestId("att-day-2026-12-13"));
    await screen.findByTestId("att-day-detail");
    expect(screen.queryByTestId("att-request-correction")).toBeNull();
    expect(screen.queryByTestId("att-corrections")).toBeNull();
  });

  it("lists my correction requests and opens one", async () => {
    fake.corrections = [
      correction("c1", { status: "pending" }),
      correction("c2", { status: "approved", can_cancel: false, work_date: "2026-12-09" }),
    ];
    await app();
    await go("/attendance");
    expect(await screen.findByTestId("att-correction-c1")).toHaveTextContent(
      has("Waiting for approval"),
    );
    expect(screen.getByTestId("att-correction-c2")).toHaveTextContent(has("Approved"));
    await fireEvent.press(screen.getByTestId("att-correction-c1"));
    expect(await screen.findByTestId("att-correction-requested")).toBeTruthy();
    expect(screen.getByText("Forgot to check in")).toBeTruthy();
  });
});

describe("late arrival and early leave", () => {
  const veryLate = (extra: Record<string, unknown> = {}) =>
    day("2026-12-13", "late", {
      late: true,
      classification: "very_late",
      outcome: "pending",
      late_minutes: 95,
      early_minutes: 0,
      needs_explanation: ["very_late"],
      explain_by: "2027-01-31",
      explanations: [],
      records: [record("r1", { work_date: "2026-12-13", late: true })],
      ...extra,
    });

  it("shows what the rules made of the day and the time left to explain", async () => {
    asUser(CHECKIN);
    fake.days = [veryLate()];
    await app();
    await go("/attendance");
    await fireEvent.press(await screen.findByTestId("att-day-2026-12-13"));
    const rules = await screen.findByTestId("att-rules");
    expect(rules).toHaveTextContent(has("Very late"));
    expect(rules).toHaveTextContent(has("Waiting for an explanation"));
    expect(rules).toHaveTextContent(has("Arrived 95 minutes after the shift started."));
    expect(screen.getByTestId("att-explain-by")).toHaveTextContent(has("31 Jan 2027"));
  });

  it("sends an explanation with a reason from the explain screen", async () => {
    asUser(CHECKIN);
    fake.days = [veryLate()];
    await app();
    await go("/attendance");
    await fireEvent.press(await screen.findByTestId("att-day-2026-12-13"));
    await fireEvent.press(await screen.findByTestId("att-explain-very_late"));
    expect(await screen.findByTestId("att-explain-title")).toHaveTextContent(
      has("Explain late arrival on"),
    );
    // A reason is needed before anything is sent.
    await fireEvent.press(screen.getByTestId("att-explain-send"));
    expect(await screen.findByText("Say what happened.")).toBeTruthy();
    expect(fake.calls("POST", /me\/explanations/)).toHaveLength(0);
    await fireEvent.changeText(screen.getByTestId("att-explain-reason"), "The bus broke down");
    await fireEvent.press(screen.getByTestId("att-explain-send"));
    expect(await screen.findByTestId("att-flash")).toHaveTextContent(has("Explanation sent"));
    const sent = fake.calls("POST", /me\/explanations/);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.body).toEqual({
      work_date: "2026-12-13",
      kind: "very_late",
      reason: "The bus broke down",
    });
  });

  it("shows the server's message when the day was already explained", async () => {
    asUser(CHECKIN);
    fake.days = [veryLate({ date: "2026-12-09" })];
    await app();
    await go("/attendance");
    await fireEvent.press(await screen.findByTestId("att-day-2026-12-09"));
    await fireEvent.press(await screen.findByTestId("att-explain-very_late"));
    await fireEvent.changeText(await screen.findByTestId("att-explain-reason"), "Late bus");
    await fireEvent.press(screen.getByTestId("att-explain-send"));
    expect(await screen.findByTestId("att-explain-error")).toHaveTextContent(
      has("You have already explained this."),
    );
  });

  it("shows a decided explanation and offers no new one", async () => {
    asUser(CHECKIN);
    fake.days = [
      veryLate({
        outcome: "half_day",
        needs_explanation: [],
        explanations: [
          {
            id: "x1",
            kind: "very_late",
            status: "rejected",
            reason: "Bus",
            note: "No proof",
            deadline: "2027-01-31",
          },
        ],
      }),
    ];
    await app();
    await go("/attendance");
    await fireEvent.press(await screen.findByTestId("att-day-2026-12-13"));
    expect(await screen.findByTestId("att-explanation-very_late")).toHaveTextContent(
      has("Not accepted"),
    );
    expect(screen.getByTestId("att-rules")).toHaveTextContent(has("Half day"));
    expect(screen.queryByTestId("att-explain-very_late")).toBeNull();
  });

  it("offers no explanation while the feature is off", async () => {
    asUser(
      CHECKIN,
      ATTENDANCE_MODULES.map((m) =>
        m.key === "attendance"
          ? { ...m, features: m.features.filter((f) => f !== "attendance.explanations") }
          : m,
      ),
    );
    fake.days = [veryLate()];
    await app();
    await go("/attendance");
    await fireEvent.press(await screen.findByTestId("att-day-2026-12-13"));
    await screen.findByTestId("att-rules");
    expect(screen.queryByTestId("att-explain-very_late")).toBeNull();
  });
});

describe("corrections", () => {
  beforeEach(() => asUser(CHECKIN));

  it("checks the form before sending", async () => {
    await app();
    await go("/attendance/correction/new?date=2026-12-10");
    await fireEvent.press(await screen.findByTestId("att-correction-send"));
    expect(await screen.findByText("Give a reason.")).toBeTruthy();
    expect(screen.getAllByText("Use a time such as 09:00.").length).toBeGreaterThan(0);
    expect(fake.calls("POST", /corrections$/)).toHaveLength(0);
  });

  it("sends the whole day, in the organization's clock", async () => {
    await app();
    await go("/attendance");
    await screen.findByTestId("attendance");
    await go("/attendance/correction/new?date=2026-12-10");
    await fireEvent.changeText(await screen.findByTestId("att-correction-in"), "930");
    await fireEvent(screen.getByTestId("att-correction-in"), "blur");
    expect(screen.getByTestId("att-correction-in").props.value).toBe("09:30");
    await fireEvent.changeText(screen.getByTestId("att-correction-out"), "18:05");
    await fireEvent.changeText(screen.getByTestId("att-correction-reason"), "Forgot to check in");
    await fireEvent.press(screen.getByTestId("att-correction-send"));
    await waitFor(() => expect(fake.calls("POST", /me\/corrections$/)).toHaveLength(1));
    expect(fake.calls("POST", /me\/corrections$/)[0]?.body).toEqual({
      work_date: "2026-12-10",
      check_in_at: "2026-12-10T09:30:00",
      check_out_at: "2026-12-10T18:05:00",
      reason: "Forgot to check in",
    });
    expect(await screen.findByText("Correction sent for approval.")).toBeTruthy();
    expect(await screen.findByTestId("attendance")).toBeTruthy();
  });

  it("puts a check-out before the check-in on the next day", async () => {
    await app();
    await go("/attendance/correction/new?date=2026-12-10");
    await fireEvent.changeText(await screen.findByTestId("att-correction-in"), "22:00");
    await fireEvent.changeText(screen.getByTestId("att-correction-out"), "06:00");
    expect(await screen.findByText("The check-out is on the next day.")).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("att-correction-reason"), "Night work");
    await fireEvent.press(screen.getByTestId("att-correction-send"));
    await waitFor(() => expect(fake.calls("POST", /me\/corrections$/)).toHaveLength(1));
    expect(
      (fake.calls("POST", /me\/corrections$/)[0]?.body as Record<string, unknown>).check_out_at,
    ).toBe("2026-12-11T06:00:00");
  });

  it("shows what is recorded for the day being corrected", async () => {
    fake.days = [
      day("2026-12-10", "incomplete", {
        records: [record("r5", { work_date: "2026-12-10", check_out_at: null })],
      }),
    ];
    await app();
    await go("/attendance/correction/new?date=2026-12-10");
    expect(await screen.findByTestId("att-record-r5")).toHaveTextContent(has("03:05 to still in"));
  });

  it("shows the server's message for a day that already has a request", async () => {
    await app();
    await go("/attendance/correction/new?date=2026-12-14");
    await fireEvent.changeText(await screen.findByTestId("att-correction-in"), "09:00");
    await fireEvent.changeText(screen.getByTestId("att-correction-out"), "18:00");
    await fireEvent.changeText(screen.getByTestId("att-correction-reason"), "Again");
    await fireEvent.press(screen.getByTestId("att-correction-send"));
    expect(await screen.findByTestId("att-correction-error")).toHaveTextContent(
      has("There is already a correction waiting for approval for this day."),
    );
    expect(screen.getByTestId("att-correction-form")).toBeTruthy();
  });

  it("will not take a day that has not started", async () => {
    await app();
    await go("/attendance/correction/new?date=2026-12-20");
    await fireEvent.changeText(await screen.findByTestId("att-correction-in"), "09:00");
    await fireEvent.changeText(screen.getByTestId("att-correction-out"), "18:00");
    await fireEvent.changeText(screen.getByTestId("att-correction-reason"), "x");
    await fireEvent.press(screen.getByTestId("att-correction-send"));
    expect(await screen.findByText("Choose a day that has started.")).toBeTruthy();
    expect(fake.calls("POST", /corrections$/)).toHaveLength(0);
  });

  it("withdraws a waiting request after a confirmation", async () => {
    fake.corrections = [correction("c1")];
    await app();
    await go("/attendance");
    await screen.findByTestId("attendance");
    await go("/attendance/correction/c1");
    await fireEvent.press(await screen.findByTestId("att-correction-cancel"));
    await fireEvent.press(await screen.findByTestId("att-correction-confirm-confirm"));
    await waitFor(() => expect(fake.calls("POST", /me\/corrections\/c1\/cancel$/)).toHaveLength(1));
    expect(await screen.findByText("Correction withdrawn.")).toBeTruthy();
  });

  it("shows a decided request without a way to withdraw it", async () => {
    fake.corrections = [correction("c3", { status: "rejected", can_cancel: false })];
    await app();
    await go("/attendance/correction/c3");
    expect(await screen.findByTestId("att-correction-requested")).toBeTruthy();
    expect(screen.queryByTestId("att-correction-cancel")).toBeNull();
  });

  it("opens the approval from a correction", async () => {
    fake.corrections = [correction("c1")];
    leave.details.ar1 = approvalDetail("ar1", {
      title: "Attendance correction from Ana Silva",
      subject: { fields: [{ key: "recorded", label: "Recorded now", value: "Nothing recorded" }] },
    });
    await app();
    await go("/attendance/correction/c1");
    await fireEvent.press(await screen.findByTestId("att-correction-approval"));
    expect(await screen.findByTestId("approval-detail")).toBeTruthy();
    expect(screen.getByTestId("approval-field-recorded")).toHaveTextContent(
      has("Nothing recorded"),
    );
  });

  it("links a notification to the correction", async () => {
    fake.corrections = [correction("c1")];
    leave.notifications = [
      {
        id: "n1",
        source_module: "attendance",
        kind: "attendance.correction_approved",
        subject_type: "attendance.correction",
        subject_id: "c1",
        title: "Your attendance correction was approved",
        body: "",
        link: "/attendance/corrections/c1",
        created_at: new Date().toISOString(),
        read_at: null,
      },
    ];
    leave.unread = 1;
    server.me = meBody({
      modules: [
        ...ATTENDANCE_MODULES,
        { key: "notifications", features: ["notifications.in-app"] },
      ],
      permissions: CHECKIN,
      employee: EMPLOYEE,
    });
    await app();
    await fireEvent.press(await screen.findByTestId("notification-bell"));
    await fireEvent.press(await screen.findByTestId("notification-n1"));
    expect(await screen.findByTestId("att-correction-requested")).toBeTruthy();
  });
});

describe("approvals", () => {
  it("decides a correction like any other request", async () => {
    asUser({});
    leave.inbox = [
      approvalRow("ar1", {
        subject_module: "attendance",
        subject_type: "attendance.correction",
        title: "Attendance correction from Ben Okoye",
        summary: "2026-12-10, 09:00 to 18:00",
      }),
    ];
    leave.details.ar1 = approvalDetail("ar1", {
      title: "Attendance correction from Ben Okoye",
      summary: "2026-12-10, 09:00 to 18:00",
      subject: {
        fields: [
          { key: "work_date", label: "Day", value: "2026-12-10" },
          { key: "recorded", label: "Recorded now", value: "Nothing recorded" },
          { key: "check_in", label: "Corrected check-in", value: "09:00" },
        ],
        attachments: [],
      },
    });
    await app();
    // Approvals is reachable with only attendance corrections as the consumer.
    expect(await screen.findByText("1 waiting for you")).toBeTruthy();
    await go("/approval/ar1");
    expect(await screen.findByTestId("approval-field-recorded")).toHaveTextContent(
      has("Nothing recorded"),
    );
    expect(screen.getByTestId("approval-field-check_in")).toHaveTextContent(has("09:00"));
    await fireEvent.press(screen.getByTestId("approval-approve"));
    await fireEvent.press(await screen.findByTestId("approval-confirm-confirm"));
    await waitFor(() => expect(leave.calls("POST", /requests\/ar1\/approve$/)).toHaveLength(1));
  });
});

describe("team", () => {
  const VIEW = {
    "attendance.record.view": all,
    "attendance.record.manage": all,
    "people.employee.view": all,
  };
  beforeEach(() => {
    asUser(VIEW);
    fake.board = [
      {
        employee: person("e2", "Ben Okoye", "E00002"),
        status: "present",
        late: false,
        flagged: false,
        check_in_at: `${TODAY}T03:00:00Z`,
        check_out_at: null,
        worked_minutes: 0,
      },
      {
        employee: person("e3", "Chen Wei", "E00003"),
        status: "absent",
        late: false,
        flagged: false,
        check_in_at: null,
        check_out_at: null,
        worked_minutes: 0,
      },
    ];
    fake.boardSummary = { present: 1, late: 0, incomplete: 0, absent: 1, on_leave: 0, total: 2 };
  });

  it("shows who is in and who is not", async () => {
    await app();
    await go("/attendance/team");
    expect(await screen.findByTestId("att-board-E00002")).toHaveTextContent(has("In 03:00"));
    expect(screen.getByTestId("att-board-E00002")).toHaveTextContent(has("Present"));
    expect(screen.getByTestId("att-board-E00003")).toHaveTextContent(has("Absent"));
    expect(screen.getByTestId("att-board-summary")).toBeTruthy();
    expect(fake.calls("GET", /board/)[0]?.path).toContain(`date=${TODAY}`);
  });

  it("filters by status and by name", async () => {
    await app();
    await go("/attendance/team");
    await screen.findByTestId("att-board-E00002");
    await fireEvent.press(screen.getByTestId("att-filter-status"));
    await fireEvent.press(await screen.findByTestId("picker-att-status-option-absent"));
    await waitFor(() => expect(screen.queryByTestId("att-board-E00002")).toBeNull());
    expect(screen.getByTestId("att-board-E00003")).toBeTruthy();
    expect(fake.calls("GET", /board/).some((r) => r.path.includes("status=absent"))).toBe(true);
    await fireEvent.press(screen.getByTestId("att-filter-status"));
    await fireEvent.press(await screen.findByTestId("picker-att-status-option-clear"));
    await fireEvent.changeText(screen.getByTestId("att-board-search"), "ben");
    await waitFor(() => expect(screen.queryByTestId("att-board-E00003")).toBeNull());
    expect(screen.getByTestId("att-board-E00002")).toBeTruthy();
  });

  it("opens the person's attendance", async () => {
    server.employeeDetails.e2 = {
      id: "e2",
      employee_code: "E00002",
      first_name: "Ben",
      last_name: "Okoye",
      full_name: "Ben Okoye",
      job_title: "Engineer",
      is_active: true,
      department: null,
      branch: null,
      manager: null,
      reports_count: 0,
    };
    await app();
    await go("/attendance/team");
    await fireEvent.press(await screen.findByTestId("att-board-E00002"));
    expect(await screen.findByTestId("att-employee")).toBeTruthy();
    expect(screen.getByTestId("tab-attendance")).toBeTruthy();
  });

  it("lists the correction requests of the team and opens one", async () => {
    fake.teamCorrections = [
      correction("c7", { employee: person("e2", "Ben Okoye", "E00002") }),
      correction("c8", { status: "approved", can_cancel: false }),
    ];
    asUser({ ...VIEW });
    await app();
    await go("/attendance/team");
    await fireEvent.press(await screen.findByTestId("att-segment-corrections"));
    expect(await screen.findByTestId("att-team-correction-c7")).toHaveTextContent(has("Ben Okoye"));
    expect(screen.queryByTestId("att-team-correction-c8")).toBeNull();
    await fireEvent.press(screen.getByTestId("att-corr-all"));
    expect(await screen.findByTestId("att-team-correction-c8")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("att-team-correction-c7"));
    expect(await screen.findByTestId("att-correction-requested")).toBeTruthy();
    expect(fake.calls("GET", /me\/corrections\/c7$/)).toHaveLength(1);
    expect(fake.calls("GET", /attendance\/corrections\/c7$/)).toHaveLength(1);
  });
});

describe("an employee's attendance", () => {
  const MANAGE = {
    "attendance.record.view": all,
    "attendance.record.manage": all,
    "people.employee.view": all,
  };
  const open = async (id = "e2") => {
    server.employeeDetails[id] = {
      id,
      employee_code: "E00002",
      first_name: "Ben",
      last_name: "Okoye",
      full_name: "Ben Okoye",
      job_title: "Engineer",
      is_active: true,
      department: null,
      branch: null,
      manager: null,
      reports_count: 0,
    };
    fake.days = [day("2026-12-14", "absent")];
    await app();
    await go(`/employee/${id}?tab=attendance`);
    await screen.findByTestId("att-employee");
  };

  it("shows the month of that person", async () => {
    asUser(MANAGE);
    await open();
    expect(await screen.findByTestId("att-day-2026-12-14")).toBeTruthy();
    expect(fake.calls("GET", /employees\/e2\/history/)).toHaveLength(1);
  });

  it("asks for a correction on their behalf", async () => {
    asUser(MANAGE);
    await open();
    await fireEvent.press(await screen.findByTestId("att-day-2026-12-14"));
    await fireEvent.press(await screen.findByTestId("att-employee-request"));
    expect(await screen.findByTestId("att-correction-for")).toHaveTextContent(has("For Ben Okoye"));
    await fireEvent.changeText(screen.getByTestId("att-correction-in"), "09:00");
    await fireEvent.changeText(screen.getByTestId("att-correction-out"), "18:00");
    await fireEvent.changeText(screen.getByTestId("att-correction-reason"), "Phone was broken");
    await fireEvent.press(screen.getByTestId("att-correction-send"));
    await waitFor(() => expect(fake.calls("POST", /attendance\/corrections$/)).toHaveLength(1));
    expect(fake.calls("POST", /attendance\/corrections$/)[0]?.body).toMatchObject({
      employee_id: "e2",
      work_date: "2026-12-14",
      reason: "Phone was broken",
    });
  });

  it("adds a record for them, with a reason", async () => {
    asUser(MANAGE);
    await open();
    await fireEvent.press(await screen.findByTestId("att-employee-add-record"));
    await fireEvent.changeText(await screen.findByTestId("att-correction-in"), "09:00");
    await fireEvent.changeText(screen.getByTestId("att-correction-out"), "17:30");
    await fireEvent.press(screen.getByTestId("att-correction-send"));
    expect(await screen.findByText("Give a reason.")).toBeTruthy();
    expect(fake.calls("POST", /records$/)).toHaveLength(0);
    // The day is chosen first: the record needs a day.
    expect(screen.getByTestId("att-correction-day")).toBeTruthy();
  });

  it("does not offer adding a record on your own profile (a correction is the way)", async () => {
    asUser(MANAGE);
    await open("e1"); // the signed-in person is e1
    expect(screen.queryByTestId("att-employee-add-record")).toBeNull();
    await fireEvent.press(await screen.findByTestId("att-day-2026-12-14"));
    expect(await screen.findByTestId("att-employee-request")).toBeTruthy(); // approved by someone else
  });

  it("offers neither action without the manage permission", async () => {
    asUser({ "attendance.record.view": all, "people.employee.view": all });
    await open();
    expect(screen.queryByTestId("att-employee-add-record")).toBeNull();
    await fireEvent.press(await screen.findByTestId("att-day-2026-12-14"));
    await screen.findByTestId("att-day-detail");
    expect(screen.queryByTestId("att-employee-request")).toBeNull();
  });

  it("is not a tab without the permission", async () => {
    asUser({ "people.employee.view": all });
    server.employeeDetails.e2 = {
      id: "e2",
      employee_code: "E00002",
      first_name: "Ben",
      last_name: "Okoye",
      full_name: "Ben Okoye",
      job_title: "Engineer",
      is_active: true,
      department: null,
      branch: null,
      manager: null,
      reports_count: 0,
    };
    await app();
    await go("/employee/e2");
    await screen.findByTestId("tab-job");
    expect(screen.queryByTestId("tab-attendance")).toBeNull();
  });
});

describe("administration", () => {
  it("saves the settings", async () => {
    asUser({ "attendance.settings.manage": all });
    await app();
    await go("/attendance/settings");
    expect(await screen.findByTestId("att-setting-late")).toHaveProp("value", "15");
    await fireEvent(
      screen.getByTestId("att-setting-web").parent ?? screen.getByTestId("att-setting-web"),
      "valueChange",
      true,
    );
    await fireEvent.changeText(screen.getByTestId("att-setting-late"), "10");
    await fireEvent.changeText(screen.getByTestId("att-setting-close"), "12");
    await fireEvent.press(screen.getByTestId("att-settings-save"));
    await waitFor(() => expect(fake.calls("PATCH", /settings$/)).toHaveLength(1));
    expect(fake.calls("PATCH", /settings$/)[0]?.body).toMatchObject({
      late_after_minutes: 10,
      early_leave_minutes: 15,
      auto_close_after_hours: 12,
      default_shift_id: "s1",
    });
    expect(await screen.findByText("Settings saved.")).toBeTruthy();
  });

  it("will not save a value that is not a number, and shows the server's reason for a bad one", async () => {
    asUser({ "attendance.settings.manage": all });
    await app();
    await go("/attendance/settings");
    await fireEvent.changeText(await screen.findByTestId("att-setting-late"), "soon");
    await fireEvent.press(screen.getByTestId("att-settings-save"));
    expect(await screen.findByText("Enter a number.")).toBeTruthy();
    expect(fake.calls("PATCH", /settings$/)).toHaveLength(0);
    await fireEvent.changeText(screen.getByTestId("att-setting-late"), "300");
    await fireEvent.press(screen.getByTestId("att-settings-save"));
    expect(await screen.findByText("Use a whole number from 0 to 240.")).toBeTruthy();
  });

  it("chooses the default shift", async () => {
    asUser({ "attendance.settings.manage": all });
    fake.shifts.push({
      id: "s2",
      name: "Night",
      start_time: "22:00",
      end_time: "06:00",
      crosses_midnight: true,
      break_minutes: 30,
      weekdays: null,
      is_active: true,
      is_default: false,
    });
    await app();
    await go("/attendance/settings");
    await fireEvent.press(await screen.findByTestId("att-setting-shift"));
    await fireEvent.press(await screen.findByText("Night"));
    await fireEvent.press(screen.getByTestId("att-settings-save"));
    await waitFor(() => expect(fake.calls("PATCH", /settings$/)).toHaveLength(1));
    expect(
      (fake.calls("PATCH", /settings$/)[0]?.body as Record<string, unknown>).default_shift_id,
    ).toBe("s2");
  });

  it("sets and removes a check-in area", async () => {
    asUser({ "attendance.settings.manage": all });
    server.branches = [{ id: "b1", name: "Head Office", code: "HO" }];
    await app();
    await go("/attendance/geofences");
    await fireEvent.press(await screen.findByTestId("att-geofence-b1"));
    await fireEvent.changeText(await screen.findByTestId("att-geofence-latitude"), "23.8103");
    await fireEvent.changeText(screen.getByTestId("att-geofence-longitude"), "90.4125");
    await fireEvent.changeText(screen.getByTestId("att-geofence-radius"), "250");
    await fireEvent.press(screen.getByTestId("att-geofence-save"));
    await waitFor(() => expect(fake.calls("PUT", /b1\/geofence$/)).toHaveLength(1));
    expect(fake.calls("PUT", /b1\/geofence$/)[0]?.body).toEqual({
      latitude: 23.8103,
      longitude: 90.4125,
      radius_m: 250,
    });
    expect(await screen.findByText("Area saved.")).toBeTruthy();
    expect(await screen.findByTestId("att-geofence-b1")).toHaveTextContent(
      has("23.8103, 90.4125, 250 m"),
    );
    await fireEvent.press(screen.getByTestId("att-geofence-b1"));
    await fireEvent.press(await screen.findByTestId("att-geofence-remove"));
    await fireEvent.press(await screen.findByTestId("att-geofence-confirm-confirm"));
    await waitFor(() => expect(fake.calls("DELETE", /b1\/geofence$/)).toHaveLength(1));
  });

  it("refuses coordinates that are not numbers", async () => {
    asUser({ "attendance.settings.manage": all });
    server.branches = [{ id: "b1", name: "Head Office", code: "HO" }];
    await app();
    await go("/attendance/geofences");
    await fireEvent.press(await screen.findByTestId("att-geofence-b1"));
    await fireEvent.changeText(await screen.findByTestId("att-geofence-latitude"), "north");
    await fireEvent.press(screen.getByTestId("att-geofence-save"));
    expect((await screen.findAllByText("Enter a number.")).length).toBeGreaterThan(0);
    expect(fake.calls("PUT", /geofence$/)).toHaveLength(0);
  });

  it("creates a shift that ends the next day and assigns people to it", async () => {
    asUser({ "attendance.shift.manage": all });
    await app();
    await go("/attendance/shifts");
    expect(await screen.findByTestId("att-shift-s1")).toHaveTextContent(has("Default"));
    await fireEvent.press(screen.getByTestId("att-add-shift"));
    await fireEvent.changeText(await screen.findByTestId("att-shift-name"), "Night");
    await fireEvent.changeText(screen.getByTestId("att-shift-start"), "22:00");
    await fireEvent.changeText(screen.getByTestId("att-shift-end"), "06:00");
    expect(await screen.findByText("Ends the next day")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("att-shift-day-monday"));
    await fireEvent.press(screen.getByTestId("att-shift-save"));
    await waitFor(() => expect(fake.calls("POST", /shifts$/)).toHaveLength(1));
    expect(fake.calls("POST", /shifts$/)[0]?.body).toEqual({
      name: "Night",
      start_time: "22:00",
      end_time: "06:00",
      crosses_midnight: true,
      break_minutes: 60,
      weekdays: ["monday"],
    });
    expect(await screen.findByText("Shift saved.")).toBeTruthy();
  });

  it("checks a shift before sending it", async () => {
    asUser({ "attendance.shift.manage": all });
    await app();
    await go("/attendance/shift/new");
    await fireEvent.changeText(await screen.findByTestId("att-shift-start"), "25:00");
    await fireEvent.press(screen.getByTestId("att-shift-save"));
    expect((await screen.findAllByText("Use a time such as 09:00.")).length).toBeGreaterThan(0);
    expect(fake.calls("POST", /shifts$/)).toHaveLength(0);
  });

  it("ends an assignment and refuses to delete the default shift", async () => {
    asUser({ "attendance.shift.manage": all });
    fake.assignments = [
      {
        id: "as1",
        employee: person("e2", "Ben Okoye", "E00002"),
        shift: { id: "s1" },
        valid_from: "2026-11-01",
        valid_to: null,
      },
    ];
    await app();
    await go("/attendance/shift/s1");
    await fireEvent.press(await screen.findByTestId("att-assignment-as1"));
    await fireEvent.press(await screen.findByTestId("att-assignment-confirm-confirm"));
    await waitFor(() => expect(fake.calls("PATCH", /shift-assignments\/as1$/)).toHaveLength(1));
    expect(
      (fake.calls("PATCH", /shift-assignments\/as1$/)[0]?.body as Record<string, unknown>).valid_to,
    ).toMatch(/^\d{4}-\d\d-\d\d$/);
    await fireEvent.press(screen.getByTestId("att-shift-delete"));
    await fireEvent.press(await screen.findByTestId("att-shift-confirm-confirm"));
    expect(await screen.findByText("This is the default shift.")).toBeTruthy();
  });

  it("assigns a shift to a person from a date", async () => {
    asUser({ "attendance.shift.manage": all, "people.employee.view": all });
    admin.search = [
      {
        id: "e2",
        employee_code: "E00002",
        first_name: "Ben",
        last_name: "Okoye",
        full_name: "Ben Okoye",
        job_title: "Engineer",
        department: null,
        branch: null,
      },
    ];
    await app();
    await go("/attendance/shift/s1");
    await fireEvent.press(await screen.findByTestId("att-assign-open"));
    await fireEvent.press(screen.getByTestId("att-assign-save"));
    expect(await screen.findByText("Choose a person and the first day.")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("att-assign-person"));
    await fireEvent.changeText(await screen.findByTestId("att-assign-person-picker-search"), "ben");
    await fireEvent.press(await screen.findByTestId("att-assign-person-picker-option-e2"));
    await fireEvent.press(screen.getByTestId("att-assign-save"));
    await waitFor(() => expect(fake.calls("POST", /shift-assignments$/)).toHaveLength(1));
    expect(fake.calls("POST", /shift-assignments$/)[0]?.body).toMatchObject({
      employee_ids: ["e2"],
      shift_id: "s1",
    });
    expect(await screen.findByText("Shift assigned.")).toBeTruthy();
  });

  it("does not open administration screens without the permission", async () => {
    asUser(CHECKIN);
    await app();
    await go("/attendance/settings");
    expect(screen.queryByTestId("att-settings")).toBeNull();
    await go("/attendance/shifts");
    expect(screen.queryByTestId("att-shifts")).toBeNull();
    await go("/attendance/report");
    expect(screen.queryByTestId("att-report")).toBeNull();
  });
});

describe("report", () => {
  beforeEach(() => {
    asUser({ "attendance.report.view": all });
    fake.report = {
      ...fake.report,
      rows: [
        {
          employee: { id: "e2", employee_code: "E00002", full_name: "Ben Okoye" },
          days_present: 9,
          days_late: 2,
          days_absent: 1,
          days_on_leave: 0,
          worked_minutes: 4320,
        },
      ],
      totals: {
        employees: 1,
        days_present: 9,
        days_late: 2,
        days_absent: 1,
        days_on_leave: 0,
        worked_minutes: 4320,
      },
    };
  });

  it("shows the month and changes the grouping", async () => {
    await app();
    await go("/attendance/report");
    expect(await screen.findByTestId("att-report-row-E00002")).toHaveTextContent(
      has("Present 9, late 2, absent 1, leave 0 · 72h 00m"),
    );
    expect(screen.getByTestId("att-report-totals")).toBeTruthy();
    fake.report = {
      ...fake.report,
      rows: [
        {
          department: { id: "d1", name: "Technology" },
          employees: 4,
          days_present: 30,
          days_late: 1,
          days_absent: 2,
          days_on_leave: 3,
          worked_minutes: 100,
        },
      ],
    };
    await fireEvent.press(screen.getByTestId("att-group-department"));
    expect(await screen.findByText("Technology")).toBeTruthy();
    expect(
      fake.calls("GET", /reports\/monthly(\?|$)/).some((r) => r.path.includes("group=department")),
    ).toBe(true);
  });

  it("moves to the previous month", async () => {
    await app();
    await go("/attendance/report");
    await screen.findByTestId("att-report-row-E00002");
    await fireEvent.press(screen.getByTestId("att-report-prev"));
    await waitFor(() => expect(fake.calls("GET", /reports\/monthly(\?|$)/)).toHaveLength(2));
  });

  it("shares the CSV through the system share sheet", async () => {
    const share = jest.spyOn(Share, "share").mockResolvedValue({ action: "sharedAction" } as never);
    await app();
    await go("/attendance/report");
    await screen.findByTestId("att-report-row-E00002");
    await fireEvent.press(screen.getByTestId("att-report-share"));
    await waitFor(() => expect(share).toHaveBeenCalled());
    expect(share.mock.calls[0]?.[0]).toMatchObject({ message: fake.csv });
    expect(fake.calls("GET", /monthly\/export/)).toHaveLength(1);
  });

  it("says so when the report cannot be shared", async () => {
    await app();
    await go("/attendance/report");
    await screen.findByTestId("att-report-row-E00002");
    fake.fail.set("GET /api/v1/attendance/reports/monthly/export", {
      status: 403,
      body: { error: { code: "PERMISSION_DENIED", message: "No.", details: [], request_id: "r" } },
    });
    await fireEvent.press(screen.getByTestId("att-report-share"));
    expect(await screen.findByTestId("att-report-error")).toBeTruthy();
  });
});
