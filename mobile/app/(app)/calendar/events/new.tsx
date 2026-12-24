import { DiscardGuard } from "../../../../src/ui/DiscardGuard";
import { Allow } from "../../../../src/admin/Guard";
import { commAccess } from "../../../../src/comm/access";
import { EventEditor } from "../../../../src/comm/Calendar";
import { useSession } from "../../../../src/SessionContext";

function RouteBody() {
  const { me } = useSession();
  const access = commAccess(me);
  return (
    <Allow when={access.eventCreate}>
      <EventEditor />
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
