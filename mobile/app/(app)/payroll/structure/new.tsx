import { DiscardGuard } from "../../../../src/ui/DiscardGuard";
import { Allow } from "../../../../src/admin/Guard";
import { payrollAccess } from "../../../../src/payroll/access";
import { StructureForm } from "../../../../src/payroll/Setup";
import { useSession } from "../../../../src/SessionContext";

function RouteBody() {
  const { me } = useSession();
  return (
    <Allow when={payrollAccess(me).manageStructures}>
      <StructureForm creating />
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
