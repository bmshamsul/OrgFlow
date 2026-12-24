import { DiscardGuard } from "../../../../src/ui/DiscardGuard";
import { Allow } from "../../../../src/admin/Guard";
import { salesAccess } from "../../../../src/sales/access";
import { PartyForm } from "../../../../src/sales/Parties";
import { useSession } from "../../../../src/SessionContext";

function RouteBody() {
  const { me } = useSession();
  const access = salesAccess(me);
  return (
    <Allow when={access.partiesManage}>
      <PartyForm />
    </Allow>
  );
}

export default function Route() {
  return (
    <DiscardGuard>
      <RouteBody />
    </DiscardGuard>
  );
}
