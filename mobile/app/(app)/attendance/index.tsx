import { Allow } from "../../../src/admin/Guard";
import { attendanceAccess } from "../../../src/features";
import { MyAttendance } from "../../../src/attendance/MyAttendance";
import { useSession } from "../../../src/SessionContext";

export default function Route() {
  const { me } = useSession();
  const access = attendanceAccess(me);
  return (
    <Allow when={access.mine}>
      <MyAttendance />
    </Allow>
  );
}
