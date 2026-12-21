import { Allow } from "../../../src/admin/Guard";
import { payrollAccess } from "../../../src/payroll/access";
import { MyPayslips } from "../../../src/payroll/Payslips";
import { useSession } from "../../../src/SessionContext";

export default function Route() {
  const { me } = useSession();
  return (
    <Allow when={payrollAccess(me).mine}>
      <MyPayslips />
    </Allow>
  );
}
