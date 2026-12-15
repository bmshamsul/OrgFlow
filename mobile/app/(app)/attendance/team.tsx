import { Allow } from "../../../src/admin/Guard";
import { attendanceAccess } from "../../../src/features";
import { TeamAttendance } from "../../../src/attendance/Board";
import { useSession } from "../../../src/SessionContext";

export default function Route() {
  const { me } = useSession();
  const access = attendanceAccess(me);
  return (
    <Allow when={access.team || access.teamCorrections}>
      <TeamAttendance />
    </Allow>
  );
}
