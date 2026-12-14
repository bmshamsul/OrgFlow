import { Allow } from "../../../src/admin/Guard";
import { leaveAccess } from "../../../src/features";
import { HolidayList } from "../../../src/leave/Holidays";
import { useSession } from "../../../src/SessionContext";

export default function Route() {
  const { me } = useSession();
  return (
    <Allow when={leaveAccess(me).manageTypes}>
      <HolidayList />
    </Allow>
  );
}
