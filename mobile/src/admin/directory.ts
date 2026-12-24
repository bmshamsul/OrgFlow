/** Names for the ids in audit entries and login events. Only the ids on screen are looked up, one
 * request each, never a preload of the whole directory (UI review M14). */
import { employeesGet, usersGet, type User } from "@orgflow/api-client";
import { useEffect, useMemo, useState } from "react";

import { call } from "./api";
import { useBranches, useDepartments } from "./data";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** At most this many lookups per screen, so a long feed cannot start hundreds of requests. */
const MAX_LOOKUPS = 60;

/** Ids worth a lookup. Values that are known to be ids (``known``) are taken as they are; for any
 * other value (a changed field) only a UUID counts. */
export function idsIn(values: Iterable<unknown>, known = false): string[] {
  const found = new Set<string>();
  for (const v of values) {
    if (typeof v === "string" && v && (known || UUID.test(v))) found.add(v);
  }
  return [...found];
}

/** Looks up ids it has not seen; a failed lookup is remembered as missing and not repeated. */
function useById<T>(ids: string[], enabled: boolean, fetchOne: (id: string) => Promise<T | null>) {
  const [known, setKnown] = useState<Map<string, T | null>>(new Map());
  const key = ids.join(",");
  useEffect(() => {
    if (!enabled) return undefined;
    const missing = ids.filter((id) => !known.has(id)).slice(0, MAX_LOOKUPS);
    if (missing.length === 0) return undefined;
    let active = true;
    void Promise.all(missing.map(async (id) => [id, await fetchOne(id)] as const)).then((rows) => {
      if (!active) return;
      setKnown((previous) => {
        const next = new Map(previous);
        for (const [id, value] of rows) next.set(id, value);
        return next;
      });
    });
    return () => {
      active = false;
    };
    // `ids` is represented by `key`; `known` only grows from this effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled]);
  return known;
}

/** Accounts by id, so entries can say who acted (only for holders of accounts.user.view). */
export function useAccountDirectory(
  enabled: boolean,
  ids: string[],
): { data: Map<string, User> | null } {
  const known = useById<User>(ids, enabled, async (id) => {
    const result = await call(usersGet({ path: { user_id: id } }));
    return result.ok ? result.data : null;
  });
  return useMemo(() => {
    if (!enabled) return { data: null };
    const map = new Map<string, User>();
    for (const [id, user] of known) if (user) map.set(id, user);
    return { data: map };
  }, [known, enabled]);
}

/** Department, branch and employee names by id. People are looked up only when ``people`` is true
 * and only for the ids given. */
export function useKnownNames(people: boolean, ids: string[]): Map<string, string> {
  const departments = useDepartments(true);
  const branches = useBranches(true);
  const known = useById<string>(ids, people, async (id) => {
    const result = await call(employeesGet({ path: { employee_id: id } }));
    return result.ok ? result.data.full_name : null;
  });
  return useMemo(() => {
    const map = new Map<string, string>();
    for (const d of departments.data ?? []) map.set(d.id, d.name);
    for (const b of branches.data ?? []) map.set(b.id, b.name);
    for (const [id, name] of known) if (name) map.set(id, name);
    return map;
  }, [departments.data, branches.data, known]);
}
