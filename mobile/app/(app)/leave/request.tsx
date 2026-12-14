import { Allow } from "../../../src/admin/Guard";
import { leaveAccess } from "../../../src/features";
import { RequestLeave } from "../../../src/leave/Request";
import { useSession } from "../../../src/SessionContext";

export default function Route() {
  const { me } = useSession();
  return (
    <Allow when={leaveAccess(me).request}>
      <RequestLeave />
    </Allow>
  );
}
