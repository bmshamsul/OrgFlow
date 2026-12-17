/** Tapping a push message opens the screen it links to (only app paths), whether the app was
 * running or was started by the tap. */
import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { act, render, waitFor } from "@testing-library/react-native";
import * as Notifications from "expo-notifications";
import { router } from "expo-router";

import { PushRegistration } from "../src/push/PushRegistration";

jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));
jest.mock("../src/SessionContext", () => ({
  useSession: () => ({
    me: {
      user: { id: "u1" },
      modules: [{ key: "notifications", features: ["notifications.push"] }],
    },
  }),
}));

const notifications = Notifications as unknown as {
  addNotificationResponseReceivedListener: jest.Mock<(l: (r: unknown) => void) => unknown>;
  addNotificationReceivedListener: jest.Mock<(l: () => void) => unknown>;
  getLastNotificationResponse: jest.Mock<() => unknown>;
  setNotificationHandler: jest.Mock;
};

const response = (id: string, link: unknown) => ({
  notification: { request: { identifier: id, content: { data: { link } } } },
});

let push: jest.SpiedFunction<typeof router.push>;
beforeEach(() => {
  push = jest.spyOn(router, "push").mockImplementation(() => undefined);
  notifications.getLastNotificationResponse.mockReturnValue(null);
  notifications.addNotificationResponseReceivedListener.mockClear();
});
afterEach(() => {
  jest.restoreAllMocks();
});

const tapListener = () =>
  notifications.addNotificationResponseReceivedListener.mock.calls.at(-1)?.[0] as (
    r: unknown,
  ) => void;

describe("a tapped push message", () => {
  it("installs a handler that shows messages that arrive while the app is open", async () => {
    await render(<PushRegistration />);
    await act(async () => {});
    expect(notifications.setNotificationHandler).toHaveBeenCalled();
    const handler = notifications.setNotificationHandler.mock.calls.at(-1)?.[0] as {
      handleNotification: () => Promise<Record<string, boolean>>;
    };
    expect(await handler.handleNotification()).toMatchObject({
      shouldShowBanner: true,
      shouldShowList: true,
    });
  });

  it("opens the linked screen when the app is running", async () => {
    await render(<PushRegistration />);
    await act(async () => tapListener()(response("n1", "/leave/applications/l1")));
    expect(push).toHaveBeenCalledWith("/leave/application/l1");
  });

  it("opens the linked screen when the tap started the app", async () => {
    notifications.getLastNotificationResponse.mockReturnValue(response("n0", "/approvals/a1"));
    await render(<PushRegistration />);
    await waitFor(() => expect(push).toHaveBeenCalledWith("/approval/a1"));
  });

  it("opens the conversation a message push names, running or started by the tap", async () => {
    await render(<PushRegistration />);
    await act(async () => tapListener()(response("c1", "/messaging/conv-1")));
    expect(push).toHaveBeenCalledWith("/messages/conv-1");
    await act(async () => tapListener()(response("c2", "/announcements/a7")));
    expect(push).toHaveBeenCalledWith("/announcement/a7");
    await act(async () => tapListener()(response("c3", "/calendar/events/e5")));
    expect(push).toHaveBeenCalledWith("/calendar/event/e5");
  });

  it("opens the conversation when the tap started the app", async () => {
    notifications.getLastNotificationResponse.mockReturnValue(response("n9", "/messaging/conv-2"));
    await render(<PushRegistration />);
    await waitFor(() => expect(push).toHaveBeenCalledWith("/messages/conv-2"));
  });

  it("follows one tap once", async () => {
    await render(<PushRegistration />);
    await act(async () => tapListener()(response("n1", "/approvals/a1")));
    await act(async () => tapListener()(response("n1", "/approvals/a1")));
    expect(push).toHaveBeenCalledTimes(1);
  });

  it("opens the notification list for a link that is not a known app path", async () => {
    await render(<PushRegistration />);
    for (const [i, link] of ["https://evil.example/x", "//evil.example", "/nowhere", 7].entries())
      await act(async () => tapListener()(response(`x${i}`, link)));
    expect(push.mock.calls.every(([to]) => to === "/notifications")).toBe(true);
    expect(push).toHaveBeenCalledTimes(4);
  });
});
