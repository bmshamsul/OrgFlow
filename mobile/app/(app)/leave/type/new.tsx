import { DiscardGuard } from "../../../../src/ui/DiscardGuard";
import { Allow } from "../../../../src/admin/Guard";
import { leaveAccess } from "../../../../src/features";
import { LeaveTypeForm } from "../../../../src/leave/Types";
import { useSession } from "../../../../src/SessionContext";

function RouteBody() {
  const { me } = useSession();
  return (
    <Allow when={leaveAccess(me).manageTypes}>
      <LeaveTypeForm creating />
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
