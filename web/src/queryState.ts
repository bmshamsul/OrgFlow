import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";

/**
 * List state in the address (PO decision 2026-12-24, M10): filters, search, sort and page survive
 * Back, reload and a shared link. Writes go through the functional form of setSearchParams so
 * several changes in one event compose. Any key other than "page" resets "page" to 1.
 */
const PAGE = "page";

/**
 * Two lists on one page keep their state under prefixed keys ("pay.status", "pay.page"). A change
 * to a key resets the page of its own list only: the page key shares the key's prefix.
 */
const pageKeyOf = (key: string) => {
  const dot = key.lastIndexOf(".");
  return dot < 0 ? PAGE : `${key.slice(0, dot + 1)}${PAGE}`;
};

// Several writes in one event (a filter, then the page) must build on each other; the router
// reads the address once per render, so the not yet rendered result is kept until the microtask.
let pending: URLSearchParams | null = null;

type SetParams = ReturnType<typeof useSearchParams>[1];

function commit(
  setParams: SetParams,
  current: URLSearchParams,
  change: (base: URLSearchParams) => URLSearchParams,
  replace: boolean,
): void {
  const base = pending ?? current;
  const next = change(base);
  // Nothing changed (for example "page 1" while on page 1): no new history entry.
  if (next.toString() === base.toString()) return;
  if (pending === null) queueMicrotask(() => (pending = null));
  pending = next;
  setParams(next, { replace });
}

function write(
  params: URLSearchParams,
  key: string,
  value: string,
  fallback: string,
): URLSearchParams {
  const next = new URLSearchParams(params);
  if (value === fallback || value === "") next.delete(key);
  else next.set(key, value);
  const pageKey = pageKeyOf(key);
  if (key !== pageKey) next.delete(pageKey);
  return next;
}

export function useQueryState<T extends string = string>(
  key: string,
  fallback: string,
  options: { replace?: boolean } = {},
): [T, (value: T | ((current: T) => T)) => void] {
  const [params, setParams] = useSearchParams();
  const value = (params.get(key) ?? fallback) as T;
  const current = useRef(value);
  const latest = useRef(params);
  useEffect(() => {
    current.current = value;
    latest.current = params;
  });
  const replace = options.replace ?? false;
  const set = useCallback(
    (next: T | ((current: T) => T)) => {
      const resolved = typeof next === "function" ? next(current.current) : next;
      current.current = resolved;
      commit(setParams, latest.current, (prev) => write(prev, key, resolved, fallback), replace);
    },
    [fallback, key, replace, setParams],
  );
  return [value, set];
}

/** The page number (1 based). Changing the page pushes a history entry. A list that shares its
 * page with another on the same page passes a prefix such as "paid.". */
export function useQueryPage(
  prefix = "",
): [number, (page: number | ((current: number) => number)) => void] {
  const [raw, setRaw] = useQueryState<string>(`${prefix}${PAGE}`, "1");
  const parsed = Number.parseInt(raw, 10);
  const page = Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
  const set = useCallback(
    (next: number | ((current: number) => number)) =>
      setRaw((prev) => {
        const base = Number.parseInt(prev, 10);
        const was = Number.isFinite(base) && base > 0 ? base : 1;
        return String(typeof next === "function" ? next(was) : next);
      }),
    [setRaw],
  );
  return [page, set];
}

/**
 * A search box: the typed text is immediate, the address follows 300 ms later with `replace`, so
 * typing does not fill the history. Back or a pasted link puts the address text into the box.
 */
export function useQuerySearch(key = "q", delay = 300): [string, (value: string) => void] {
  const [params, setParams] = useSearchParams();
  const fromUrl = params.get(key) ?? "";
  const [text, setText] = useState(fromUrl);
  const written = useRef(fromUrl);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const latest = useRef(params);
  useEffect(() => {
    latest.current = params;
  });
  useEffect(() => {
    if (fromUrl !== written.current) {
      written.current = fromUrl;
      setText(fromUrl);
    }
  }, [fromUrl]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const change = useCallback(
    (value: string) => {
      setText(value);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        written.current = value;
        commit(setParams, latest.current, (prev) => write(prev, key, value, ""), true);
      }, delay);
    },
    [delay, key, setParams],
  );
  return [text, change];
}
