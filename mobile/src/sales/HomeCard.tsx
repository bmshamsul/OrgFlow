/** Home card: invoices that are overdue. It exists only while something is overdue; failures stay
 * quiet so the rest of Home still works. */
import { router, useFocusEffect } from "expo-router";
import { Receipt } from "lucide-react-native";
import { useCallback, useRef } from "react";

import { useLoad } from "../admin/api";
import { useSession } from "../SessionContext";
import { t } from "../strings";
import { ListGroup, ListRow, SectionCard } from "../ui";
import { salesAccess } from "./access";
import { loadInvoices } from "./api";
import { InvoiceStatus } from "./Bits";
import { money } from "./model";

export function OverdueInvoicesCard() {
  const { me } = useSession();
  const on = salesAccess(me).invoices;
  const loaded = useLoad(() => loadInvoices(1, "overdue", "", "", 5), "home-overdue", on);
  const seen = useRef(false);
  const reload = loaded.reload;
  useFocusEffect(
    useCallback(() => {
      if (seen.current) reload();
      seen.current = true;
    }, [reload]),
  );
  if (!on) return null;
  const rows = loaded.data?.results ?? [];
  if (rows.length === 0) return null;
  return (
    <SectionCard
      title={t("salHomeOverdue")}
      padded={false}
      action={{
        label: t("salHomeAll"),
        onPress: () => router.push("/sales/invoices"),
        testID: "home-overdue-open",
      }}
      testID="home-overdue"
    >
      <ListGroup>
        {rows.map((i) => (
          <ListRow
            key={i.id}
            icon={Receipt}
            title={`${i.number} · ${i.party.name}`}
            subtitle={money(i.balance, i.currency)}
            trailing={<InvoiceStatus status={i.status} daysOverdue={i.days_overdue} />}
            onPress={() => router.push({ pathname: "/sales/invoice/[id]", params: { id: i.id } })}
            testID={`home-overdue-${i.id}`}
          />
        ))}
      </ListGroup>
    </SectionCard>
  );
}
