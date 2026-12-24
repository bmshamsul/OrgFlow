import { Allow } from "../../../src/admin/Guard";
import { payrollAccess } from "../../../src/payroll/access";
import { StatutorySettings } from "../../../src/payroll/Statutory";
import { useSession } from "../../../src/SessionContext";

export default function Route() {
  const { me } = useSession();
  return (
    <Allow when={payrollAccess(me).viewSetup}>
      <StatutorySettings />
    </Allow>
  );
}
