/** List state that survives Back and a restart of the screen: search, filters and tabs live in the
 * route's params instead of component state (UI review M10). Defaults are left out of the route. */
import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";

function text(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** One string kept in the route. `fallback` is not written. */
export function useParamState(key: string, fallback = ""): [string, (value: string) => void] {
  const params = useLocalSearchParams();
  const value = text(params[key]) ?? fallback;
  const set = useCallback(
    (next: string) => {
      router.setParams({ [key]: next === fallback || next === "" ? undefined : next } as never);
    },
    [key, fallback],
  );
  return [value, set];
}

/** A true/false kept in the route ("1" when on). */
export function useParamFlag(key: string): [boolean, (value: boolean) => void] {
  const [value, set] = useParamState(key, "");
  return [value === "1", (next) => set(next ? "1" : "")];
}

/**
 * A search box: the typed text is immediate, the route follows `delay` ms later. Returns the text
 * for the field and a setter. A different value arriving through the route (Back) replaces it.
 */
export function useParamSearch(key = "q", delay = 300): [string, (value: string) => void] {
  const [fromRoute, setRoute] = useParamState(key, "");
  const [typed, setTyped] = useState(fromRoute);
  const written = useRef(fromRoute);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    if (fromRoute !== written.current) {
      written.current = fromRoute;
      setTyped(fromRoute);
    }
  }, [fromRoute]);
  useEffect(() => () => clearTimeout(timer.current), []);
  const change = useCallback(
    (value: string) => {
      setTyped(value);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        written.current = value;
        setRoute(value);
      }, delay);
    },
    [delay, setRoute],
  );
  return [typed, change];
}
