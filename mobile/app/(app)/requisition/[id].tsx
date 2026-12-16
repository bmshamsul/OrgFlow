import { Allow } from "../../../src/admin/Guard";
import { useSession } from "../../../src/SessionContext";
import { workAccess } from "../../../src/work/access";
import { RequisitionDetail } from "../../../src/work/Requisitions";

export default function Route() {
  const { me } = useSession();
  const access = workAccess(me);
  return (
    <Allow when={access.reqMine || access.reqTeam}>
      <RequisitionDetail />
    </Allow>
  );
}
