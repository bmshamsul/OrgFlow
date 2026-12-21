import { Allow } from "../../../../src/admin/Guard";
import { financeAccess } from "../../../../src/finance/access";
import { ClaimDetail } from "../../../../src/finance/Claims";
import { useSession } from "../../../../src/SessionContext";

export default function Route() {
  const { me } = useSession();
  const access = financeAccess(me);
  return (
    <Allow when={access.myClaims || access.teamClaims || access.pay}>
      <ClaimDetail />
    </Allow>
  );
}
