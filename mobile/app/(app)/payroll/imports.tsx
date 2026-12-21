import { Allow } from "../../../src/admin/Guard";
import { ImportHistory } from "../../../src/payroll/Imports";
import { payrollAccess } from "../../../src/payroll/access";
import { useSession } from "../../../src/SessionContext";

export default function Route() {
  const { me } = useSession();
  return (
    <Allow when={payrollAccess(me).imports}>
      <ImportHistory />
    </Allow>
  );
}
