import { DiscardGuard } from "../../../src/ui/DiscardGuard";
import { Allow } from "../../../src/admin/Guard";
import { useSession } from "../../../src/SessionContext";
import { workAccess } from "../../../src/work/access";
import { RequisitionForm } from "../../../src/work/Requisitions";

function RouteBody() {
  const { me } = useSession();
  return (
    <Allow when={workAccess(me).reqMine}>
      <RequisitionForm />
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
