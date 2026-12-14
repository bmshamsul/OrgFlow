import { Allow } from "../../../src/admin/Guard";
import { leaveAccess } from "../../../src/features";
import { LeaveScreen } from "../../../src/leave/Leave";
import { useSession } from "../../../src/SessionContext";

export default function Route() {
  const { me } = useSession();
  return (
    <Allow when={leaveAccess(me).any}>
      <LeaveScreen />
    </Allow>
  );
}
