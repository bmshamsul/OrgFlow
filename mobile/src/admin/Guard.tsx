/** Shows the page only to users who hold the permission (usability only: the server enforces every
 * call). Others see a short explanation. */
import { Lock } from "lucide-react-native";
import type { ReactNode } from "react";

import { useSession } from "../SessionContext";
import { t } from "../strings";
import { EmptyState, Screen } from "../ui";
import { can } from "./permissions";

export function Guard({ permission, children }: { permission: string; children: ReactNode }) {
  const { me } = useSession();
  if (can(me, permission)) return children;
  return (
    <Screen centered testID="not-allowed">
      <EmptyState icon={Lock} title={t("notAllowed")} />
    </Screen>
  );
}

/** Shows the page only when ``when`` holds (a feature is on and the user holds its permission). */
export function Allow({ when, children }: { when: boolean; children: ReactNode }) {
  if (when) return children;
  return (
    <Screen centered testID="not-allowed">
      <EmptyState icon={Lock} title={t("notAllowed")} />
    </Screen>
  );
}
