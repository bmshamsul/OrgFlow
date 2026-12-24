import { DiscardGuard } from "../../../src/ui/DiscardGuard";
import { Allow } from "../../../src/admin/Guard";
import { commAccess } from "../../../src/comm/access";
import { NewConversation } from "../../../src/comm/Messages";
import { useSession } from "../../../src/SessionContext";

function RouteBody() {
  const { me } = useSession();
  const access = commAccess(me);
  return (
    <Allow when={access.direct || access.groups}>
      <NewConversation />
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
