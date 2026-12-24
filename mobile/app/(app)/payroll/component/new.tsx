import { DiscardGuard } from "../../../../src/ui/DiscardGuard";
import { Allow } from "../../../../src/admin/Guard";
import { payrollAccess } from "../../../../src/payroll/access";
import { ComponentForm } from "../../../../src/payroll/Setup";
import { useSession } from "../../../../src/SessionContext";

function RouteBody() {
  const { me } = useSession();
  return (
    <Allow when={payrollAccess(me).manageComponents}>
      <ComponentForm creating />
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
