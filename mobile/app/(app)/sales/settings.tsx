import { Allow } from "../../../src/admin/Guard";
import { salesAccess } from "../../../src/sales/access";
import { Settings } from "../../../src/sales/Settings";
import { useSession } from "../../../src/SessionContext";

export default function Route() {
  const { me } = useSession();
  const access = salesAccess(me);
  return (
    <Allow when={access.settings}>
      <Settings />
    </Allow>
  );
}
