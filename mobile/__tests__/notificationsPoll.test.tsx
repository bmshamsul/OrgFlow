/** The unread count: read on mount, every 60 seconds in the foreground, and when the app resumes. */
import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { act, render, screen } from "@testing-library/react-native";
import { AppState, Text } from "react-native";

import { POLL_MS, UnreadProvider, useUnread } from "../src/notifications/Unread";

const mockCount = jest.fn(async () => ({ data: { count: 3 }, response: { ok: true } }));
jest.mock("@orgflow/api-client", () => ({ notificationsUnreadCount: () => mockCount() }));
let mockMe: unknown = null;
jest.mock("../src/SessionContext", () => ({ useSession: () => ({ me: mockMe }) }));

function Probe() {
  const { count } = useUnread();
  return <Text testID="count">{String(count)}</Text>;
}

const on = { modules: [{ key: "notifications", features: ["notifications.in-app"] }] };
let listener: ((state: string) => void) | undefined;
let removed = 0;

beforeEach(() => {
  jest.useFakeTimers();
  mockCount.mockClear();
  mockMe = on;
  removed = 0;
  listener = undefined;
  jest.spyOn(AppState, "addEventListener").mockImplementation(((
    _event: string,
    fn: (state: string) => void,
  ) => {
    listener = fn;
    return { remove: () => void (removed += 1) };
  }) as never);
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe("UnreadProvider", () => {
  it("reads the count on mount and every 60 seconds", async () => {
    Object.defineProperty(AppState, "currentState", { value: "active", configurable: true });
    await render(
      <UnreadProvider>
        <Probe />
      </UnreadProvider>,
    );
    await act(async () => {});
    expect(mockCount).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("count")).toHaveTextContent("3");
    await act(async () => {
      jest.advanceTimersByTime(POLL_MS);
    });
    expect(mockCount).toHaveBeenCalledTimes(2);
    await act(async () => {
      jest.advanceTimersByTime(POLL_MS * 2);
    });
    expect(mockCount).toHaveBeenCalledTimes(4);
  });

  it("stops polling in the background and reads again on resume", async () => {
    Object.defineProperty(AppState, "currentState", { value: "active", configurable: true });
    await render(
      <UnreadProvider>
        <Probe />
      </UnreadProvider>,
    );
    await act(async () => {});
    await act(async () => {
      listener?.("background");
      jest.advanceTimersByTime(POLL_MS * 3);
    });
    expect(mockCount).toHaveBeenCalledTimes(1);
    await act(async () => {
      listener?.("active");
    });
    expect(mockCount).toHaveBeenCalledTimes(2);
    await act(async () => {
      jest.advanceTimersByTime(POLL_MS);
    });
    expect(mockCount).toHaveBeenCalledTimes(3);
  });

  it("does nothing while the notifications feature is off, and cleans up", async () => {
    mockMe = { modules: [] };
    const view = await render(
      <UnreadProvider>
        <Probe />
      </UnreadProvider>,
    );
    await act(async () => {
      jest.advanceTimersByTime(POLL_MS * 2);
    });
    expect(mockCount).not.toHaveBeenCalled();
    expect(screen.getByTestId("count")).toHaveTextContent("0");
    view.unmount();
  });

  it("removes its AppState listener when it unmounts", async () => {
    Object.defineProperty(AppState, "currentState", { value: "active", configurable: true });
    const view = await render(
      <UnreadProvider>
        <Probe />
      </UnreadProvider>,
    );
    await act(async () => {});
    await act(async () => {
      view.unmount();
    });
    expect(removed).toBe(1);
  });
});
