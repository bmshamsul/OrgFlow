import { Allow } from "../../../src/admin/Guard";
import { EmployeeReport } from "../../../src/reports/EmployeeReport";
import { mayEmployeeReport } from "../../../src/reports/model";
import { useSession } from "../../../src/SessionContext";

export default function Route() {
  const { me } = useSession();
  return (
    <Allow when={mayEmployeeReport(me)}>
      <EmployeeReport />
    </Allow>
  );
}
