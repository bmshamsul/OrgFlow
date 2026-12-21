import { Allow } from "../../../src/admin/Guard";
import { InputsScreen } from "../../../src/payroll/Inputs";
import { payrollAccess } from "../../../src/payroll/access";
import { useSession } from "../../../src/SessionContext";

export default function Route() {
  const { me } = useSession();
  return (
    <Allow when={payrollAccess(me).inputs}>
      <InputsScreen />
    </Allow>
  );
}
