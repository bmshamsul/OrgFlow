import { DiscardGuard } from "../../../../src/ui/DiscardGuard";
import { Allow } from "../../../../src/admin/Guard";
import { financeAccess } from "../../../../src/finance/access";
import { AdvanceForm } from "../../../../src/finance/Advances";
import { useSession } from "../../../../src/SessionContext";

function RouteBody() {
  const { me } = useSession();
  const access = financeAccess(me);
  return (
    <Allow when={access.myAdvances}>
      <AdvanceForm />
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
