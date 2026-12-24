import { DiscardGuard } from "../../../../src/ui/DiscardGuard";
import { Allow } from "../../../../src/admin/Guard";
import { attendanceAccess } from "../../../../src/features";
import { ShiftForm } from "../../../../src/attendance/Shifts";
import { useSession } from "../../../../src/SessionContext";

function RouteBody() {
  const { me } = useSession();
  const access = attendanceAccess(me);
  return (
    <Allow when={access.shifts}>
      <ShiftForm creating />
    </Allow>
  );
}

export default function Route() {
  return (
    <DiscardGuard>
      <RouteBody />
    </DiscardGuard>
  );
}
