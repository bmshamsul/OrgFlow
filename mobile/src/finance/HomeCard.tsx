/** Home card: my open expense claims (drafts, waiting for approval, approved and not yet paid).
 * Shows only when the person may make claims and has some; failures stay quiet so the rest of Home
 * still works. */
import { router, useFocusEffect } from "expo-router";
import { Receipt } from "lucide-react-native";
import { useCallback, useRef } from "react";

import { useLoad } from "../admin/api";
import { useSession } from "../SessionContext";
import { t } from "../strings";
import { ListGroup, ListRow, SectionCard } from "../ui";
import { financeAccess } from "./access";
import { loadMyClaims } from "./api";
import { statusLabel } from "./Bits";
import { money } from "./model";

const OPEN = new Set(["draft", "submitted", "approved"]);

export function MyOpenClaimsCard() {
  const { me } = useSession();
  const on = financeAccess(me).myClaims;
  const loaded = useLoad(() => loadMyClaims(1, ""), "home-claims", on);
  const seen = useRef(false);
  const reload = loaded.reload;
  useFocusEffect(
    useCallback(() => {
      if (seen.current) reload();
      seen.current = true;
    }, [reload]),
  );
  if (!on) return null;
  const rows = (loaded.data?.results ?? []).filter((c) => OPEN.has(c.status));
  if (rows.length === 0) return null;
  return (
    <SectionCard
      title={t("finHomeTitle")}
      padded={false}
      action={{
        label: t("finHomeOpen"),
        onPress: () => router.push("/finance/expenses"),
        testID: "home-claims-open",
      }}
      testID="home-claims"
    >
      <ListGroup>
        {rows.slice(0, 5).map((c) => (
          <ListRow
            key={c.id}
            icon={Receipt}
            title={c.title}
            subtitle={[
              c.number || t("finDraftNumber"),
              money(c.total, c.currency),
              statusLabel(c.status),
            ].join(" · ")}
            onPress={() => router.push({ pathname: "/finance/expense/[id]", params: { id: c.id } })}
            testID={`home-claim-${c.id}`}
          />
        ))}
      </ListGroup>
    </SectionCard>
  );
}
