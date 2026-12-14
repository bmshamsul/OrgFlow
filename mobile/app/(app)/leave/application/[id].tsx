import { Allow } from "../../../../src/admin/Guard";
import { leaveAccess } from "../../../../src/features";
import { ApplicationDetail } from "../../../../src/leave/ApplicationDetail";
import { useSession } from "../../../../src/SessionContext";

export default function Route() {
  const { me } = useSession();
  return (
    <Allow when={leaveAccess(me).any}>
      <ApplicationDetail />
    </Allow>
  );
}
