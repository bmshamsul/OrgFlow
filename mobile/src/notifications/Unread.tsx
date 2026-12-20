/** The unread notification count, shared by the bell and the notifications screen. It is read
 * when the app opens, every 60 seconds while the app is in the foreground and when the app comes
 * back to the foreground. No push: this is polling only. */
import {
  notificationsList,
  notificationsRead,
  notificationsUnreadCount,
} from "@orgflow/api-client";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { AppState } from "react-native";

import { call } from "../admin/api";
import { notificationsOn } from "../features";
import { useSession } from "../SessionContext";

export const POLL_MS = 60_000;

type Unread = { count: number; refresh: () => void; adjust: (delta: number) => void };

const Context = createContext<Unread>({
  count: 0,
  refresh: () => undefined,
  adjust: () => undefined,
});

export function UnreadProvider({ children }: { children: ReactNode }) {
  const { me } = useSession();
  const enabled = notificationsOn(me);
  const [count, setCount] = useState(0);

  const refresh = useCallback(() => {
    if (!enabled) return;
    void call(notificationsUnreadCount()).then((r) => {
      if (r.ok) setCount(r.data.count);
    });
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return undefined;
    let timer: ReturnType<typeof setInterval> | null = null;
    const start = () => {
      if (timer === null) timer = setInterval(refresh, POLL_MS);
    };
    const stop = () => {
      if (timer !== null) clearInterval(timer);
      timer = null;
    };
    refresh();
    if (AppState.currentState === "active") start();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        refresh();
        start();
      } else stop();
    });
    return () => {
      stop();
      subscription.remove();
    };
  }, [enabled, refresh]);

  const value = useMemo<Unread>(
    () => ({
      count: enabled ? count : 0,
      refresh,
      adjust: (delta) => setCount((n) => Math.max(0, n + delta)),
    }),
    [count, enabled, refresh],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export const useUnread = (): Unread => useContext(Context);

/**
 * Marks the person's unread notifications that point at `link` as read (opening an announcement
 * from the menu would otherwise leave its notification counting in the bell). True when any changed.
 */
export async function markNotificationsReadForLink(link: string): Promise<boolean> {
  const unread = await call(notificationsList({ query: { unread: true, page_size: 100 } }));
  if (!unread.ok) return false;
  const ids = unread.data.results.filter((n) => n.link === link).map((n) => n.id);
  await Promise.all(ids.map((id) => call(notificationsRead({ path: { notification_id: id } }))));
  return ids.length > 0;
}
