import { Allow } from "../../../../src/admin/Guard";
import { payrollAccess } from "../../../../src/payroll/access";
import { StructureForm } from "../../../../src/payroll/Setup";
import { useSession } from "../../../../src/SessionContext";

export default function Route() {
  const { me } = useSession();
  return (
    <Allow when={payrollAccess(me).manageStructures}>
      <StructureForm creating={false} />
    </Allow>
  );
}
