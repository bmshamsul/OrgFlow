import { Allow } from "../../../src/admin/Guard";
import { leaveAccess } from "../../../src/features";
import { LeaveTypeList } from "../../../src/leave/Types";
import { useSession } from "../../../src/SessionContext";

export default function Route() {
  const { me } = useSession();
  return (
    <Allow when={leaveAccess(me).manageTypes}>
      <LeaveTypeList />
    </Allow>
  );
}
