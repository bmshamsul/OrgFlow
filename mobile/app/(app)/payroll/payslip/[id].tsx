import { Allow } from "../../../../src/admin/Guard";
import { payrollAccess } from "../../../../src/payroll/access";
import { PayslipDetail } from "../../../../src/payroll/Payslips";
import { useSession } from "../../../../src/SessionContext";

export default function Route() {
  const { me } = useSession();
  const access = payrollAccess(me);
  return (
    <Allow when={access.mine || access.viewPayslips}>
      <PayslipDetail />
    </Allow>
  );
}
