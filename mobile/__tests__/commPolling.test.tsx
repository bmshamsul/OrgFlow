/** A conversation keeps itself up to date by asking for what changed after a cursor, every five
 * seconds while the app is in the foreground and not at all in the background (DR-16). */
import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { AppState, Pressable, Text, View } from "react-native";

import { THREAD_POLL_MS, useThread } from "../src/comm/Messages";
import type { ChatMessage } from "../src/comm/model";
import { message } from "../test-support/commServer";

const mockLoad = jest.fn<(id: string, query: Record<string, unknown>) => Promise<unknown>>();
jest.mock("../src/comm/api", () => ({
  ...(jest.requireActual("../src/comm/api") as object),
  loadMessages: (id: string, query: Record<string, unknown>) => mockLoad(id, query),
}));
jest.mock("expo-router", () => ({
  ...(jest.requireActual("expo-router") as object),
  useLocalSearchParams: () => ({ id: "c1" }),
}));

const page = (results: unknown[], cursor: number, hasMore = false) => ({
  ok: true,
  data: { results, has_more: hasMore, cursor },
});
const msg = (id: string, seq: number, extra: Record<string, unknown> = {}) =>
  message({ id, seq, rev: seq, body: `text ${id}`, ...extra }) as unknown as ChatMessage;

function Probe() {
  const thread = useThread("c1");
  return (
    <View>
      <Text testID="loaded">{String(thread.loaded)}</Text>
      <Text testID="more">{String(thread.hasMore)}</Text>
      <Text testID="order">{thread.messages.map((m) => m.id).join(",")}</Text>
      {thread.messages.map((m) => (
        <Text key={m.id} testID={`m-${m.id}`}>
          {m.body}
        </Text>
      ))}
      <Pressable testID="older" onPress={() => void thread.older()} />
    </View>
  );
}

let listener: ((state: string) => void) | undefined;
let removed = 0;

beforeEach(() => {
  jest.useFakeTimers();
  mockLoad.mockReset();
  listener = undefined;
  removed = 0;
  Object.defineProperty(AppState, "currentState", { value: "active", configurable: true });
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

const tick = (ms: number) =>
  act(async () => {
    jest.advanceTimersByTime(ms);
  });

describe("the open conversation", () => {
  it("loads the latest messages, then asks for changes every five seconds", async () => {
    mockLoad.mockResolvedValueOnce(page([msg("a", 1), msg("b", 2)], 2));
    await render(<Probe />);
    await act(async () => {});
    expect(screen.getByTestId("order")).toHaveTextContent("a,b");
    expect(mockLoad).toHaveBeenCalledWith("c1", { limit: 50 });

    mockLoad.mockResolvedValueOnce(page([msg("c", 3)], 3));
    await tick(THREAD_POLL_MS);
    expect(mockLoad).toHaveBeenLastCalledWith("c1", { changed_since: 2, limit: 100 });
    expect(screen.getByTestId("order")).toHaveTextContent("a,b,c");

    // The cursor moved on: the next ask names it.
    mockLoad.mockResolvedValueOnce(page([], 3));
    await tick(THREAD_POLL_MS);
    expect(mockLoad).toHaveBeenLastCalledWith("c1", { changed_since: 3, limit: 100 });
  });

  it("polls a conversation that started empty and shows the first message that arrives", async () => {
    mockLoad.mockResolvedValueOnce(page([], 0));
    await render(<Probe />);
    await act(async () => {});
    expect(screen.getByTestId("order")).toHaveTextContent("");
    mockLoad.mockResolvedValueOnce(page([msg("a", 1)], 1));
    await tick(THREAD_POLL_MS);
    expect(mockLoad).toHaveBeenLastCalledWith("c1", { changed_since: 0, limit: 100 });
    expect(screen.getByTestId("order")).toHaveTextContent("a");
  });

  it("shows an edited or deleted message as it changed", async () => {
    mockLoad.mockResolvedValueOnce(page([msg("a", 1)], 1));
    await render(<Probe />);
    await act(async () => {});
    mockLoad.mockResolvedValueOnce(page([msg("a", 1, { body: "edited", rev: 2 })], 2));
    await tick(THREAD_POLL_MS);
    expect(screen.getByTestId("m-a")).toHaveTextContent("edited");
    expect(screen.getByTestId("order")).toHaveTextContent("a");
  });

  it("keeps asking while the server says there is more", async () => {
    mockLoad.mockResolvedValueOnce(page([msg("a", 1)], 1));
    await render(<Probe />);
    await act(async () => {});
    mockLoad
      .mockResolvedValueOnce(page([msg("b", 2)], 2, true))
      .mockResolvedValueOnce(page([msg("c", 3)], 3, false));
    await tick(THREAD_POLL_MS);
    expect(screen.getByTestId("order")).toHaveTextContent("a,b,c");
    expect(mockLoad).toHaveBeenCalledTimes(3);
    expect(mockLoad).toHaveBeenLastCalledWith("c1", { changed_since: 2, limit: 100 });
  });

  it("does not poll in the background and asks again when the app comes back", async () => {
    mockLoad.mockResolvedValueOnce(page([msg("a", 1)], 1));
    await render(<Probe />);
    await act(async () => {});
    mockLoad.mockResolvedValue(page([], 1));
    await act(async () => {
      listener?.("background");
    });
    await tick(THREAD_POLL_MS * 6);
    expect(mockLoad).toHaveBeenCalledTimes(1);
    await act(async () => {
      listener?.("active");
    });
    expect(mockLoad).toHaveBeenCalledTimes(2);
    await tick(THREAD_POLL_MS);
    expect(mockLoad).toHaveBeenCalledTimes(3);
  });

  it("never overlaps two polls", async () => {
    mockLoad.mockResolvedValueOnce(page([msg("a", 1)], 1));
    await render(<Probe />);
    await act(async () => {});
    let release: (v: unknown) => void = () => undefined;
    mockLoad.mockImplementationOnce(() => new Promise((resolve) => (release = resolve)));
    await tick(THREAD_POLL_MS * 3);
    expect(mockLoad).toHaveBeenCalledTimes(2);
    await act(async () => release(page([], 1)));
  });

  it("ignores the change to a message older than the part that is shown", async () => {
    mockLoad.mockResolvedValueOnce(page([msg("m5", 5), msg("m6", 6)], 6, true));
    await render(<Probe />);
    await act(async () => {});
    mockLoad.mockResolvedValueOnce(page([msg("m2", 2, { rev: 7 })], 7));
    await tick(THREAD_POLL_MS);
    expect(screen.getByTestId("order")).toHaveTextContent("m5,m6");
  });

  it("loads older messages before the first one shown", async () => {
    mockLoad.mockResolvedValueOnce(page([msg("m5", 5), msg("m6", 6)], 6, true));
    await render(<Probe />);
    await act(async () => {});
    expect(screen.getByTestId("more")).toHaveTextContent("true");
    mockLoad.mockResolvedValueOnce(page([msg("m3", 3), msg("m4", 4)], 6, false));
    await act(async () => {
      await fireEvent.press(screen.getByTestId("older"));
    });
    expect(mockLoad).toHaveBeenLastCalledWith("c1", { before: "m5", limit: 50 });
    expect(screen.getByTestId("order")).toHaveTextContent("m3,m4,m5,m6");
    expect(screen.getByTestId("more")).toHaveTextContent("false");
  });

  it("stops polling and removes its listener when the screen closes", async () => {
    mockLoad.mockResolvedValueOnce(page([msg("a", 1)], 1));
    const view = await render(<Probe />);
    await act(async () => {});
    await act(async () => {
      view.unmount();
    });
    await tick(THREAD_POLL_MS * 3);
    expect(mockLoad).toHaveBeenCalledTimes(1);
    expect(removed).toBeGreaterThan(0);
  });
});
