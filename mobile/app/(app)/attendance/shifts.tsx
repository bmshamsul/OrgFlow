import { Allow } from "../../../src/admin/Guard";
import { attendanceAccess } from "../../../src/features";
import { ShiftList } from "../../../src/attendance/Shifts";
import { useSession } from "../../../src/SessionContext";

export default function Route() {
  const { me } = useSession();
  const access = attendanceAccess(me);
  return (
    <Allow when={access.shifts}>
      <ShiftList />
    </Allow>
  );
}
