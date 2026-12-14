import { Allow } from "../../../src/admin/Guard";
import { ApprovalDetailScreen } from "../../../src/approvals/ApprovalDetail";
import { approvalsOn } from "../../../src/features";
import { useSession } from "../../../src/SessionContext";

export default function Route() {
  const { me } = useSession();
  return (
    <Allow when={approvalsOn(me)}>
      <ApprovalDetailScreen />
    </Allow>
  );
}
