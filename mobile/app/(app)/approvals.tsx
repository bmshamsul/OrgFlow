import { Allow } from "../../src/admin/Guard";
import { ApprovalsScreen } from "../../src/approvals/Approvals";
import { approvalsOn } from "../../src/features";
import { useSession } from "../../src/SessionContext";

export default function Route() {
  const { me } = useSession();
  return (
    <Allow when={approvalsOn(me)}>
      <ApprovalsScreen />
    </Allow>
  );
}
