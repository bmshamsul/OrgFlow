import { Allow } from "../../../src/admin/Guard";
import { ExplainForm } from "../../../src/attendance/ExplainForm";
import { attendanceAccess } from "../../../src/features";
import { useSession } from "../../../src/SessionContext";

export default function Route() {
  const { me } = useSession();
  return (
    <Allow when={attendanceAccess(me).explain}>
      <ExplainForm />
    </Allow>
  );
}
