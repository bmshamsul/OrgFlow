import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";

import { setDisplayZone } from "./admin/auditFormat";
import { createSessionManager } from "./defaultSession";
import type { SessionManager, SessionState } from "./session";

const Context = createContext<SessionManager | null>(null);

export function SessionProvider({
  manager,
  children,
}: {
  manager?: SessionManager;
  children: ReactNode;
}) {
  const [instance] = useState(() => manager ?? createSessionManager());
  useEffect(() => {
    if (instance.getState().phase === "loading") void instance.start();
  }, [instance]);
  // Times in the audit log follow the organization's zone (UI review L11).
  const zone = useSyncExternalStore(
    instance.subscribe,
    () => instance.getState().me?.organization?.timezone ?? null,
    () => null,
  );
  useEffect(() => setDisplayZone(zone), [zone]);
  return <Context.Provider value={instance}>{children}</Context.Provider>;
}

export function useSessionManager(): SessionManager {
  const manager = useContext(Context);
  if (!manager) throw new Error("useSessionManager must be used inside SessionProvider");
  return manager;
}

export function useSession(): SessionState {
  const manager = useSessionManager();
  return useSyncExternalStore(manager.subscribe, manager.getState, manager.getState);
}
