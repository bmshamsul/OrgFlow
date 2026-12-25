import { MySettlement } from "../../../src/offboarding/Settlements";
import { Allow } from "../../../src/admin/Guard";
import { payrollAccess } from "../../../src/payroll/access";
import { useSession } from "../../../src/SessionContext";

export default function Route() {
  const { me } = useSession();
  return (
    <Allow when={payrollAccess(me).settlementOn && Boolean(me?.employee)}>
      <MySettlement />
    </Allow>
  );
}
