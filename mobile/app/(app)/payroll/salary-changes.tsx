import { Allow } from "../../../src/admin/Guard";
import { payrollAccess } from "../../../src/payroll/access";
import { SalaryChanges } from "../../../src/payroll/SalaryChanges";
import { useSession } from "../../../src/SessionContext";

export default function Route() {
  const { me } = useSession();
  return (
    <Allow when={payrollAccess(me).salaryChanges}>
      <SalaryChanges />
    </Allow>
  );
}
