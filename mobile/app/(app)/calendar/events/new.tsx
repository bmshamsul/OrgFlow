import { Allow } from "../../../../src/admin/Guard";
import { commAccess } from "../../../../src/comm/access";
import { EventEditor } from "../../../../src/comm/Calendar";
import { useSession } from "../../../../src/SessionContext";

export default function Route() {
  const { me } = useSession();
  const access = commAccess(me);
  return (
    <Allow when={access.eventCreate}>
      <EventEditor />
    </Allow>
  );
}
