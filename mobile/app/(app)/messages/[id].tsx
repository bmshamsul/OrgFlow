import { Allow } from "../../../src/admin/Guard";
import { commAccess } from "../../../src/comm/access";
import { ConversationScreen } from "../../../src/comm/Messages";
import { useSession } from "../../../src/SessionContext";

export default function Route() {
  const { me } = useSession();
  const access = commAccess(me);
  return (
    <Allow when={access.messages}>
      <ConversationScreen />
    </Allow>
  );
}
