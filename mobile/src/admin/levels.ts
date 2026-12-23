/** Access levels offered in the assign pickers. A level with sensitive rights (payroll, private HR,
 * finance) is shown but locked for anyone who is not an Owner; the server decides in the end. */
import type { Me, Role } from "@orgflow/api-client";
import { useMemo } from "react";

import { t } from "../strings";
import type { PickerOption } from "../ui/Picker";
import { useLoad } from "./api";
import { loadAllPermissions } from "./data";
import { isOwner, offerableLevels, sensitiveLevelIds } from "./permissions";

/** The ids of the sensitive levels (empty for an Owner: nothing is locked for them). */
export function useSensitiveLevels(roles: Role[] | null | undefined, me: Me | null): Set<string> {
  const owner = isOwner(me);
  const permissions = useLoad(
    loadAllPermissions,
    "permissions-for-levels",
    !owner && Boolean(roles),
  );
  return useMemo(
    () => (owner ? new Set<string>() : sensitiveLevelIds(roles, permissions.data)),
    [owner, roles, permissions.data],
  );
}

export function levelOptions(
  roles: Role[] | null | undefined,
  me: Me | null,
  locked: ReadonlySet<string>,
  skip: readonly string[] = [],
): PickerOption[] {
  return offerableLevels(roles, me)
    .filter((r) => !skip.includes(r.id))
    .map((r) => {
      const isLocked = locked.has(r.id);
      return {
        key: r.id,
        label: r.name,
        detail: isLocked ? t("ownerOnlyGive") : r.description || undefined,
        disabled: isLocked,
      };
    });
}
