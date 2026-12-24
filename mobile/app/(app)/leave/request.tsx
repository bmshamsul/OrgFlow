import { DiscardGuard } from "../../../src/ui/DiscardGuard";
import { Allow } from "../../../src/admin/Guard";
import { leaveAccess } from "../../../src/features";
import { RequestLeave } from "../../../src/leave/Request";
import { useSession } from "../../../src/SessionContext";

function RouteBody() {
  const { me } = useSession();
  return (
    <Allow when={leaveAccess(me).request}>
      <RequestLeave />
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
