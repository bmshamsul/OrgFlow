/** A list that loads page by page ("Load more"): by page number (users) or by cursor (audit log,
 * login history). Changing ``key`` starts again; ``reload`` refetches the first page. */
import { useCallback, useEffect, useRef, useState } from "react";

import type { Outcome } from "./api";

export type FeedPage<T, C> = { rows: T[]; next: C | null; count?: number };

export type Feed<T> = {
  rows: T[];
  /** Total matching rows when the server says (page-numbered lists). */
  count: number | null;
  /** The first page is loading. */
  loading: boolean;
  loadingMore: boolean;
  failed: boolean;
  hasMore: boolean;
  more: () => void;
  reload: () => void;
};

export function useFeed<T, C>(
  load: (cursor: C | null) => Promise<Outcome<FeedPage<T, C>>>,
  key: string,
  enabled = true,
): Feed<T> {
  const [nonce, setNonce] = useState(0);
  const [state, setState] = useState<{
    token: string | null;
    rows: T[];
    next: C | null;
    count: number | null;
    failed: boolean;
  }>({ token: null, rows: [], next: null, count: null, failed: false });
  const [loadingMore, setLoadingMore] = useState(false);
  const ticket = useRef(0);
  const token = `${key}#${nonce}`;
  // The latest ``load`` (it closes over the filters) without making it an effect dependency.
  const latest = useRef(load);
  useEffect(() => {
    latest.current = load;
  });

  useEffect(() => {
    if (!enabled) return;
    const mine = ++ticket.current;
    void latest.current(null).then((outcome) => {
      if (mine !== ticket.current) return;
      setLoadingMore(false);
      setState(
        outcome.ok
          ? {
              token,
              rows: outcome.data.rows,
              next: outcome.data.next,
              count: outcome.data.count ?? null,
              failed: false,
            }
          : { token, rows: [], next: null, count: null, failed: true },
      );
    });
  }, [token, enabled]);

  const more = () => {
    if (state.next === null || loadingMore || state.token !== token) return;
    const mine = ticket.current;
    setLoadingMore(true);
    void latest.current(state.next).then((outcome) => {
      if (mine !== ticket.current) return;
      setLoadingMore(false);
      if (outcome.ok)
        setState((s) => ({
          ...s,
          rows: [...s.rows, ...outcome.data.rows],
          next: outcome.data.next,
          failed: false,
        }));
      else setState((s) => ({ ...s, failed: true }));
    });
  };

  return {
    rows: state.rows,
    count: state.count,
    loading: enabled && state.token !== token,
    loadingMore,
    failed: state.failed,
    hasMore: state.next !== null,
    more,
    reload: useCallback(() => setNonce((n) => n + 1), []),
  };
}
