import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useQueryPage, useQuerySearch, useQueryState } from "./queryState";

function wrapper(initial: string) {
  return ({ children }: { children: ReactNode }) => (
    <MemoryRouter initialEntries={[initial]}>{children}</MemoryRouter>
  );
}

function useAll() {
  return {
    state: useQueryState("status", ""),
    page: useQueryPage(),
    search: useQuerySearch("q"),
    where: useLocation(),
  };
}

describe("list state in the address", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("reads the initial state from the address", () => {
    const { result } = renderHook(useAll, { wrapper: wrapper("/x?status=open&page=3&q=ann") });
    expect(result.current.state[0]).toBe("open");
    expect(result.current.page[0]).toBe(3);
    expect(result.current.search[0]).toBe("ann");
  });

  it("resets the page when a filter changes and keeps defaults out of the address", () => {
    const { result } = renderHook(useAll, { wrapper: wrapper("/x?page=4") });
    act(() => result.current.state[1]("open"));
    expect(result.current.where.search).toBe("?status=open");
    expect(result.current.page[0]).toBe(1);
    act(() => result.current.state[1](""));
    expect(result.current.where.search).toBe("");
  });

  it("composes a filter and a page written in the same event", () => {
    const { result } = renderHook(useAll, { wrapper: wrapper("/x") });
    act(() => {
      result.current.state[1]("open");
      result.current.page[1](2);
    });
    expect(result.current.where.search).toBe("?status=open&page=2");
  });

  it("writes the search 300 ms after the last keystroke", () => {
    const { result } = renderHook(useAll, { wrapper: wrapper("/x") });
    act(() => result.current.search[1]("a"));
    act(() => result.current.search[1]("ab"));
    expect(result.current.search[0]).toBe("ab");
    expect(result.current.where.search).toBe("");
    act(() => {
      vi.advanceTimersByTime(299);
    });
    expect(result.current.where.search).toBe("");
    act(() => {
      vi.advanceTimersByTime(2);
    });
    expect(result.current.where.search).toBe("?q=ab");
  });
});

describe("two lists on one page", () => {
  function useTwo() {
    return {
      pay: useQueryPage("pay."),
      paid: useQueryPage("paid."),
      status: useQueryState("paid.status", ""),
      where: useLocation(),
    };
  }
  it("keeps each list's page under its own key and resets only its own page", () => {
    const { result } = renderHook(useTwo, { wrapper: wrapper("/x?pay.page=2&paid.page=3") });
    expect(result.current.pay[0]).toBe(2);
    expect(result.current.paid[0]).toBe(3);
    act(() => result.current.status[1]("done"));
    expect(result.current.paid[0]).toBe(1);
    expect(result.current.pay[0]).toBe(2);
    expect(result.current.where.search).toBe("?pay.page=2&paid.status=done");
    act(() => result.current.paid[1](4));
    expect(result.current.where.search).toBe("?pay.page=2&paid.status=done&paid.page=4");
  });
});

describe("history", () => {
  it("adds no entry when nothing changes", () => {
    function useCount() {
      const where = useLocation();
      return { page: useQueryPage(), key: where.key };
    }
    const { result } = renderHook(useCount, { wrapper: wrapper("/x") });
    const first = result.current.key;
    act(() => result.current.page[1](1));
    expect(result.current.key).toBe(first);
    act(() => result.current.page[1](2));
    expect(result.current.key).not.toBe(first);
  });
});
