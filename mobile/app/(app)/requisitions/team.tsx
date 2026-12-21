import { Allow } from "../../../src/admin/Guard";
import { useSession } from "../../../src/SessionContext";
import { workAccess } from "../../../src/work/access";
import { TeamRequisitions } from "../../../src/work/Requisitions";

export default function Route() {
  const { me } = useSession();
  return (
    <Allow when={workAccess(me).reqTeam}>
      <TeamRequisitions />
    </Allow>
  );
}
