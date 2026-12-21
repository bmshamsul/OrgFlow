import { Allow } from "../../../../src/admin/Guard";
import { payrollAccess } from "../../../../src/payroll/access";
import { RunDetail } from "../../../../src/payroll/Runs";
import { useSession } from "../../../../src/SessionContext";

export default function Route() {
  const { me } = useSession();
  return (
    <Allow when={payrollAccess(me).runs}>
      <RunDetail />
    </Allow>
  );
}
