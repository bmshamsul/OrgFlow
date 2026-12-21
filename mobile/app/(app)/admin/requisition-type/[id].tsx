import { Allow } from "../../../../src/admin/Guard";
import { useSession } from "../../../../src/SessionContext";
import { workAccess } from "../../../../src/work/access";
import { RequisitionTypeEditor } from "../../../../src/work/Requisitions";

export default function Route() {
  const { me } = useSession();
  return (
    <Allow when={workAccess(me).reqTypes}>
      <RequisitionTypeEditor />
    </Allow>
  );
}
