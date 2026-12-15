import { Allow } from "../../../src/admin/Guard";
import { attendanceAccess } from "../../../src/features";
import { AttendanceReport } from "../../../src/attendance/Report";
import { useSession } from "../../../src/SessionContext";

export default function Route() {
  const { me } = useSession();
  const access = attendanceAccess(me);
  return (
    <Allow when={access.report}>
      <AttendanceReport />
    </Allow>
  );
}
