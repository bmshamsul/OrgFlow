import { Allow } from "../../../../src/admin/Guard";
import { WorkflowEdit } from "../../../../src/approvals/Workflows";
import { canManageWorkflows } from "../../../../src/features";
import { useSession } from "../../../../src/SessionContext";

export default function Route() {
  const { me } = useSession();
  return (
    <Allow when={canManageWorkflows(me)}>
      <WorkflowEdit />
    </Allow>
  );
}
