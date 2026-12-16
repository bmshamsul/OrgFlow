/** Push notifications on Android (DR-07): the build slot, registration, the switch in Me, sign-out,
 * and what a tap opens. The Expo and system modules are replaced; no network, no device. */
import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import * as Notifications from "expo-notifications";
import { renderRouter } from "expo-router/testing-library";
import { AppState, Linking } from "react-native";

import { pushBuild, routeForPush, unregisterDevice } from "../src/push/push";
import { SessionManager } from "../src/session";
import { FakeServer, memoryStorage, meBody } from "../test-support/fakeServer";

const mockSecure = new Map<string, string>();
jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(async (key: string) => mockSecure.get(key) ?? null),
  setItemAsync: jest.fn(async (key: string, value: string) => void mockSecure.set(key, value)),
  deleteItemAsync: jest.fn(async (key: string) => void mockSecure.delete(key)),
}));

let mockConfig: unknown = null;
jest.mock("expo-constants", () => {
  const actual = jest.requireActual("expo-constants") as { default: object };
  return {
    __esModule: true,
    ...actual,
    default: new Proxy(actual.default, {
      get: (target, key, receiver) =>
        key === "expoConfig" ? mockConfig : Reflect.get(target, key, receiver),
    }),
  };
});

let mockManager: SessionManager;
jest.mock("../src/defaultSession", () => ({
  createSessionManager: () => mockManager,
}));

const notifications = Notifications as unknown as {
  getPermissionsAsync: jest.Mock<() => Promise<unknown>>;
  requestPermissionsAsync: jest.Mock<() => Promise<unknown>>;
  getExpoPushTokenAsync: jest.Mock<(options: unknown) => Promise<unknown>>;
  getDevicePushTokenAsync: jest.Mock<() => Promise<unknown>>;
  addPushTokenListener: jest.Mock<(l: (t: unknown) => void) => unknown>;
  setNotificationChannelAsync: jest.Mock<(id: string, channel: unknown) => Promise<unknown>>;
  addNotificationResponseReceivedListener: jest.Mock<(l: (r: unknown) => void) => unknown>;
  getLastNotificationResponse: jest.Mock<() => unknown>;
};

const BASE = "https://orgflow.example.org";
const PROJECT = "4b8c1f64-9a3e-4d7a-8b1e-2c5d6e7f8a9b";
const TOKEN = "ExponentPushToken[testtesttesttest]"; // secret-scan: allow (fake)
const FCM_TOKEN = "fcm-native-token-1:APA91bExample"; // secret-scan: allow (fake)
const MODULES = [
  { key: "people", features: ["people.directory"] },
  { key: "notifications", features: ["notifications.in-app", "notifications.push"] },
];
let server: FakeServer;
let store: ReturnType<typeof memoryStorage>;
let devices: { method: string; path: string; body: unknown }[];
let order: string[];

function build(extra: Record<string, unknown> | null) {
  mockConfig = extra === null ? null : { name: "OrgFlow", slug: "orgflow", extra };
}
const CONFIGURED = { pushConfigured: true }; // the Firebase file only: no Expo project needed

async function app(modules = MODULES) {
  server.me = meBody({ modules });
  store.data.set("server", BASE);
  mockManager = new SessionManager({
    fetch: server.fetch as unknown as typeof fetch,
    storage: store.storage,
    beforeSignOut: async () => {
      order.push("before-sign-out");
      await unregisterDevice();
    },
  });
  await renderRouter("./app", { initialUrl: "/" });
  await screen.findByTestId("sign-in");
  await fireEvent.changeText(screen.getByTestId("email"), "ana@example.invalid");
  await fireEvent.changeText(screen.getByTestId("password"), "right password");
  await fireEvent.press(screen.getByTestId("sign-in"));
  await screen.findByTestId("home");
}

beforeEach(() => {
  mockSecure.clear();
  devices = [];
  order = [];
  server = new FakeServer();
  store = memoryStorage();
  server.routes.employees = () => [];
  server.override = (r) => {
    if (r.path === "/api/v1/notifications/devices" && r.method === "POST") {
      devices.push({ method: r.method, path: r.path, body: r.body });
      return {
        status: 200,
        body: {
          id: "d1",
          platform: "android",
          app_version: "0.1.0",
          last_seen_at: "2030-01-01T00:00:00Z",
          is_active: true,
        },
      };
    }
    if (/^\/api\/v1\/notifications\/devices\/[^/]+$/.test(r.path) && r.method === "DELETE") {
      devices.push({ method: r.method, path: r.path, body: null });
      order.push("delete-device");
      return { status: 204 };
    }
    if (r.path === "/api/v1/auth/logout") order.push("logout");
    if (r.path === "/api/v1/notifications/unread-count") return { status: 200, body: { count: 0 } };
    return undefined;
  };
  jest.spyOn(AppState, "addEventListener").mockImplementation((() => ({
    remove: () => undefined,
  })) as never);
  notifications.getPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: true });
  notifications.requestPermissionsAsync.mockReset();
  // Once the person allows it, the phone reports it as allowed.
  notifications.requestPermissionsAsync.mockImplementation(async () => {
    notifications.getPermissionsAsync.mockResolvedValue({ granted: true, canAskAgain: true });
    return { granted: true, canAskAgain: true };
  });
  notifications.getExpoPushTokenAsync.mockResolvedValue({ type: "expo", data: TOKEN });
  notifications.setNotificationChannelAsync.mockClear();
  notifications.getExpoPushTokenAsync.mockClear();
  notifications.getDevicePushTokenAsync.mockReset();
  notifications.getDevicePushTokenAsync.mockResolvedValue({ type: "android", data: FCM_TOKEN });
  notifications.addPushTokenListener.mockClear();
  notifications.getLastNotificationResponse.mockReturnValue(null);
  build(CONFIGURED);
});

afterEach(() => {
  jest.restoreAllMocks();
});

jest.setTimeout(20000);
const ASK_WAIT = { timeout: 4000 };
const goMe = async () => {
  await fireEvent.press(await screen.findByTestId("section-profile"));
  await screen.findByTestId("me");
};

describe("the build slot", () => {
  it("is configured by the credentials flag alone; the Expo project is optional", () => {
    build(null);
    expect(pushBuild()).toEqual({ projectId: null, configured: false });
    build({ eas: { projectId: PROJECT } });
    expect(pushBuild()).toEqual({ projectId: PROJECT, configured: false });
    build({ pushConfigured: true });
    expect(pushBuild()).toEqual({ projectId: null, configured: true });
    build({ eas: { projectId: PROJECT }, pushConfigured: true });
    expect(pushBuild()).toEqual({ projectId: PROJECT, configured: true });
  });
});

describe("Me > Notifications on this phone", () => {
  it("says push is not set up when the build has no credentials, and registers nothing", async () => {
    build({});
    mockSecure.set("orgflow.push.pref.u1", "on"); // even a remembered 'on' registers nothing
    await app();
    await goMe();
    expect(await screen.findByTestId("push-not-set-up")).toHaveTextContent(
      "Push notifications are not set up in this app build.",
    );
    expect(screen.queryByTestId("push-switch")).toBeNull();
    expect(notifications.getDevicePushTokenAsync).not.toHaveBeenCalled();
    expect(devices).toHaveLength(0);
  });

  it("says push is off for the organization when the feature is off", async () => {
    await app([
      { key: "people", features: ["people.directory"] },
      { key: "notifications", features: ["notifications.in-app"] },
    ]);
    await goMe();
    expect(await screen.findByTestId("push-off-org")).toBeTruthy();
    expect(devices).toHaveLength(0);
  });

  it("turns push on: system permission, native FCM token, registration, channel", async () => {
    await app();
    await goMe();
    await fireEvent(await screen.findByTestId("push-switch"), "valueChange", true);
    await waitFor(() => expect(devices.filter((d) => d.method === "POST")).toHaveLength(1));
    expect(notifications.requestPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(notifications.getDevicePushTokenAsync).toHaveBeenCalledTimes(1);
    expect(notifications.getExpoPushTokenAsync).not.toHaveBeenCalled(); // no project ID needed
    expect(notifications.setNotificationChannelAsync).toHaveBeenCalledWith(
      "orgflow",
      expect.objectContaining({ name: "OrgFlow" }),
    );
    expect(devices[0]?.body).toEqual({
      token: FCM_TOKEN,
      kind: "fcm",
      platform: "android",
      app_version: "0.1.0",
    });
    expect(mockSecure.get("orgflow.push.pref.u1")).toBe("on");
  });

  it("also registers an Expo token when the build has an Expo project", async () => {
    build({ eas: { projectId: PROJECT }, pushConfigured: true });
    notifications.getExpoPushTokenAsync.mockResolvedValue({ type: "expo", data: TOKEN });
    await app();
    await goMe();
    await fireEvent(await screen.findByTestId("push-switch"), "valueChange", true);
    await waitFor(() => expect(devices.filter((d) => d.method === "POST")).toHaveLength(2));
    expect(notifications.getExpoPushTokenAsync).toHaveBeenCalledWith({
      projectId: PROJECT,
      devicePushToken: { type: "android", data: FCM_TOKEN },
    });
    expect(devices.map((d) => (d.body as { kind: string }).kind)).toEqual(["fcm", "expo"]);
    expect(JSON.parse(mockSecure.get("orgflow.push.device") ?? "{}").ids).toEqual(["d1", "d1"]);
  });

  it("keeps the FCM registration when the optional Expo token fails", async () => {
    build({ eas: { projectId: PROJECT }, pushConfigured: true });
    notifications.getExpoPushTokenAsync.mockRejectedValue(new Error("no project"));
    await app();
    await goMe();
    await fireEvent(await screen.findByTestId("push-switch"), "valueChange", true);
    await waitFor(() => expect(mockSecure.has("orgflow.push.device")).toBe(true));
    expect(devices.filter((d) => d.method === "POST")).toHaveLength(1);
    expect(screen.queryByTestId("push-failed")).toBeNull();
  });

  it("turns push off: removes this phone from the server", async () => {
    mockSecure.set("orgflow.push.pref.u1", "on");
    notifications.getPermissionsAsync.mockResolvedValue({ granted: true, canAskAgain: true });
    await app();
    await goMe();
    await waitFor(() => expect(mockSecure.has("orgflow.push.device")).toBe(true));
    await fireEvent(await screen.findByTestId("push-switch"), "valueChange", false);
    await waitFor(() =>
      expect(devices.filter((d) => d.method === "DELETE").map((d) => d.path)).toEqual([
        "/api/v1/notifications/devices/d1",
      ]),
    );
    expect(mockSecure.get("orgflow.push.pref.u1")).toBe("off");
  });

  it("explains when the phone blocks notifications", async () => {
    notifications.getPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: false });
    await app();
    await goMe();
    await fireEvent(await screen.findByTestId("push-switch"), "valueChange", true);
    expect(await screen.findByTestId("push-blocked-settings")).toHaveTextContent(
      "Notifications are blocked for OrgFlow in Android settings",
    );
    expect(devices).toHaveLength(0);
  });

  it("offers the app's system settings when blocked, and checks again on resume", async () => {
    const handlers: ((state: string) => void)[] = [];
    jest.spyOn(AppState, "addEventListener").mockImplementation(((
      _type: string,
      handler: (state: string) => void,
    ) => {
      handlers.push(handler);
      return { remove: () => undefined };
    }) as never);
    const openSettings = jest.spyOn(Linking, "openSettings").mockResolvedValue(undefined);
    notifications.getPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: false });
    await app();
    await goMe();
    await fireEvent.press(await screen.findByTestId("push-open-settings"));
    expect(openSettings).toHaveBeenCalledTimes(1);
    // The person allows notifications in Android settings and comes back.
    notifications.getPermissionsAsync.mockResolvedValue({ granted: true, canAskAgain: true });
    await act(async () => {
      for (const handler of handlers) handler("active");
    });
    await waitFor(() => expect(screen.queryByTestId("push-blocked-settings")).toBeNull());
    expect(screen.getByTestId("push-switch")).toBeTruthy();
  });

  it("shows a failure when the token cannot be fetched, and keeps working", async () => {
    notifications.getPermissionsAsync.mockResolvedValue({ granted: true, canAskAgain: true });
    notifications.getDevicePushTokenAsync.mockRejectedValue(new Error("SERVICE_NOT_AVAILABLE"));
    await app();
    await goMe();
    await fireEvent(await screen.findByTestId("push-switch"), "valueChange", true);
    expect(await screen.findByTestId("push-failed")).toBeTruthy();
  });
});

describe("registration", () => {
  it("refreshes the registration at app start when the person turned push on", async () => {
    mockSecure.set("orgflow.push.pref.u1", "on");
    notifications.getPermissionsAsync.mockResolvedValue({ granted: true, canAskAgain: true });
    await app();
    await waitFor(() => expect(devices.filter((d) => d.method === "POST")).toHaveLength(1));
  });

  it("registers again when Firebase issues a new token", async () => {
    mockSecure.set("orgflow.push.pref.u1", "on");
    notifications.getPermissionsAsync.mockResolvedValue({ granted: true, canAskAgain: true });
    await app();
    await waitFor(() => expect(devices.filter((d) => d.method === "POST")).toHaveLength(1));
    const listener = notifications.addPushTokenListener.mock.calls.at(-1)?.[0];
    expect(listener).toBeDefined();
    notifications.getDevicePushTokenAsync.mockResolvedValue({ type: "android", data: "new-token" });
    await act(async () => listener?.({ type: "android", data: "new-token" }));
    await waitFor(() => expect(devices.filter((d) => d.method === "POST")).toHaveLength(2));
    expect((devices[1]?.body as { token: string }).token).toBe("new-token");
  });

  it("does not loop when asking for the token fires the token listener, as Android does", async () => {
    mockSecure.set("orgflow.push.pref.u1", "on");
    notifications.getPermissionsAsync.mockResolvedValue({ granted: true, canAskAgain: true });
    // The native code resolves the promise and then emits the token event, on every call.
    notifications.getDevicePushTokenAsync.mockImplementation(async () => {
      const token = { type: "android", data: FCM_TOKEN };
      const listener = notifications.addPushTokenListener.mock.calls.at(-1)?.[0];
      queueMicrotask(() => listener?.(token));
      return token;
    });
    await app();
    await waitFor(() => expect(devices.filter((d) => d.method === "POST")).toHaveLength(1));
    for (let i = 0; i < 10; i++) await act(async () => {});
    expect(devices.filter((d) => d.method === "POST")).toHaveLength(1);
    expect(notifications.getDevicePushTokenAsync).toHaveBeenCalledTimes(1);
    // A real refresh registers once more, and still asks the system for nothing.
    const listener = notifications.addPushTokenListener.mock.calls.at(-1)?.[0];
    await act(async () => listener?.({ type: "android", data: "refreshed-token" }));
    await waitFor(() => expect(devices.filter((d) => d.method === "POST")).toHaveLength(2));
    expect(notifications.getDevicePushTokenAsync).toHaveBeenCalledTimes(1);
    await act(async () => listener?.({ type: "android", data: "refreshed-token" }));
    expect(devices.filter((d) => d.method === "POST")).toHaveLength(2);
  });

  it("hands the native token to Expo so it is not fetched twice", async () => {
    build({ pushConfigured: true, eas: { projectId: PROJECT } });
    mockSecure.set("orgflow.push.pref.u1", "on");
    notifications.getPermissionsAsync.mockResolvedValue({ granted: true, canAskAgain: true });
    await app();
    await waitFor(() => expect(notifications.getExpoPushTokenAsync).toHaveBeenCalled());
    expect(notifications.getExpoPushTokenAsync.mock.calls[0]?.[0]).toMatchObject({
      projectId: PROJECT,
      devicePushToken: { data: FCM_TOKEN },
    });
  });

  it("ignores a new token for a person who has not turned push on", async () => {
    await app();
    await act(async () => {});
    const listener = notifications.addPushTokenListener.mock.calls.at(-1)?.[0];
    await act(async () => listener?.({ type: "android", data: "new-token" }));
    expect(devices).toHaveLength(0);
  });

  it("stops watching for new tokens when the person signs out", async () => {
    const remove = jest.fn();
    notifications.addPushTokenListener.mockReturnValue({ remove });
    await app();
    await goMe();
    await fireEvent.press(await screen.findByTestId("sign-out"));
    await screen.findByTestId("sign-in");
    expect(remove).toHaveBeenCalled();
  });

  it("explains once right after sign-in, then asks the system only when the person agrees", async () => {
    await app();
    expect(await screen.findByTestId("push-ask", {}, ASK_WAIT)).toBeTruthy();
    expect(notifications.requestPermissionsAsync).not.toHaveBeenCalled(); // explanation first
    await fireEvent.press(screen.getByTestId("push-ask-confirm"));
    await waitFor(() => expect(devices.filter((d) => d.method === "POST")).toHaveLength(1));
    expect(notifications.requestPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(mockSecure.get("orgflow.push.pref.u1")).toBe("on");
  });

  it("waits a moment so Home renders first", async () => {
    await app();
    expect(screen.getByTestId("home")).toBeTruthy();
    expect(screen.queryByTestId("push-ask")).toBeNull();
    expect(await screen.findByTestId("push-ask", {}, ASK_WAIT)).toBeTruthy();
  });

  it("remembers 'not now', asks the system nothing, and never asks again by itself", async () => {
    await app();
    await fireEvent.press(await screen.findByTestId("push-ask-cancel", {}, ASK_WAIT));
    expect(mockSecure.get("orgflow.push.pref.u1")).toBe("off");
    expect(notifications.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(devices).toHaveLength(0);
    // The switch in Me still works.
    await goMe();
    await fireEvent(await screen.findByTestId("push-switch"), "valueChange", true);
    await waitFor(() => expect(devices.filter((d) => d.method === "POST")).toHaveLength(1));
    expect(notifications.requestPermissionsAsync).toHaveBeenCalledTimes(1);
  });

  it("skips the explanation when Android will not ask again", async () => {
    notifications.getPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: false });
    await app();
    await act(async () => {
      jest.advanceTimersByTime(1300); // expo-router's test renderer fakes timers
    });
    expect(screen.queryByTestId("push-ask")).toBeNull();
  });

  it("does not ask a person who already decided", async () => {
    mockSecure.set("orgflow.push.pref.u1", "off");
    await app();
    await act(async () => {
      jest.advanceTimersByTime(1300); // expo-router's test renderer fakes timers
    });
    expect(screen.queryByTestId("push-ask")).toBeNull();
  });

  it("never asks when push is not set up in this build", async () => {
    build({});
    await app();
    await act(async () => {
      jest.advanceTimersByTime(1300); // expo-router's test renderer fakes timers
    });
    expect(screen.queryByTestId("push-ask")).toBeNull();
  });
});

describe("sign out", () => {
  it("removes every registration of this phone, FCM and Expo, before the session ends", async () => {
    build({ eas: { projectId: PROJECT }, pushConfigured: true });
    notifications.getExpoPushTokenAsync.mockResolvedValue({ type: "expo", data: TOKEN });
    let next = 0;
    const previous = server.override;
    server.override = (r) =>
      r.path === "/api/v1/notifications/devices" && r.method === "POST"
        ? (devices.push({ method: r.method, path: r.path, body: r.body }),
          {
            status: 200,
            body: {
              id: `d${++next}`,
              kind: "fcm",
              platform: "android",
              app_version: "0.1.0",
              last_seen_at: "2030-01-01T00:00:00Z",
              is_active: true,
            },
          })
        : previous?.(r);
    mockSecure.set("orgflow.push.pref.u1", "on");
    notifications.getPermissionsAsync.mockResolvedValue({ granted: true, canAskAgain: true });
    await app();
    await goMe();
    await waitFor(() => expect(mockSecure.has("orgflow.push.device")).toBe(true));
    await fireEvent.press(await screen.findByTestId("sign-out"));
    await waitFor(() => expect(order).toContain("logout"));
    expect(devices.filter((d) => d.method === "DELETE").map((d) => d.path)).toEqual([
      "/api/v1/notifications/devices/d1",
      "/api/v1/notifications/devices/d2",
    ]);
  });

  it("removes this phone from push before the session is revoked", async () => {
    mockSecure.set("orgflow.push.pref.u1", "on");
    notifications.getPermissionsAsync.mockResolvedValue({ granted: true, canAskAgain: true });
    await app();
    await goMe();
    await waitFor(() => expect(mockSecure.has("orgflow.push.device")).toBe(true));
    await fireEvent.press(await screen.findByTestId("sign-out"));
    await waitFor(() => expect(order).toContain("logout"));
    expect(order).toEqual(["before-sign-out", "delete-device", "logout"]);
    expect(mockSecure.has("orgflow.push.device")).toBe(false);
  });

  it("still signs out when removing the device fails", async () => {
    mockSecure.set("orgflow.push.device", JSON.stringify({ id: "gone", userId: "u1" }));
    const previous = server.override;
    server.override = (r) =>
      r.method === "DELETE" && r.path.includes("/devices/")
        ? { status: 500, body: { error: { code: "SERVER_ERROR", message: "x", details: [] } } }
        : previous?.(r);
    await app();
    await goMe();
    await fireEvent.press(await screen.findByTestId("sign-out"));
    await screen.findByTestId("sign-in");
    expect(server.requests.some((r) => r.path === "/api/v1/auth/logout")).toBe(true);
  });
});

describe("tapping a message", () => {
  it("opens the linked screen of an app path", () => {
    expect(routeForPush({ link: "/approvals/a1" })).toBe("/approval/a1");
    expect(routeForPush({ link: "/leave/applications/l9" })).toBe("/leave/application/l9");
    expect(routeForPush({ link: "/attendance/corrections/c2" })).toBe("/attendance/correction/c2");
  });

  it("opens the notification list for anything else", () => {
    for (const link of ["https://evil.example/x", "//evil.example", "/unknown/page", "", 5, null])
      expect(routeForPush({ link })).toBe("/notifications");
    expect(routeForPush(null)).toBe("/notifications");
    expect(routeForPush(undefined)).toBe("/notifications");
  });
});
