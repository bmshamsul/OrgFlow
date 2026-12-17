import { Allow } from "../../../../src/admin/Guard";
import { salesAccess } from "../../../../src/sales/access";
import { PartyDetail } from "../../../../src/sales/Parties";
import { useSession } from "../../../../src/SessionContext";

export default function Route() {
  const { me } = useSession();
  const access = salesAccess(me);
  return (
    <Allow when={access.parties}>
      <PartyDetail />
    </Allow>
  );
}
