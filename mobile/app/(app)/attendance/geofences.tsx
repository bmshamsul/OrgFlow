import { Allow } from "../../../src/admin/Guard";
import { attendanceAccess } from "../../../src/features";
import { Geofences } from "../../../src/attendance/Geofences";
import { useSession } from "../../../src/SessionContext";

export default function Route() {
  const { me } = useSession();
  const access = attendanceAccess(me);
  return (
    <Allow when={access.settings}>
      <Geofences />
    </Allow>
  );
}
