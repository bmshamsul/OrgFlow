import { Allow } from "../../../../src/admin/Guard";
import { commAccess } from "../../../../src/comm/access";
import { FolderScreen } from "../../../../src/comm/Documents";
import { useSession } from "../../../../src/SessionContext";

export default function Route() {
  const { me } = useSession();
  const access = commAccess(me);
  return (
    <Allow when={access.documents}>
      <FolderScreen />
    </Allow>
  );
}
