import { authLogout, authLogoutAll, me as fetchMe, type Me } from "@orgflow/api-client";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import { ApiError, call, onApiEvent } from "./api";
import { setDisplayZone } from "./format";
import { setLanguage } from "./strings";

export type Interruption = "update_required" | "maintenance" | null;
type Session = {
  me: Me | null;
  loading: boolean;
  notice: string | null;
  interruption: Interruption;
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
  signOutEverywhere: () => Promise<void>;
  clearNotice: () => void;
};

const Context = createContext<Session | null>(null);
export const ME_KEY = ["me"];

/** Drop all cached data of the ended session and mark ``/me`` as signed out (keeps its observer). */
function forgetEverything(queryClient: QueryClient): void {
  queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== ME_KEY[0] });
  queryClient.setQueryData(ME_KEY, null);
}

async function loadMe(): Promise<Me | null> {
  try {
    return await call(fetchMe());
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return null;
    throw error;
  }
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ME_KEY, queryFn: loadMe, staleTime: 30_000, retry: false });
  const [notice, setNotice] = useState<string | null>(null);
  const [interruption, setInterruption] = useState<Interruption>(null);

  useEffect(() => {
    onApiEvent(({ status }) => {
      if (status === 426) setInterruption("update_required");
      else if (status === 503) setInterruption("maintenance");
      else if (status === 401 && queryClient.getQueryData(ME_KEY)) {
        setNotice("sessionEnded");
        forgetEverything(queryClient);
      }
    });
  }, [queryClient]);

  useEffect(() => setLanguage(query.data?.organization?.language), [query.data]);
  useEffect(() => setDisplayZone(query.data?.organization?.timezone), [query.data]);

  const refresh = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: ME_KEY });
  }, [queryClient]);

  const signOut = useCallback(async () => {
    try {
      await authLogout();
    } finally {
      forgetEverything(queryClient);
    }
  }, [queryClient]);

  const signOutEverywhere = useCallback(async () => {
    try {
      await authLogoutAll();
    } finally {
      forgetEverything(queryClient);
    }
  }, [queryClient]);

  const value = useMemo<Session>(
    () => ({
      me: query.data ?? null,
      loading: query.isPending,
      notice,
      interruption,
      refresh,
      signOut,
      signOutEverywhere,
      clearNotice: () => setNotice(null),
    }),
    [query.data, query.isPending, notice, interruption, refresh, signOut, signOutEverywhere],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useSession(): Session {
  const session = useContext(Context);
  if (!session) throw new Error("useSession must be used inside SessionProvider");
  return session;
}
