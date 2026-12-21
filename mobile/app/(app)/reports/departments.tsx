import { Allow } from "../../../src/admin/Guard";
import { DepartmentReport } from "../../../src/reports/DepartmentReport";
import { mayDepartmentReport } from "../../../src/reports/model";
import { useSession } from "../../../src/SessionContext";

export default function Route() {
  const { me } = useSession();
  return (
    <Allow when={mayDepartmentReport(me)}>
      <DepartmentReport />
    </Allow>
  );
}
