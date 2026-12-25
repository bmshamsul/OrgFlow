import { Allow } from "../../../../src/admin/Guard";
import { payrollAccess } from "../../../../src/payroll/access";
import { SettlementDetail } from "../../../../src/offboarding/Settlements";
import { useSession } from "../../../../src/SessionContext";

export default function Route() {
  const { me } = useSession();
  return (
    <Allow when={payrollAccess(me).settlements}>
      <SettlementDetail />
    </Allow>
  );
}
