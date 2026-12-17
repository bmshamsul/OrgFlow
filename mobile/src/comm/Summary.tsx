/** The unread counts of Phase 7 (messages, announcements, invitations), shared by Home, the Me
 * tab and the lists. Read when the signed-in area opens, every 15 seconds while the app is in the
 * foreground (messages) and every minute (announcements, invitations), and when the app comes
 * back to the foreground. Polling only: a push message just wakes the phone (DR-16). */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AppState } from "react-native";

import { useSession } from "../SessionContext";
import { commAccess } from "./access";
import { loadAnnouncementsSummary, loadInvitations, loadMessagingSummary } from "./api";

export const SUMMARY_POLL_MS = 15_000;
const SLOW_EVERY = 4;

type Summary = {
  messages: number;
  announcements: number;
  toAcknowledge: number;
  invitations: number;
  refresh: () => void;
};

const Context = createContext<Summary>({
  messages: 0,
  announcements: 0,
  toAcknowledge: 0,
  invitations: 0,
  refresh: () => undefined,
});

export function CommSummaryProvider({ children }: { children: ReactNode }) {
  const { me } = useSession();
  const access = commAccess(me);
  const [counts, setCounts] = useState({
    messages: 0,
    announcements: 0,
    toAcknowledge: 0,
    invitations: 0,
  });
  const tick = useRef(0);
  const { messages, announcements, invitations } = access;

  const run = useCallback(
    (slow: boolean) => {
      if (messages)
        void loadMessagingSummary().then((r) => {
          if (r.ok) setCounts((c) => ({ ...c, messages: r.data.unread_messages }));
        });
      if (slow && announcements)
        void loadAnnouncementsSummary().then((r) => {
          if (r.ok)
            setCounts((c) => ({
              ...c,
              announcements: r.data.unread,
              toAcknowledge: r.data.to_acknowledge,
            }));
        });
      if (slow && invitations)
        void loadInvitations("pending", 1).then((r) => {
          if (r.ok) setCounts((c) => ({ ...c, invitations: r.data.count }));
        });
    },
    [messages, announcements, invitations],
  );
  const refresh = useCallback(() => run(true), [run]);

  useEffect(() => {
    if (!messages && !announcements && !invitations) return undefined;
    let timer: ReturnType<typeof setInterval> | null = null;
    const start = () => {
      if (timer !== null) return;
      timer = setInterval(() => {
        tick.current += 1;
        run(tick.current % SLOW_EVERY === 0);
      }, SUMMARY_POLL_MS);
    };
    const stop = () => {
      if (timer !== null) clearInterval(timer);
      timer = null;
    };
    run(true);
    if (AppState.currentState === "active") start();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        run(true);
        start();
      } else stop();
    });
    return () => {
      stop();
      subscription.remove();
    };
  }, [messages, announcements, invitations, run]);

  const value = useMemo<Summary>(
    () => ({
      messages: messages ? counts.messages : 0,
      announcements: announcements ? counts.announcements : 0,
      toAcknowledge: announcements ? counts.toAcknowledge : 0,
      invitations: invitations ? counts.invitations : 0,
      refresh,
    }),
    [counts, messages, announcements, invitations, refresh],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export const useCommSummary = (): Summary => useContext(Context);
