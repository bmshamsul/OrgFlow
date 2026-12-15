import { Allow } from "../../../src/admin/Guard";
import { attendanceAccess } from "../../../src/features";
import { AttendanceSettings } from "../../../src/attendance/Settings";
import { useSession } from "../../../src/SessionContext";

export default function Route() {
  const { me } = useSession();
  const access = attendanceAccess(me);
  return (
    <Allow when={access.settings}>
      <AttendanceSettings />
    </Allow>
  );
}
